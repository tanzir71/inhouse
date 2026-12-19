import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture, config } from './fixture.mjs'
import { client, order, replica, seed } from './traffic.mjs'

const pool = Number(process.argv[2])
assert.ok([2, 6].includes(pool))
const sustained = process.argv[3] === 'sustained'
const rounds = sustained ? 60 : 20
const interval = 1000
const initial = sustained ? 200 : 100
const bytes = Buffer.from('order,cash\n' + 'sample,500\n'.repeat(6000))
function latency(times) {
  times.sort((a, b) => a - b)
  const at = p => Math.round(times[Math.ceil(p * times.length) - 1])
  return { requests: times.length, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1) }
}

test('Two API processes and two workers, API pool ' + pool, { timeout: 180000 }, async t => {
  const { store } = await fixture(t, { disk: true })
  const { parcels, session, shop, tx } = await seed(store, initial)
  const { queueNotice } = await import('../../out/enterprise/sessions.js')
  const processes = []
  const start = async (role, size) => {
    const child = await replica(role, size)
    processes.push(child)
    return child.url
  }
  const summary = { pool, initial, interval, fileBytes: bytes.length,
    dbBytes: await tx(db => db.value('SELECT pg_database_size(current_database())')) }
  const times = {}, errors = []
  try {
    const urls = [await start('api', pool), await start('api', pool)]
    const clients = []
    for (let i = 0; i < 12; i++) {
      const credential = i < 3 ? await session(shop) : i < (sustained ? 4 : 6) ? '' : await session()
      clients.push(await client(urls[i % 2], credential))
    }
    const file = await clients[10].upload(bytes)
    await clients[11].download(file.id, bytes)
    await tx(async db => {
      for (let i = 0; i < 100; i++) await queueNotice(db, config.phone, 'Sample ' + i, 'reminder')
    })
    await Promise.all([start('worker', 2), start('worker', 2)])
    const pending = [], startTime = performance.now()
    for (let n = 0; n < rounds; n++) {
      const due = startTime + n * interval
      await delay(Math.max(0, due - performance.now()))
      for (const [i, c] of clients.entries()) {
        const kind = i < 3 ? 'order' : i < 6 ? 'tracking' : i < 8 ? 'cashRead'
          : i < 10 ? 'cashChange' : i === 10 ? 'upload' : 'download'
        pending.push((async () => {
          try {
            if (kind === 'order') {
              const result = await c.act('parcels.add_order', { orders: [order('LOAD-' + n + '-' + i)] })
              assert.equal(result.added.length, 1)
            } else if (kind === 'tracking' && sustained && i !== 3) {
              const parcel = parcels[n * 3 + i - 3]
              const result = await c.act('parcels.track', { parcel })
              assert.equal(result.parcel.id, parcel)
            } else if (kind === 'tracking') {
              const [result] = await c.act('parcels.track_number', { numbers: [parcels[n * 3 + i - 3]] })
              assert.ok(result.place)
            } else if (kind === 'cashRead') {
              const result = await c.act('parcels.list_cash')
              assert.equal(result.bags.length, 20)
            } else if (kind === 'cashChange') {
              await c.act('parcels.change_cash', {
                parcel: parcels[n * 2 + i - 8], amount: 50100, why: 'New total',
              })
            } else if (kind === 'upload') assert.ok((await c.upload(bytes)).id)
            else await c.download(file.id, bytes)
          } catch (error) {
            errors.push([kind, error.message])
          }
          // Include late dispatch, even if the prior burst has not drained.
          ;(times[kind] ??= []).push(performance.now() - due)
        })())
      }
    }
    await Promise.all(pending)
    await delay(Math.max(0, startTime + rounds * interval - performance.now()))
    const elapsed = (performance.now() - startTime) / 1000
    summary.all = latency(Object.values(times).flat())
    summary.perSecond = +((summary.all.requests - errors.length) / elapsed).toFixed(2)
    summary.errors = errors.length
    summary.latencyTarget = summary.all.p95 <= 1000 && summary.all.p99 <= 2500
    summary.groups = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, latency(v)]))
  } finally {
    summary.processes = await Promise.all(processes.map(child => child.stop()))
  }
  summary.finalBytes = await tx(db => db.value('SELECT pg_database_size(current_database())'))
  summary.jobs = await tx(db => db.one(
    'SELECT count(sent_at) AS sent, count(failed_at) AS failed, sum(tries-1) AS retries FROM delivery_queue'))
  console.log(JSON.stringify(summary))
  assert.equal(errors.length, 0, JSON.stringify(errors.slice(0, 5)))
  for (const api of summary.processes.slice(0, 2)) assert.ok(api.acquisitions >= 6 * rounds)
  for (const worker of summary.processes.slice(2)) assert.ok(worker.ticks > 0)
  assert.deepEqual(summary.jobs, { sent: 100, failed: 0, retries: 0 })
  assert.deepEqual(await tx(db => db.one('SELECT count(*) AS orders,sum(cash) AS cash FROM parcel')),
    { orders: initial + 3 * rounds, cash: (initial + 3 * rounds) * 50000 + 200 * rounds })
  assert.equal(await tx(db => db.value("SELECT count(*) FROM file WHERE path<>''")), rounds + 1)
})
