import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { config } from './fixture.mjs'

export async function replica(role, size, env = process.env) {
  const child = fork(new URL('./replica.mjs', import.meta.url), [role], {
    env: { ...env, INHOUSE_POOL_SIZE: String(size) },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const exited = once(child, 'exit')
  const [{ port }] = await Promise.race([
    once(child, 'message'),
    exited.then(() => { throw Error(role + ' could not start') }),
  ])
  return {
    url: port && 'http://127.0.0.1:' + port,
    async stop() {
      let stats
      child.once('message', result => { stats = result })
      if (child.connected) child.send('stop')
      const [code] = await exited
      assert.equal(code, 0, role)
      assert.ok(stats, role)
      return stats
    },
  }
}

export function passed(answer, action) {
  assert.equal(answer.ok, true, action + ' ' + (answer.code ?? '') + ' ' + (answer.say ?? ''))
  return answer.result
}

export async function client(url, session = '') {
  const headers = session ? { cookie: 'inhouse=' + session } : {}
  const context = await (await fetch(url + '/api/context', { headers })).json()
  assert.ok(context.csrf)
  assert.equal(!!context.user, !!session)
  headers['x-inhouse-csrf'] = context.csrf
  async function post(path, body) {
    const form = body instanceof FormData
    const res = await fetch(url + '/api/' + path, {
      method: 'POST',
      headers: form ? headers : { ...headers, 'Content-Type': 'application/json' },
      body: form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    })
    return passed(await res.json(), body.action ?? path)
  }
  return {
    act: (action, input = {}) => post('act', { action, input, confirm: true, once: randomUUID() }),
    upload(bytes, purpose = 'orders') {
      const form = new FormData()
      form.set('file', new Blob([bytes]), 'batch.csv')
      form.set('purpose', purpose)
      return post('upload', form)
    },
    async download(id, expected) {
      const result = await fetch(url + '/api/file/' + id, { headers, signal: AbortSignal.timeout(30000) })
      assert.equal(result.status, 200)
      assert.ok(expected.equals(Buffer.from(await result.arrayBuffer())))
    },
  }
}

export const order = their_number => ({
  their_number, recipient: 'Sample Customer', phone: '0712555124',
  address: 'Main street 1', area: 'Kilimani', weight_g: 600, cash: 50000,
})
export async function seed(store, orders = 100) {
  const { install } = await import('../../out/enterprise/install.js')
  const { sessionFor } = await import('../../out/enterprise/sessions.js')
  const { act } = await import('../../out/enterprise/actions.js')
  const { uid, now } = await import('../../out/enterprise/core.js')
  const { company } = await import('../../out/enterprise/database.js')
  const tx = f => store.transaction(f)
  const { owner, starter_password } = await tx(db => install(db, { ...config }))
  const shop = uid(), merchant = uid()
  await tx(async db => {
    const place_id = await db.setting('default_place')
    // Previously counted cash bags give the cash page settled history.
    for (let i = 0; i < 20; i++) {
      const run_id = uid()
      await db.add('run', { id: run_id, code: 'RUN-' + i, hub_id: place_id, day: now().slice(0,10), state: 'closed' })
      await db.add('cash_count', { id: uid(), run_id, side: 'hub', notes: '{}', total: 50000,
        should_be: 50000, by: owner, at: now() })
      await db.add('cash_bag', { id: uid(), code: 'BAG-' + i, hub_id: place_id, run_id,
        state: 'in_safe', amount: 50000, at: now() })
    }
    await db.add('merchant', { id: merchant, name: 'Example store', plan: 'small_shop' })
    await db.add('person', { id: shop, company_id: (await company(db)).id,
      name: 'Sample shop', phone: '+254712555011', state: 'active' })
    await db.add('grant_', { id: uid(), person_id: shop, role_id: 'merchant', place_id, given_at: now() })
    await db.add('merchant_person', { person_id: shop, merchant_id: merchant,
      can: '[]', is_owner: 1, added_by: owner, added_at: now() })
  })
  const run = async (name, input, person = owner) => passed(
    await tx(db => act(db, name, input, { internal_person: person }, { confirm: true, once: uid() })), name)
  const session = async (person = owner) => (await tx(db => sessionFor(db, person, false))).session
  const parcels = (await run('parcels.add_order', {
    orders: Array.from({ length: orders }, (_, n) => order('SEED-' + n)),
  }, shop)).added.map(row => row.id)
  assert.equal(parcels.length, orders)
  return { run, session, parcels, owner, merchant, shop, starter_password, tx }
}
