import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { generateKeyPairSync, randomBytes, sign, createHash } from 'node:crypto'
import { now, digest, catalog, uid, ActionError } from '../../out/enterprise/core.js'
import { sessionFor, makeLink, loginFinish } from '../../out/enterprise/sessions.js'
import { passkey } from '../../out/enterprise/passkeys.js'
import { backup, restore, readSnapshot } from '../../out/enterprise/backup.js'
import { intact } from '../../out/enterprise/audit.js'
import { saveUpload, privateFile } from '../../out/enterprise/files.js'
import { identity } from '../../out/enterprise/access.js'
import { config } from './fixture.mjs'
import { act } from '../../out/enterprise/actions.js'
import { runBoundedQuery } from '../../out/enterprise/query.js'

export async function readActions(store, owner) {
  const failures = []
  for (const a of Object.values(catalog())) {
    if (
      a.kind !== 'read' ||
      a.input.required?.length ||
      a.name === 'access.system_check' ||
      a.places === 'anyone'
    )
      continue
    try {
      const r = await store.transaction((db) => act(db, a.name, {}, { internal_person: owner }), {
        discard: true,
      })
      if (r.code === 'failed') failures.push([a.name, r.say])
    } catch (e) {
      failures.push([a.name, e.message, e.position])
    }
  }
  for (const look_at of ['parcels', 'visits', 'pay', 'plan', 'file']) {
    const spec = {
      look_at,
      last_days: 1,
      steps: [
        { field: 'status', op: 'eq', value: 'done' },
        { group: 'subject', order: 'times', minimum: 1, source: 'trial' },
      ],
    }
    await store.transaction((db) => runBoundedQuery(db, spec, '2026-01-01', '2026-01-02'))
  }
  assert.deepEqual(failures, [])
}
export async function credentials(store, owner) {
  const tx = (f) => store.transaction(f)
  const rp = 'office.example',
    origin = 'https://' + rp
  process.env.INHOUSE_PASSKEYS = '1'
  await tx((db) => db.set('public_url', origin))
  const auth = { session: digest((await tx((db) => sessionFor(db, owner, false))).session) }
  const call = (step, body = {}, as = {}) => tx((db) => passkey(db, as, body, step, 'local', origin))
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const { x, y } = publicKey.export({ format: 'jwk' })
  const hex = (s) => Buffer.from(s, 'hex'),
    b64 = (b) => b.toString('base64url'),
    hash = (b) => createHash('sha256').update(b).digest()
  const key = Buffer.concat([
    hex('a5010203262001215820'),
    Buffer.from(x, 'base64url'),
    hex('225820'),
    Buffer.from(y, 'base64url'),
  ])
  const id = randomBytes(32),
    base = { id: b64(id), type: 'public-key' }
  const data = Buffer.concat([hash(rp), hex('4500000000'), Buffer.alloc(16), hex('0020'), id, key])
  const obj = Buffer.concat([
    hex('a363666d74646e6f6e656761747453746d74a068617574684461746158'),
    Buffer.from([data.length]),
    data,
  ])
  const client = (type, challenge, origin) =>
    Buffer.from(JSON.stringify({ type: 'webauthn.' + type, challenge, origin, crossOrigin: false }))
  const { challenge } = (await call('register', {}, auth)).options
  const create = {
    ...base,
    challenge,
    clientDataJSON: b64(client('create', challenge, origin)),
    attestationObject: b64(obj),
  }
  assert.ok((await call('save', create, auth)).ok)
  const assertion = async (count, site = origin, flags = 5) => {
    const { challenge } = (await call('login')).options
    const json = client('get', challenge, site)
    const bytes = Buffer.concat([hash(rp), Buffer.from([flags, 0, 0, 0, count])])
    return {
      ...base,
      challenge,
      clientDataJSON: b64(json),
      authenticatorData: b64(bytes),
      userHandle: b64(Buffer.from(owner)),
      signature: b64(sign('sha256', Buffer.concat([bytes, hash(json)]), privateKey)),
    }
  }
  const refused = async (data) => assert.equal((await call('verify', data)).ok, false)
  await refused(await assertion(1, 'https://other.example'))
  await refused(await assertion(2, origin, 1))
  const good = await assertion(4)
  assert.ok((await call('verify', good)).session)
  await refused(good)
  await refused(await assertion(3))
  await refused({ ...(await assertion(5)), signature: b64(randomBytes(64)) })
  assert.ok((await call('remove', base, auth)).ok)
  await refused(await assertion(6))
  await tx((db) => db.set('public_url', ''))
  delete process.env.INHOUSE_PASSKEYS
}
export async function recovery({ store, owner, dir, database, originalStarter }) {
  const tx = (f) => store.transaction(f)
  const session = digest((await tx((db) => sessionFor(db, owner, false))).session)
  const saved = await tx((db) =>
    saveUpload(db, { session }, new File(['order,cash\nsample,22\n'], 'records.csv'), 'orders'),
  )
  const file = await tx(async (db) => privateFile(db, await identity(db, { session }), saved.result.id))
  await assert.rejects(
    tx((db) => privateFile(db, { id: null }, saved.result.id)),
    ActionError,
  )
  const link = digest(await tx((db) => makeLink(db, 'customer', uid(), null, 300)))
  const balances = (db) =>
    db.all('SELECT account_id,sum(amount) AS amount FROM ledger GROUP BY account_id ORDER BY account_id')
  const original = await tx(balances)
  const copy = await tx((db) => backup(db))
  const from = join(dir, 'backups', copy.backup),
    target = join(dir, 'recovered')
  const { admin, store: restored } = await database('recovered')
  await assert.rejects(restore(store, from, target), /empty/)
  const result = await restore(admin, from, target)
  assert.deepEqual(result.counts, copy.counts)
  assert.deepEqual(await restored.transaction(balances), original)
  assert.equal(digest(await readFile(join(target, 'files', file.path.split(/[\\/]/).at(-1)))), file.sha256)
  assert.ok(await restored.transaction(intact))
  for (const auth of [{ session }, { link }])
    await assert.rejects(
      restored.transaction((db) => identity(db, auth)),
      ActionError,
    )
  assert.ok(await tx((db) => identity(db, { session })))
  const replacement = randomBytes(24).toString('hex')
  const starter = (await readFile(join(target, 'recovery-starter.txt'), 'utf8')).trim()
  const login = (input) =>
    restored.transaction((db) => loginFinish(db, { phone: config.phone, ...input }, 'restored'))
  assert.ok(originalStarter && starter && originalStarter !== starter)
  assert.equal((await login({ starter: originalStarter, replacement })).ok, false)
  assert.equal((await login({ starter, replacement })).ok, true)
  assert.equal((await login({ starter, replacement })).ok, false)
  assert.equal((await login({ password: replacement })).ok, true)
  const signed = join(from, 'manifest.json')
  const manifest = JSON.parse(await readFile(signed, 'utf8'))
  manifest.mac = 'invalid'
  await writeFile(signed, JSON.stringify(manifest))
  await assert.rejects(
    tx((db) => readSnapshot(db, from)),
    /keys/,
  )
  const again = await restored.transaction((db) =>
    act(db, 'access.list_people', {}, { internal_person: owner }),
  )
  assert.ok(again.ok)
  assert.ok(await restored.transaction(intact))
}
