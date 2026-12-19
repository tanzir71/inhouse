import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, config } from './fixture.mjs'

test('Enterprise deployment on a clean PostgreSQL server', { timeout: 300000 }, async (t) => {
  const { store, replica, database, dir } = await fixture(t)
  const { install } = await import('../../out/enterprise/install.js')
  const { systemCheck } = await import('../../out/enterprise/operations.js')
  const { act } = await import('../../out/enterprise/actions.js')
  const { intact } = await import('../../out/enterprise/audit.js')
  const { now, uid, token, digest } = await import('../../out/enterprise/core.js')
  const other = replica()
  const [a, b] = await Promise.all(
    [store, other].map((s) => s.transaction((db) => install(db, { ...config }))),
  )
  assert.notEqual(a.changed, b.changed)
  const { owner } = a.changed ? a : b
  const auth = { internal_person: owner }
  const run = (s, name, input, options = {}) => s.transaction((db) => act(db, name, input, auth, options))
  await t.test('Runtime cannot alter the schema or change ledger and log history', async () => {
    for (const sql of [
      'CREATE TABLE forbidden (i int)',
      'DELETE FROM log',
      'UPDATE ledger SET amount=0',
      'DELETE FROM inhouse_migration',
    ])
      await assert.rejects(store.pool.query(sql), { code: '42501' })
  })
  await t.test('System checks discard their synthetic operations', async () => {
    const r = await store.transaction((db) => systemCheck(db))
    const expected = [
      'The data folder is private',
      'A sender is configured',
      'Application files match their release hashes',
    ]
    assert.deepEqual(
      r.checks.filter((x) => x[1] === false).map((x) => x[0]),
      expected,
    )
    assert.equal(r.total, 41)
    assert.equal(await store.transaction((db) => db.value('SELECT count(*) FROM person')), 1)
  })
  const { installedRoles, departures, fileColumns } = await import('./permissions.mjs')
  await t.test('Every installed PostgreSQL role and action, including ended grants', () =>
    store.transaction(installedRoles, { discard: true }),
  )
  await t.test('Concurrent API replicas share request keys, quotas and history', async () => {
    const input = { name: 'Concurrent shop', phone: '+254712555144', plan: 'standard' },
      once = uid()
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        run(i % 2 ? store : other, 'parcels.add_merchant', input, { once }),
      ),
    )
    assert.equal(results[0].ok, true, JSON.stringify(results[0]))
    for (const r of results) assert.deepEqual(r, results[0])
    assert.equal(
      (await run(other, 'parcels.add_merchant', { ...input, name: 'Changed' }, { once })).code,
      'bad_input',
    )
    assert.equal(await store.transaction((db) => db.value('SELECT count(*) FROM merchant')), 1)
    const bearer = digest(token()),
      id = uid()
    await store.transaction((db) =>
      db.add('assistant', {
        id,
        name: 'Probe',
        acts_for: owner,
        key_hash: bearer,
        key_ends: '0000',
        can: '["parcels.list_orders"]',
        a_day: 2,
        until_at: now(120),
      }),
    )
    const responses = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        (i % 2 ? store : other).transaction((db) => act(db, 'parcels.list_orders', {}, { bearer })),
      ),
    )
    assert.equal(responses.filter((r) => r.ok).length, 2)
    assert.equal(responses.filter((r) => r.code === 'over_limit').length, 4)
    await store.transaction((db) => db.update('assistant', id, { until_at: now(-1) }))
    assert.equal(
      (await other.transaction((db) => act(db, 'parcels.list_orders', {}, { bearer }))).code,
      'not_allowed',
    )
    assert.ok(await store.transaction(intact))
  })
  await t.test(
    'Shop isolation, approvals, MCP, CLI, tracking, delivery, checks, stock, visits and payout',
    async () => {
      const { journey } = await import('./journey.mjs')
      await journey({ store, other, owner, dir })
    },
  )
  await t.test('Departure revokes sessions and pending work before queued changes', () =>
    departures({ store, other, owner }),
  )
  await t.test('Checks imports retain column positions and omit hidden values', () =>
    store.transaction((db) => fileColumns(db, owner), { discard: true }),
  )
  const { upgrade } = await import('./upgrades.mjs')
  for (const version of [1, 5]) {
    await t.test('Upgrade from 00' + version + ', failed batch rollback and restart', () =>
      upgrade({ database, version, dir, reference: store }),
    )
  }
  const { readActions, credentials, recovery } = await import('./recovery.mjs')
  await t.test('Existing read actions and all five Checks sources', () => readActions(store, owner))
  await t.test('Passkey origin, verification, signature, counter, replay and revocation', () =>
    credentials(store, owner),
  )
  const { authenticator } = await import('./authenticator.mjs')
  await t.test('Chrome virtual security key registers, signs in and can be removed', () =>
    authenticator(store, owner),
  )
  await t.test('Restore encrypted files and ledger, verify log and reject copied credentials', () =>
    recovery({ store, owner, dir, database, originalStarter: (a.changed ? a : b).starter_password }),
  )
})
