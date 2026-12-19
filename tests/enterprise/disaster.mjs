import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rename, readdir, rm, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixture } from './fixture.mjs'
import { seed, order, replica, client } from './traffic.mjs'

test('Pool and worker failures, then loss of the entire source installation', { timeout: 240000 }, async t => {
  const vault = await mkdtemp(join(tmpdir(), 'inhouse-drill-'))
  t.after(() => rm(vault, { recursive: true, force: true, maxRetries: 5 }))
  const cleanups = []
  const dispose = async () => { while (cleanups.length) await cleanups.pop()() }
  t.after(dispose)
  const source = await fixture({ after: fn => cleanups.push(fn) }, { disk: true })
  const key = process.env.INHOUSE_MASTER_KEY
  process.env.INHOUSE_POOL_SIZE = '2'
  const app = { ...source, ...await seed(source.store), workers: [source.replica(), source.replica()] }
  const { pressure, retries } = await import('./pressure.mjs')
  const { file, csv } = await pressure(app)
  await retries(app)
  const { backupFailures, capture, recover } = await import('./snapshots.mjs')
  await backupFailures(app)
  const { expected, copy, started, credentials } = await capture(app)
  const from = join(vault, 'copy')
  await cp(join(source.dir, 'backups', copy.backup), from, { recursive: true })
  const later = await app.run('parcels.add_order', { orders: [order('AFTER-COPY')] }, app.shop)
  assert.equal(later.added.length, 1)
  const loss = performance.now()
  await dispose()
  await assert.rejects(readdir(source.dir), { code: 'ENOENT' })

  // A fresh server, roles, migrations and private volume. Only the encrypted
  // export and the separately held master key are available for restoration.
  const target = await fixture(t, { disk: true })
  process.env.INHOUSE_MASTER_KEY = key
  // A failed attempt must leave the recovery database and private folder
  // available for a complete copy. Use a second, damaged export.
  const broken = join(vault, 'incomplete')
  await cp(from, broken, { recursive: true })
  const manifest = JSON.parse(await readFile(join(broken, 'manifest.json'), 'utf8'))
  const last = Object.keys(JSON.parse(manifest.body).files).at(-1)
  const unavailable = join(broken, 'files', last)
  await rename(unavailable, unavailable + '.missing')
  const { connect } = await import('../../out/enterprise/database.js')
  const { restore } = await import('../../out/enterprise/backup.js')
  const attempt = connect(target.migration)
  try {
    await assert.rejects(restore(attempt, broken, target.dir), { code: 'ENOENT' })
    assert.deepEqual(await readdir(target.dir), [])
    assert.equal(await attempt.transaction(db => db.value('SELECT count(*) FROM company')), 0)
  } finally {
    await attempt.close()
  }
  const start = performance.now()
  const restored = JSON.parse(execFileSync(process.execPath,
    ['out/enterprise/main.js', 'restore', '--from=' + from, '--to=' + target.dir, '--json'],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, DATABASE_URL: target.migration } }))
  const end = performance.now()
  assert.equal(restored.restored, copy.backup)
  assert.deepEqual(restored.counts, copy.counts)
  const session = await recover(target, expected, credentials, copy.counts)
  const api = await replica('api', 2)
  try {
    const user = await client(api.url, session)
    await user.download(file.id, Buffer.from(csv))
    assert.equal((await user.act('parcels.list_cash')).bags.length, 20)
  } finally {
    await api.stop()
  }
  const available = performance.now()
  const workers = await Promise.all([replica('worker', 2), replica('worker', 2)])
  await Promise.all(workers.map(s => s.stop()))
  assert.deepEqual(await readdir(join(target.dir, 'outgoing')), [])
  assert.equal(await target.store.transaction(db => db.value(
    'SELECT count(*) FROM delivery_queue WHERE sent_at IS NULL AND failed_at IS NULL')), 0)
  console.log(JSON.stringify({ exposureMs: Math.round(loss - started), lostOrders: 1,
    restoreMs: Math.round(end - start), recoveryMs: Math.round(available - loss),
    tables: Object.keys(copy.counts).length, rows: Object.values(copy.counts).reduce((a,b) => a+b),
    files: expected.files.length, logs: copy.counts.log, bytes: copy.bytes }))
})
