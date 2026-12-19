import assert from 'node:assert/strict'
import { readdir, readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from './fixture.mjs'
import { act } from '../../out/enterprise/actions.js'
import { worker } from '../../out/enterprise/worker.js'
import { identity } from '../../out/enterprise/access.js'
import { intact } from '../../out/enterprise/audit.js'
import { ActionError, digest, now, uid, token } from '../../out/enterprise/core.js'
import { company, connect, identifier } from '../../out/enterprise/database.js'
import { loginBegin, loginFinish, queueNotice } from '../../out/enterprise/sessions.js'

export async function backupFailures({ workers, tx, run, dir, owner }) {
  const tick = () => Promise.all(workers.map(s => worker(s)))
  const schedule = () => tx(db => db.setting('nightly_backup'))
  const backups = () => readdir(join(dir, 'backups'))
  const nightly = () => run('access.schedule_backups', { enabled: true })
  const manual = () => workers[0].transaction(db =>
    act(db, 'access.backup', {}, { internal_person: owner }, { confirm: true }), { retries: 0 })
  const grant = uid(), delegate = uid()
  await tx(async db => {
    await db.add('person', { id: delegate, company_id: (await company(db)).id,
      name: 'Temporary owner', phone: '+254712555012', state: 'active' })
    await db.add('grant_', { id: grant, person_id: delegate, role_id: 'rider',
      place_id: await db.setting('default_place'), given_at: now() })
  })
  const denied = await tx(db => act(db, 'access.schedule_backups', { enabled: true },
    { internal_person: delegate }, { confirm: true }))
  assert.equal(denied.code, 'not_allowed')
  await tx(db => db.update('grant_', grant, { role_id: 'owner' }))
  await run('access.schedule_backups', { enabled: true }, delegate)
  await tx(db => db.update('grant_', grant, { ended_at: now() }))
  await tick()
  assert.ok((await schedule()).error)
  assert.deepEqual(await backups(), [])
  await nightly()
  const file = await tx(db => db.value("SELECT path FROM file WHERE path<>'' LIMIT 1"))
  const path = join(dir, 'files', file)
  await rename(path, path + '.unavailable')
  try {
    assert.equal((await manual()).ok, false)
    await tick()
    const failed = await schedule()
    assert.ok(failed.error && failed.retry >= now(3590))
    assert.deepEqual(await backups(), [])
    assert.equal(await tx(db => db.value('SELECT count(*) FROM backup')), 0)
  } finally {
    await rename(path + '.unavailable', path)
  }
  await tick()
  assert.deepEqual(await backups(), [])
  await tx(async db => db.set('nightly_backup', { ...await db.setting('nightly_backup'), retry: now(-1) }))
  const start = performance.now()
  await tick()
  const scheduledMs = Math.round(performance.now() - start)
  const finished = await schedule()
  assert.ok(finished.last && !finished.error)
  await tick()
  assert.equal((await backups()).length, 1)
  const attempts = await Promise.all([manual(), manual()])
  assert.equal(attempts.filter(r => r.ok).length, 1)
  assert.match(attempts.find(r => !r.ok).say, /backup is in progress/)
  assert.equal((await backups()).length, 2)
  assert.equal((await run('access.list_backups', {})).rows.length, 2)
  console.log(JSON.stringify({ scheduledMs, successfulScheduled: 1, simultaneousManual: attempts.length }))
}

async function evidence(db) {
  assert.ok(await intact(db))
  return {
    balances: await db.all('SELECT account_id,sum(amount) AS total FROM ledger GROUP BY account_id ORDER BY account_id'),
    cash: await db.value('SELECT sum(amount) FROM cash_bag'),
    parcels: await db.value('SELECT sum(cash) FROM parcel'),
    audit: digest(JSON.stringify(await db.all('SELECT * FROM log ORDER BY n'))),
    files: await db.all("SELECT path,sha256 FROM file WHERE path<>'' ORDER BY path"),
  }
}

export async function capture({ tx, run, parcels, owner, shop, merchant, starter_password }) {
  const password = token(24)
  const login = await tx(db => loginFinish(db,
    { phone: config.phone, starter: starter_password, replacement: password }, 'source'))
  assert.ok(login.ok)
  const session = digest(login.session)
  await run('pay.add_correction', {
    amount: 10000, from_account: 'Till', to_account: 'Bank', why: 'Deposit',
  })
  const link = digest((await run('parcels.make_links', { parcels: [parcels[0]] }, shop))[0].link)
  const bearer = digest((await run('parcels.make_shop_key', {
    name: 'Orders', can: ['parcels.orders.see'],
  }, shop)).secret)
  await run('access.connect_app', { name: 'Sample', actions: ['parcels.list_orders'] })
  await run('parcels.send_track_code', { parcel: parcels[0] })
  await tx(async db => {
    for (const auth of [{ session }, { link }, { bearer }]) assert.ok(await identity(db, auth))
    await loginBegin(db, config.phone, 'source')
    await db.add('passkey', { id: uid(), public_key: 'fixture', person_id: owner, made_at: now() })
    await db.add('credential_challenge', { hash: digest(token()), purpose: 'login', ends_at: now(300) })
    await db.add('assistant', { id: uid(), name: 'Sample', key_hash: digest(token()), key_ends: '0000',
      acts_for: owner, can: '["parcels.list_orders"]', until_at: now(3600) })
    const parcel_id = await db.value('SELECT id FROM parcel WHERE code=?', [parcels[0]])
    await db.add('message', { id: uid(), parcel_id, channel: 'WhatsApp', way: 'out', text: 'Sample',
      state: 'sent', at: now(-700) })
    const supplier_id = uid(), purchase = uid()
    await db.add('supplier', { id: supplier_id, name: 'Example supplies' })
    await db.add('buy_order', { id: purchase, code: 'PO-1', supplier_id, place_id: await db.setting('default_place'),
      total: 1200, state: 'asked', made_by: owner })
    await queueNotice(db, config.phone, 'Sample purchase', 'purchase', null, null, null, purchase)
    const endpoint = uid()
    await db.add('shop_news', { id: endpoint, merchant_id: merchant, secret: db.seal(uid()),
      url: 'https://example.invalid/sample', events: '["made"]' })
    await db.add('shop_news_sent', { id: uid(), shop_news_id: endpoint, event: 'made', parcel_id,
      body: JSON.stringify({ at: now() }), next_at: now() })
    await db.add('shared_sheet', { id: uid(), merchant_id: merchant, url: db.seal('https://example.invalid/sample'), next_at: now() })
  })
  const expected = await tx(evidence)
  assert.equal(expected.cash, 1000000)
  assert.deepEqual(expected.balances.map(r => r.total), [10000, -10000])
  const started = performance.now()
  const copy = await run('access.backup', { note: 'Disaster rehearsal' })
  console.log(JSON.stringify({ manualMs: Math.round(performance.now() - started) }))
  return { copy, expected, started, credentials: { session, link, bearer, password } }
}

export async function recover(target, expected, { session, link, bearer, password }, counts) {
  const store = connect(target.runtime)
  const tx = f => store.transaction(f)
  try {
    assert.deepEqual(await tx(evidence), expected)
    for (const row of expected.files) {
      assert.equal(digest(await readFile(join(target.dir, 'files', row.path))), row.sha256)
    }
    await tx(async db => {
      for (const [table, total] of Object.entries(counts)) {
        const actual = await db.value('SELECT count(*) FROM ' + identifier(table))
        assert.equal(actual, table === 'credential_challenge' ? 0 : total, table)
      }
      assert.equal(await db.value("SELECT count(*) FROM parcel WHERE their_number='AFTER-COPY'"), 0)
      assert.equal(await db.value("SELECT state FROM buy_order WHERE code='PO-1'"), 'not_sent')
      assert.equal(await db.value("SELECT count(*) FROM message WHERE state='needs_person' AND channel='WhatsApp'"), 1)
      assert.equal(await db.value('SELECT count(*) FROM shop_news WHERE is_on=1'), 0)
      assert.equal(await db.value('SELECT count(*) FROM shop_news_sent WHERE gave_up_at IS NULL'), 0)
      assert.equal((await db.setting('nightly_backup')).enabled, false)
      assert.equal(await db.value('SELECT count(*) FROM credential_challenge'), 0)
      for (const [table, column] of Object.entries({
        session: 'revocation', link: 'revoked_at', passkey: 'revoked_at', shop_key: 'stopped_at',
        app_key: 'stopped_at', assistant: 'stopped_at', login_code: 'used_at', track_code: 'used_at',
        shared_sheet: 'stopped_at',
      })) {
        const name = identifier(table)
        assert.ok(await db.value('SELECT count(*) FROM ' + name), table)
        assert.equal(await db.value('SELECT count(*) FROM ' + name + ' WHERE ' + identifier(column) + ' IS NULL'), 0, table)
      }
    })
    for (const auth of [{ session }, { link }, { bearer }]) await assert.rejects(tx(db => identity(db, auth)), ActionError)
    const login = input => tx(db => loginFinish(db, { phone: config.phone, ...input }, 'recovery'))
    assert.equal((await login({ password })).ok, false)
    const starter = (await readFile(join(target.dir, 'recovery-starter.txt'), 'utf8')).trim()
    const input = { starter, replacement: token(24) }
    const fresh = await login(input)
    assert.ok(fresh.ok)
    assert.equal((await login(input)).ok, false)
    return fresh.session
  } finally {
    await store.close()
  }
}
