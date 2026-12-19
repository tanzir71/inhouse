// Launched only by the isolated load and recovery drills.
import { once } from 'node:events'
import { connect } from '../../out/enterprise/database.js'
import { httpServer } from '../../out/enterprise/http.js'
import { worker } from '../../out/enterprise/worker.js'

if (!process.send || process.env.NODE_ENV !== 'test' || new URL(process.env.DATABASE_URL).hostname !== '127.0.0.1')
  throw Error('Run using the test fixture.')

const store = connect()
const pool = store.pool
const stats = { peak: 0, waiting: 0, ticks: 0, acquisitions: 0, maxWaitMs: 0 }
const acquire = pool.connect.bind(pool)
pool.connect = async () => {
  const start = performance.now()
  const pending = acquire()
  stats.waiting = Math.max(stats.waiting, pool.waitingCount)
  const client = await pending
  stats.peak = Math.max(stats.peak, pool.totalCount - pool.idleCount)
  stats.maxWaitMs = Math.max(stats.maxWaitMs, Math.round(performance.now() - start))
  stats.acquisitions++
  return client
}
let server, timer, tick
async function work() {
  await worker(store)
  stats.ticks++
  timer = setTimeout(() => { tick = work() }, 5000)
}
if (process.argv[2] === 'api') {
  server = await httpServer(store)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
} else {
  tick = work()
}
process.send({ port: server?.address().port })
process.once('disconnect', () => process.exit(1))
process.once('message', async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  await tick
  clearTimeout(timer)
  await store.close()
  process.send(stats, () => process.exit(0))
})
