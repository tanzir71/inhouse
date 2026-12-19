import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { config } from './fixture.mjs'
import { client } from './traffic.mjs'
import { worker, sendDue, sendNews } from '../../out/enterprise/worker.js'
import { queueNotice } from '../../out/enterprise/sessions.js'
import { uid, now } from '../../out/enterprise/core.js'
import { httpServer } from '../../out/enterprise/http.js'
import { runBoundedQuery } from '../../out/enterprise/query.js'

export async function pressure({ replica, session, admin, tx }) {
  const store = replica()
  assert.equal(store.pool.options.max, 2)
  const api = await httpServer(store)
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  const url = 'http://127.0.0.1:' + api.address().port
  try {
    const user = await client(url, await session())
    const held = await Promise.all([store.pool.connect(), store.pool.connect()])
    const request = () => fetch(url + '/healthz', { signal: AbortSignal.timeout(15000) })
    try {
      const waiting = Array.from({ length: 8 }, request)
      for (let i = 0; i < 100 && store.pool.waitingCount !== 8; i++) await delay(10)
      assert.equal(store.pool.waitingCount, 8)
      const overflow = await request()
      assert.equal(overflow.status, 503)
      assert.equal(overflow.headers.get('retry-after'), '3')
      assert.equal((await overflow.json()).code, 'busy')
      const blocked = await Promise.all(waiting)
      for (const res of blocked) {
        assert.equal(res.status, 503)
        assert.equal(res.headers.get('retry-after'), '3')
        assert.equal((await res.json()).code, 'busy')
      }
    } finally {
      held.forEach(c => c.release())
    }
    assert.equal((await request()).status, 200)
    const csv = 'day,subject,amount,status\n' + Array.from({ length: 10000 },
      (_, i) => '2026-01-01,s' + (i % 100) + ',5,done\n').join('')
    const start = performance.now()
    const file = await user.upload(csv, 'checks')
    const source = await user.act('checks.add_file', { file: file.id, name: 'January' })
    assert.equal(source.rows, 10000)
    const importMs = Math.round(performance.now() - start)
    const query = db => runBoundedQuery(db, {
      look_at: 'file', last_days: 1, steps: [
        { field: 'status', op: 'eq', value: 'done' },
        { group: 'subject', order: 'times', minimum: 1, source: source.id },
      ],
    }, '2026-01-01', '2026-01-02')
    const result = await tx(query)
    assert.equal(result.read, 10000)
    assert.equal(result.matches.length, 100)
    assert.equal(result.matches[0].times, 100)
    // Hold only the disposable table. Extend the lock wait in this transaction
    // so the query's own ten-second deadline is the one that fires.
    await admin.transaction(async blocker => {
      await blocker.sql('LOCK TABLE check_entry IN ACCESS EXCLUSIVE MODE')
      await tx(async db => {
        await db.sql("SET LOCAL lock_timeout='14s'")
        const before = await db.value('SHOW statement_timeout')
        const started = performance.now()
        await assert.rejects(query(db), /ten seconds/)
        const timeoutMs = Math.round(performance.now() - started)
        assert.ok(timeoutMs >= 9800 && timeoutMs < 14000)
        assert.equal(await db.value('SHOW statement_timeout'), before)
        console.log(JSON.stringify({ importMs, rows: result.read, queryMs: result.ms, timeoutMs }))
      })
    })
    assert.equal((await tx(query)).read, 10000)
    for (let i = 0; i < 8; i++) await user.upload('ref,amount\n' + (i + ',100\n').repeat(50000))
    return { file, csv }
  } finally {
    await new Promise(resolve => api.close(resolve))
  }
}

export async function retries({ tx, run, shop, merchant, workers }) {
  const [a, b] = workers
  const both = () => Promise.all(workers.map(s => worker(s)))
  await both()
  await tx(db => queueNotice(db, config.phone, 'Sample notice', 'reminder'))
  const pending = () => tx(db => db.one("SELECT * FROM delivery_queue WHERE kind='reminder' ORDER BY created_at DESC LIMIT 1"))
  const events = []
  const failure = async (_to, _text, id) => { events.push(id); return false }
  await Promise.all(workers.map(s => sendDue(s, 1, failure)))
  const job = await pending()
  assert.equal(job.tries, 1)
  assert.ok(job.next_at >= now(55) && job.next_at <= now(61))
  await sendDue(b, 1, failure)
  assert.deepEqual(events, [job.id])
  const expire = () => tx(db => db.update('delivery_queue', job.id, { next_at: now(-1) }))
  await expire()
  // Simulate a lost acknowledgement and an expired lease while the first
  // sender is still running. A late failure must not replace the success.
  await sendDue(a, 1, async (...args) => {
    await failure(...args)
    await expire()
    await sendDue(b, 1, async (...retry) => { await failure(...retry); return true })
    return false
  })
  const finished = await pending()
  assert.equal(finished.tries, 3)
  assert.ok(finished.sent_at && !finished.failed_at)
  assert.deepEqual(events, [job.id, job.id, job.id])

  await tx(db => queueNotice(db, config.phone, 'Unreachable sender', 'retry'))
  const last = () => tx(db => db.one("SELECT * FROM delivery_queue WHERE kind='retry'"))
  const exhausted = (await last()).id
  for (let i = 1; i <= 5; i++) {
    await tx(db => db.update('delivery_queue', exhausted, { next_at: now(-1) }))
    await sendDue(workers[i % 2], 1, failure)
    const state = await last()
    assert.equal(state.tries, i)
    if (i < 5) assert.ok(state.next_at >= now(60 * i - 5) && state.next_at <= now(60 * i + 1))
    else assert.ok(state.failed_at && !state.sent_at)
  }
  await sendDue(a, 1, failure)
  assert.deepEqual(events.slice(3), Array(5).fill(exhausted))
  const parcel = await tx(db => db.value('SELECT id FROM parcel ORDER BY code LIMIT 1'))
  const endpoint = uid(), id = uid()
  await tx(async db => {
    await db.add('shop_news', { id: endpoint, merchant_id: merchant, secret: db.seal(uid()),
      url: 'https://example.invalid/events', events: '["made"]' })
    await db.add('shop_news_sent', { id, shop_news_id: endpoint, event: 'made', parcel_id: parcel,
      body: JSON.stringify({ at: now() }), next_at: now() })
  })
  const received = []
  const reject = async (_url, _body, headers) => {
    received.push(headers[1])
    return { status: 503 }
  }
  await Promise.all(workers.map(s => sendNews(s, reject)))
  const state = () => tx(db => db.row('shop_news_sent', id))
  assert.ok((await state()).next_at >= now(55))
  await sendNews(b, reject)
  assert.equal(received.length, 1)
  await tx(db => db.update('shop_news_sent', id, { next_at: now(-1) }))
  await sendNews(a, async (...args) => {
    await run('parcels.set_shop_news', { on: false, events: [], url: 'https://example.invalid/events' }, shop)
    return reject(...args)
  })
  await sendNews(b, reject)
  assert.deepEqual(received, Array(2).fill('X-Inhouse-Event: ' + id))
  const stopped = await state()
  assert.ok(stopped.gave_up_at && !stopped.next_at && !stopped.arrived_at)
  assert.equal(stopped.tries, 2)
  console.log(JSON.stringify({ notificationAttempts: finished.tries, exhausted: (await last()).tries, callbackAttempts: stopped.tries }))
}
