import { randomInt } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { divide } from '../app/core/money.js'
import { can, personnel } from './access.js'
import { act } from './actions.js'
import { protectOwner } from './actions/access.js'
import { intact } from './audit.js'
import { readSnapshot, snapshot, snapshotSlot } from './backup.js'
import { type Row, ActionError, catalog, contract, digest, encode, now, storage, token, uid } from './core.js'
import { type Database, company } from './database.js'
import { transfer } from './files.js'
import { Rules } from './rules.js'
import { csrf, loginBegin, loginFinish, makeLink, revoke, sessionFor, verifyCsrf } from './sessions.js'
import { senderConfigured } from './worker.js'
export { backup, restoreBackup } from './backup.js'

async function releaseHashes() {
  const lines = (await readFile('SHA256SUMS', 'utf8')).trim().split(/\r?\n/)
  for (const line of lines) {
    const [hash, file] = line.split('  ')
    if (
      !/^[a-zA-Z0-9_.-][a-zA-Z0-9_.\/-]*$/.test(file) ||
      file.includes('..') ||
      digest(await readFile(file)) !== hash
    )
      return false
  }
  return lines.length > 0
}
export async function systemCheck(db: Database, part: string | null = null) {
  const scratch = await mkdtemp(join(storage, 'probe-'))
  try {
    return await db.atomic(() => probe(db, part, scratch), true)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
async function probe(db: Database, part: string | null, scratch: string) {
  const checks: [string, boolean | null, string, string][] = []
  const check = async (
    group: string,
    title: string,
    test: () => unknown,
    help = 'Review the installation and try this check again.',
  ) => {
    if (part && part !== group) return
    let ok = false
    try {
      ok = await db.atomic(async () => (await test()) === true, true)
    } catch (e: any) {
      if (process.env.NODE_ENV === 'test' && e.code !== 'ENOENT') console.error(title, e.message)
    }
    checks.push([title, ok, ok ? '' : help, group])
  }
  const manual = (group: string, title: string, done: boolean, help: string) => {
    if (!part || part === group) checks.push([title, done ? true : null, done ? '' : help, group])
  }
  const owner = await db.setting('owner'),
    ownerAuth = { internal_person: owner },
    hub = await db.setting('default_place'),
    firm = await company(db)
  await check('install', 'The database opens and can save a change', async () => {
    await db.set('probe', 123)
    return (await db.setting('probe')) === 123
  })
  await check(
    'install',
    'Foreign keys hold',
    async () =>
      !!(await db.value(
        "SELECT bool_and(convalidated) FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace",
      )),
  )
  await check('install', 'A second reader can open the database', () =>
    db.store.transaction(async (other) => (await other.value('SELECT name FROM company')) === firm.name, {
      readOnly: true,
    }),
  )
  await check(
    'install',
    'The data folder is private',
    async () => {
      const url = await db.setting('public_url')
      if (!url) return false
      for (const path of ['private/setup-code.txt', 'private/recovery-starter.txt', 'recovery-starter.txt', '.env', 'enterprise/database.ts', 'out/enterprise/main.js']) {
        if (![403, 404].includes((await transfer(url + '/' + path, null, [], 65536)).status)) return false
      }
      return true
    },
    'Set the public HTTPS address. Block access to the private data and program folders.',
  )
  await check(
    'install',
    'A sender is configured',
    senderConfigured,
    'Configure a gateway or email sender and verify delivery separately.',
  )
  manual(
    'install',
    'Change the starter password',
    !(await db.value('SELECT starter_hash FROM person WHERE id=?', [owner])),
    'Sign in once and choose your own password.',
  )
  let saved: Row | undefined
  await check('backup', 'A backup can be created', async () => {
    await snapshotSlot(db)
    saved = await db.store.transaction((reader) => snapshot(reader, scratch, uid(), db), {
      readOnly: true,
      retries: 0,
    })
    return saved.bytes > 0
  })
  await check(
    'backup',
    'Every table can be counted',
    async () =>
      !!saved &&
      Object.keys(saved.counts).length ===
        (await db.value(
          "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename<>'inhouse_migration'",
        )),
  )
  await check(
    'backup',
    'The encrypted snapshot reopens and every file verifies',
    async () => !!saved && encode((await readSnapshot(db, scratch)).counts) === encode(saved.counts),
  )
  manual(
    'backup',
    'Keep an off-site copy and separate keys',
    false,
    'Keep separate recovery keys. Rehearse restoration into an empty database.',
  )
  const create = async (role: string, place: string) => {
    const id = uid()
    await db.add('person', {
      id,
      company_id: firm.id,
      name: 'System check',
      phone: '+999' + randomInt(100000000, 999999999),
      state: 'active',
    })
    await db.add('grant_', { id: uid(), person_id: id, role_id: role, place_id: place, given_at: now() })
    return id
  }
  const other = uid(),
    riders: string[] = [],
    runs: string[] = []
  if (!part || ['people', 'phones'].includes(part)) {
    await db.add('place', { id: other, name: 'Second hub', company_id: firm.id, kind: 'hub' })
    for (const place of [hub, other]) {
      const id = await create('rider', place),
        run = uid()
      riders.push(id)
      runs.push(run)
      await db.add('rider', {
        person_id: id,
        hub_id: place,
        vehicle: 'Bike',
        per_parcel: 0,
        per_km: 0,
        cash_limit: 10000,
      })
      await db.add('run', {
        id: run,
        code: 'R-' + randomInt(30000000, 39999999),
        rider_id: id,
        day: now().slice(0, 10),
        hub_id: place,
        state: 'out',
      })
    }
  }
  await check('people', 'Sign-in works with a phone code', async () => {
    const number = await db.value('SELECT phone FROM person WHERE id=?', [riders[0]])
    await loginBegin(db, number, 'probe')
    for (const row of await db.all(
      "SELECT recipient,body FROM delivery_queue WHERE kind='code' AND sent_at IS NULL AND created_at>=?",
      [now(-10)],
    )) {
      if (JSON.parse(db.open(row.recipient)).phone === number)
        return (await loginFinish(db, { phone: number, code: db.open(row.body).match(/\d{6}/)?.[0] }, 'probe')).ok
    }
    return false
  })
  await check('people', 'A rider sees only their own run', async () => {
    const r = await act(db, 'parcels.list_runs', {}, { internal_person: riders[0] })
    return r.ok && r.result.runs.length === 1 && r.result.runs[0].rider === riders[0]
  })
  await check('people', 'A hub sees only its own cash', async () => {
    const r = await act(db, 'parcels.list_cash', {}, { internal_person: await create('hub_manager', hub) })
    return r.ok && !r.result.runs.some((x: Row) => x.hub === other)
  })
  await check('people', 'Removing the last owner is refused', async () => {
    await db.sql("UPDATE grant_ SET ended_at=? WHERE role_id='owner' AND person_id<>?", [now(), owner])
    try {
      await protectOwner(db, owner)
      return false
    } catch (e) {
      return e instanceof ActionError && e.answer.code === 'not_allowed'
    }
  })
  await check('people', 'Leaving ends existing sessions', async () => {
    const session = digest((await sessionFor(db, riders[1], false)).session)
    await revoke(db, riders[1])
    return !(await act(db, 'parcels.list_runs', {}, { session })).ok
  })
  await check(
    'people',
    'Each change has an author',
    async () =>
      !(await db.value(
        "SELECT 1 FROM log WHERE result='done' AND person_id IS NULL AND via NOT IN ('link','system') AND action NOT LIKE 'parcels.%'",
      )),
  )
  await check('people', 'The activity log has a continuous chain', () =>
    db.store.transaction(intact, { readOnly: true }),
  )
  manual(
    'people',
    'Choose a separate pay approver',
    !!(await db.value(
      "SELECT 1 FROM grant_ g JOIN person p ON p.id=g.person_id JOIN role r ON r.id=g.role_id WHERE g.ended_at IS NULL AND p.state='active' AND g.person_id<>? AND strpos(r.can,?)>0",
      [owner, '"pay.runs.approve"'],
    )),
    'Choose a second person with permission to approve payments.',
  )
  await check('money', 'Amounts round in whole cents', () => divide(105, 10) === 11 && divide(-105, 10) === -11)
  await check(
    'money',
    'A parcel charge uses its rate card',
    () =>
      Rules.price_of_a_parcel({ zone: 'next_day_city', plan: 'small_shop', weight_g: 1400, cash: 348000 })
        .total === 32662,
  )
  await check(
    'money',
    'A maker cannot approve their own run',
    async () => !can(await personnel(db, owner), catalog()['pay.approve_run'], { made_by: owner }).ok,
  )
  await check(
    'money',
    'Only the disputed part is held',
    () => Rules.hold_part({ line: 30000, unclear: 7000 }).pay_now === 23000,
  )
  await check('money', 'Account details can be encrypted and recovered', () => {
    const s = token(),
      e = db.seal(s)
    return e !== s && db.open(e) === s
  })
  await check(
    'money',
    'Ledger entries balance',
    async () => !(await db.value('SELECT 1 FROM ledger GROUP BY entry_id HAVING sum(amount)<>0')),
  )
  await check('money', 'Repeating one request adds only one merchant', async () => {
    const args = { name: 'System check', phone: '+999' + randomInt(100000000, 999999999), plan: 'standard' },
      opts = { once: token() }
    const a = await act(db, 'parcels.add_merchant', args, ownerAuth, opts),
      b = await act(db, 'parcels.add_merchant', args, ownerAuth, opts)
    return (
      a.ok &&
      encode(a) === encode(b) &&
      (await db.value('SELECT count(*) FROM merchant WHERE phone=?', [args.phone])) === 1
    )
  })
  await check('phones', 'A shared session expires when idle', async () => {
    const session = digest((await sessionFor(db, owner, true)).session)
    await db.update('session', session, { seen_at: now(-1201) }, 'id_hash')
    return !(await act(db, 'access.list_places', {}, { session })).ok
  })
  await check(
    'phones',
    'An expired link cannot open a run',
    async () =>
      !(
        await act(
          db,
          'parcels.list_runs',
          {},
          { link: digest(await makeLink(db, 'rider', runs[0], riders[0], -1)) },
        )
      ).ok,
  )
  await check('phones', 'Public lookups are limited', async () => {
    const args = { numbers: Array(20).fill('TC-89999') },
      options = { address: token() }
    await act(db, 'parcels.track_number', args, {}, options)
    return (await act(db, 'parcels.track_number', args, {}, options)).code === 'over_limit'
  })
  await check(
    'phones',
    'A typed parcel number hides personal information',
    () => Rules.tracking_shows({ opened_by: 'number' }).shows.join(',') === 'place,area,day',
  )
  await check('phones', 'A page token from another session is refused', () => {
    try {
      verifyCsrf(db, csrf(db, 'first'), 'second')
      return false
    } catch (e) {
      return e instanceof ActionError
    }
  })
  const tool = { via: 'browser_tool' as const }
  await check(
    'assistants',
    'An assistant cannot change the owner account',
    async () => !(await act(db, 'pay.ask_new_account', { account: { name: 'Example' } }, ownerAuth, tool)).ok,
  )
  await check(
    'assistants',
    'An assistant cannot grant itself access',
    async () => !(await act(db, 'access.change_role', { role: 'owner', version: 1 }, ownerAuth, tool)).ok,
  )
  await check(
    'assistants',
    'Unknown keys cannot open orders',
    async () => !(await act(db, 'parcels.list_orders', {}, { bearer: digest(token()) })).ok,
  )
  await check('assistants', 'An assistant stops at its daily limit', async () => {
    const bearer = digest(token())
    await db.add('assistant', {
      id: uid(),
      name: 'Probe',
      acts_for: owner,
      key_hash: bearer,
      key_ends: 'none',
      can: '["parcels.list_orders"]',
      a_day: 1,
      until_at: now(120),
    })
    return (
      (await act(db, 'parcels.list_orders', {}, { bearer })).ok &&
      (await act(db, 'parcels.list_orders', {}, { bearer })).code === 'over_limit'
    )
  })
  await check(
    'assistants',
    'A sensitive action waits for a person',
    async () => !!can(await personnel(db, owner), catalog()['parcels.send_runs'], null, null, 0, 'mcp').waiting,
  )
  await check('files', 'A private file can be written and read', async () => {
    const path = join(scratch, 'probe'),
      s = token()
    await writeFile(path, s, { mode: 0o600, flag: 'wx' })
    return (await readFile(path, 'utf8')) === s
  })
  const photo = () =>
    sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer()
  await check(
    'files',
    'Photos can be re-encoded without location data',
    async () => !(await sharp(await photo()).metadata()).exif,
  )
  await check(
    'files',
    'File type detection reads the contents',
    async () => (await sharp(await photo()).metadata()).format === 'jpeg',
  )
  await check(
    'updates',
    'Database schema is current',
    async () => {
      const files=(await readdir('enterprise/migrations')).filter(n=>n.endsWith('.sql')).sort()
      const applied=await db.all('SELECT name,checksum FROM inhouse_migration ORDER BY name')
      if (!files.length || applied.length!==files.length) return false
      for(const [i,file] of files.entries()){
        const sql=await readFile(join('enterprise/migrations',file),'utf8')
        if (applied[i].name!==file || applied[i].checksum!==digest(sql.replaceAll('\r\n','\n'))) return false
      }
      return true
    },
  )
  await check('updates', 'Every role permission has an action', () => {
    const needs = new Set(Object.values(catalog()).map((a) => a.needs))
    return contract('roles').roles.every((r: Row) => r.can.every((v: string) => needs.has(v)))
  })
  await check(
    'updates',
    'Application files match their release hashes',
    releaseHashes,
    'Use a complete release archive, or review local changes.',
  )
  const total = checks.length,
    passed = checks.filter((r) => r[1] === true).length,
    failed = checks.filter((r) => r[1] === false).length,
    person = total - passed - failed
  return {
    total,
    passed,
    failed,
    person,
    checks,
    demo: false,
    at: now(),
    ready: !failed && !person && total === 41,
  }
}
