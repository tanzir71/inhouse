import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, config } from '../enterprise/fixture.mjs'
import { seed } from '../../app/demo/seed.mjs'
import { launch, staticServer } from './screens.mjs'
import { delivery } from './journeys/delivery.mjs'
import { money } from './journeys/money.mjs'
import { warehouse } from './journeys/warehouse.mjs'
import { people } from './journeys/people.mjs'
import { field } from './journeys/field.mjs'

const sample = seed()
const groups = [delivery, money, field, warehouse, people]
const selected = process.env.INHOUSE_JOURNEYS?.split(',').map(Number)
const stores = process.env.INHOUSE_STORE ? [process.env.INHOUSE_STORE] : ['demo', 'postgres']
const date = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10)

async function server(t) {
  const { store, dir, database } = await fixture(t)
  const { install } = await import('../../out/enterprise/install.js')
  const { company } = await import('../../out/enterprise/database.js')
  const { httpServer } = await import('../../out/enterprise/http.js')
  const { worker, sendNews } = await import('../../out/enterprise/worker.js')
  const { intact } = await import('../../out/enterprise/audit.js')
  const { sessionFor } = await import('../../out/enterprise/sessions.js')
  const { now, uid } = await import('../../out/enterprise/core.js')
  const { payDate } = await import('../../out/enterprise/dates.js')
  const tx = (fn) => store.transaction(fn)
  const { owner } = await tx((db) => install(db, { ...config, owner: 'Joel Owner' }))
  const hub = await tx((db) => db.setting('default_place'))
  const today = await tx((db) => payDate(db))
  let serial = 0
  const staff = async (role, name, merchant) =>
    tx(async (db) => {
      const id = uid()
      await db.add('person', {
        id,
        company_id: (await company(db)).id,
        name,
        state: 'active',
        phone: '+25471256' + String(++serial).padStart(4, '0'),
      })
      await db.add('grant_', { id: uid(), role_id: role, place_id: hub, person_id: id, given_at: now() })
      if (merchant)
        await db.add('merchant_person', {
          person_id: id,
          merchant_id: merchant,
          is_owner: 1,
          can: '[]',
          added_by: owner,
          added_at: now(),
        })
      if (role === 'rider')
        await db.add('rider', {
          person_id: id,
          hub_id: hub,
          vehicle: 'Bike',
          per_parcel: 10000,
          per_km: 20,
          cash_limit: 6000000,
        })
      return id
    })
  const shop = async (name) => {
    const merchant = uid()
    await tx((db) => db.add('merchant', { id: merchant, name, plan: 'small_shop' }))
    return { merchant, id: await staff('merchant', name + ' Owner', merchant) }
  }
  async function listen(db) {
    const http = await httpServer(db)
    http.listen(0, '127.0.0.1')
    await once(http, 'listening')
    t.after(async () => {
      http.closeAllConnections()
      await new Promise((resolve) => http.close(resolve))
    })
    return 'http://127.0.0.1:' + http.address().port + '/'
  }
  const fresh = async () => {
    const { store: empty } = await database('empty')
    const { owner } = await empty.transaction((db) => install(db, { ...config }))
    const { session } = await empty.transaction((db) => sessionFor(db, owner, false))
    return { url: await listen(empty), session }
  }
  const token = (id) => tx(async (db) => (await sessionFor(db, id, false)).session)
  // Simulate storage damage outside the application, only in the test directory.
  async function withDamagedUpload(id, inspect) {
    const name = await tx((db) => db.value('SELECT path FROM file WHERE id=?', [id]))
    assert.match(name, /^[A-Za-z0-9_-]{40,50}$/)
    const path = join(dir, 'files', name)
    const original = await readFile(path)
    const changed = Buffer.from(original)
    changed[0] ^= 1
    try {
      await writeFile(path, changed)
      await inspect()
    } finally {
      await writeFile(path, original)
    }
  }
  async function messages() {
    await worker(store)
    return readFile(join(dir, 'outgoing', 'setup-messages.txt'), 'utf8')
  }
  return {
    base: await listen(store),
    fresh,
    tx,
    uid,
    now,
    staff,
    shop,
    hub,
    owner,
    today,
    token,
    messages,
    withDamagedUpload,
    sendNews: (send) => sendNews(store, send),
    check: async () => assert.ok(await tx(intact)),
  }
}

// Only the test browser receives the reference to its own initialized client.
// No mocked actions or server responses. Interactive steps use the rendered UI.
async function tab(context, base, path) {
  const page = await context.newPage()
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/main.js*', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const marker = 'const routing=router(paths,demo)'
    assert.ok(source.includes(marker))
    await route.fulfill({ response, body: source.replace(marker, 'globalThis.journeyClient=app;' + marker) })
  })
  await page.goto(base + '#/' + path)
  await page.waitForFunction(() => !!globalThis.journeyClient)
  return { page, errors }
}
async function scenario(t, env, demo) {
  const { base, today } = env
  const contexts = new Map(),
    tabs = new Map()
  const opened = []
  t.after(async () => {
    const errors = opened.flatMap((o) => o.errors)
    await Promise.all([...contexts.values()].map((c) => c.close()))
    assert.deepEqual(errors, [])
  })
  async function context(id) {
    const key = demo ? 'demo' : id
    if (!contexts.has(key)) {
      const c = await env.browser.newContext({
        serviceWorkers: demo && t.name.startsWith('14 ') ? 'allow' : 'block',
        permissions: ['geolocation'],
        geolocation: { latitude: -1.29, longitude: 36.79, accuracy: 8 },
      })
      contexts.set(key, c)
      if (!demo && id)
        await c.addCookies([
          { url: base, name: 'inhouse', value: await env.token(id), httpOnly: true, sameSite: 'Lax' },
        ])
    }
    return contexts.get(key)
  }
  async function client(id, second = false) {
    const key = demo ? 'demo' : id
    if (!tabs.has(key) || second) {
      const entry = await tab(await context(id), base, id ? 'log' : 'sign-in')
      opened.push(entry)
      if (second) return entry.page
      tabs.set(key, entry.page)
    }
    return tabs.get(key)
  }
  const actor = (id, link, alternate) => {
    const page = () => alternate ?? client(id)
    const request = async (name, input = {}, options = {}) =>
      (await page()).evaluate(
        ({ name, input, actor, options }) => globalThis.journeyClient.act(name, input, actor, options),
        { name, input, actor: { id, link }, options: { confirm: true, ...options } },
      )
    async function run(name, ...args) {
      const r = await request(name, ...args)
      assert.equal(r.ok, true, name + ' ' + r.code + ' ' + r.say)
      return r.result
    }
    const view = async (path, text) => {
      const p = await page()
      if (demo) await p.evaluate((person) => sessionStorage.setItem('inhouse-person', person), id)
      await p.goto(base + '#/' + path)
      if (text)
        await p
          .getByText(text, { exact: typeof text === 'string' })
          .first()
          .waitFor()
      return p
    }
    const sheet = async (key, cells) =>
      (await page()).evaluate(([k, v]) => globalThis.journeyClient.files.set(k, v).has(k), [key, cells])
    return { run, request, page, view, sheet, id, link, second: async () => actor(id, link, await client(id, true)) }
  }
  const next = date(today, 1)
  return {
    ...env,
    sample,
    actor,
    context,
    demo,
    day: (n) => date(today, n),
    next: new Date(next).getUTCDay() === 0 ? date(today, 2) : next,
    owner: actor(demo ? 'joel' : env.owner),
    shop: async (name) => (demo ? { merchant: 'mwezi', id: 'joyce' } : env.shop(name)),
  }
}

for (const store of stores)
  test('Browser journeys · ' + store, { timeout: 1200000 }, async (t) => {
    const demo = store === 'demo'
    const browser = await launch()
    t.after(() => browser.close())
    const env = demo
      ? { ...(await staticServer()), today: sample.now.slice(0, 10), hub: 'kilimani', now: () => sample.now }
      : await server(t)
    if (demo) {
      t.after(env.close)
      env.base += 'demo/'
    }
    env.browser = browser
    const paths = Object.assign({}, ...groups)
    for (const [label, fn] of Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))) {
      if (selected && !selected.includes(parseInt(label))) continue
      await t.test(label, { timeout: 180000 }, async (sub) => fn(await scenario(sub, env, demo)))
    }
    if (!demo) await env.check()
  })
