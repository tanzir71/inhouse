import { branding, callbacks, verifyCode } from './tracking.mjs'
import assert from 'node:assert/strict'
import { guessColumns } from '../../../app/tools/parcels/fields.js'

export const order = (ref, cash = 100000) => ({
  their_number: ref,
  recipient: 'Example Customer',
  phone: '0712555444',
  area: 'Kilimani',
  address: '21 Example Street',
  weight_g: 500,
  cash,
})
export const make = async (person, prefix, count, extra = {}) =>
  (
    await person.run('parcels.add_order', {
      orders: Array.from({ length: count }, (_, i) => order(prefix + '-' + i)),
      ...extra,
    })
  ).added.map((r) => r.id)
export const plan = (staff, hub, day) =>
  staff.run('parcels.plan_run', { hub, day, leaves_at: '09:00', dry_run: false })
export const send = async (staff, id) => (await staff.run('parcels.send_runs', { runs: [id] }))[0]
export const track = async (person, parcel) => (await person.run('parcels.track', { parcel })).parcel

async function sheet(e, name) {
  const { id } = await e.shop(name)
  const person = e.actor(id)
  if (!e.demo) await person.run('parcels.add_order', { orders: [order('MW-2214')] })
  const orders = e.sample.merchantSample
  const input = { orders }
  const { preview } = await person.run('parcels.add_order', input, { dry_run: true })
  assert.deepEqual([orders.length, preview.ready, preview.fix.length, preview.already_here.length], [24, 21, 2, 1])
  return { person, input, preview }
}

export const delivery = {
  '01 File to door': async (e) => {
    const { id, merchant } = await e.shop('File shop')
    const staff = e.actor(e.demo ? 'farah' : e.owner.id)
    if (!e.demo) {
      await e.staff('rider', 'Import rider')
      await e.actor(id).run('parcels.add_order', { orders: [order('MW-2198'), order('MW-2214')] })
    }
    const sheet = structuredClone(e.sample.sample)
    const address = guessColumns(sheet[0]).indexOf('address')
    const quoted = 'Office "North", 12 Park Road'
    sheet[1][address] = quoted
    await staff.sheet('sample', sheet)
    const columns = { ...guessColumns(e.sample.sample[0]), merchant }
    const rows = await staff.run('parcels.read_file', { file: 'sample', columns })
    assert.ok(rows.some((row) => row.address === quoted))
    const orders = rows.filter((r) => !r.duplicate && !r.issue)
    assert.deepEqual([rows.length, orders.length], [64, 58])
    const input = { orders, file_id: 'sample' }
    const first = await staff.run('parcels.add_order', input)
    assert.equal(first.ready, 58)
    assert.equal((await staff.run('parcels.add_order', input)).ready, 0)
    const parcel = first.added[0].id
    await staff.run('parcels.scan', { parcel, hub: e.hub })
    const dispatch = await plan(staff, e.hub, e.today)
    const run = dispatch.runs.find((r) => r.stops.includes(parcel))
    assert.ok(run, 'Imported parcel missing from plan')
    const sent = await send(staff, run.id)
    const page = await staff.view('r/' + sent.link)
    await page.getByRole('button', { name: 'Delivered and paid' }).waitFor()
    const mine = await e.actor(run.rider, sent.link).run('parcels.list_runs')
    assert.deepEqual(
      mine.runs.map((r) => r.id),
      [run.id],
    )
    assert.ok(mine.runs[0].stops.some((p) => p.id === parcel))
  },
  '02 A shop morning': async (e) => {
    const { person, input, preview } = await sheet(e, 'Morning shop')
    const result = await person.run('parcels.add_order', input)
    const parcels = result.added.map((r) => r.id)
    assert.deepEqual([new Set(parcels).size, result.you_get_shown], [21, preview.you_get_shown])
    const labels = await person.run('parcels.print_labels', { parcels, label: 'a4_8' })
    assert.equal(labels.parcels.length, 21)
    const pickup = await person.run('parcels.ask_pickup', { day: e.next, slot: 'am', parcels: 21 })
    assert.ok(pickup.id)
    assert.equal((await person.run('parcels.add_order', input)).ready, 0)
    await person.view('m/orders', /Paste numbers/)
  },
  '03 A dropped line': async (e) => {
    const { person, input, preview } = await sheet(e, 'Interrupted shop')
    const other = await person.second()
    const first = input.orders
      .filter((o) => preview.orders.some((row) => row.their_number === o.their_number))
      .slice(0, 14)
    const batch = await person.run('parcels.add_order', { orders: first })
    assert.equal(batch.ready, 14)
    const remainder = await Promise.all([person, other].map((tab) => tab.run('parcels.add_order', input)))
    assert.deepEqual(remainder.map((r) => r.ready).sort(), [0, 7])
    const accepted = [...batch.added, ...remainder.flatMap((r) => r.added)]
    assert.equal(new Set(accepted.map((r) => r.their_number)).size, 21)
    const rows = (await other.run('parcels.list_orders')).rows
    assert.equal(rows.filter((r) => accepted.some((p) => p.their_number === r.their_number)).length, 21)
  },
  '04 Follow many': async (e) => {
    const { id } = await e.shop('Lookup shop')
    const shop = e.actor(id)
    const numbers = (await make(shop, 'BULK', 13)).reverse()
    numbers.splice(5, 0, 'TC-00000')
    const results = await shop.run('parcels.find_many', { numbers })
    assert.deepEqual(
      results.map((r) => r.number),
      numbers,
    )
    assert.deepEqual(
      results.filter((r) => !r.matches.length).map((r) => r.number),
      ['TC-00000'],
    )
    const p = await shop.view('m/orders', /Paste numbers/)
    await p.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copied = text
          },
        },
      }),
    )
    await p.getByRole('button', { name: 'Paste numbers' }).click()
    await p.locator('textarea').fill(numbers.join('\n'))
    await p.getByRole('button', { name: 'Find orders' }).click()
    await p.getByRole('button', { name: '1 not found' }).waitFor()
    assert.deepEqual(
      await p
        .locator('table tbody tr')
        .evaluateAll((rows) => rows.map((r) => r.innerText.match(/TC-\d{5}/)?.[0]).filter(Boolean)),
      numbers.filter((n) => n !== 'TC-00000'),
    )
    for (let i = 0; i < 5; i++) await p.locator('table tbody tr').nth(i).locator('input[type=checkbox]').check()
    await p.getByRole('button', { name: 'Copy links' }).click()
    await p.waitForFunction(() => window.copied)
    const links = (await p.evaluate(() => window.copied)).split('\n')
    assert.equal(new Set(links.map((line) => line.split('#/t/')[1])).size, 5)
  },
  '05 Eight problems': async (e) => {
    const { id, merchant } = await e.shop('Problem shop')
    const shop = e.actor(id)
    if (!e.demo)
      await e.tx(async (db) => {
        for (let i = 0; i < 8; i++) {
          const parcel = e.uid()
          await db.add('parcel', {
            id: parcel,
            merchant_id: merchant,
            code: 'TC-' + (80000 + i),
            hub_id: e.hub,
            phone: '0712555000',
            address: '21 Example Street',
            area: 'Kilimani',
            zone: 'next_day_city',
            recipient: 'Customer',
            said_g: 500,
            cash: 100000,
            status: 'failed',
            tries: 2,
            made_at: e.now(),
          })
          await db.add('problem', {
            id: e.uid(),
            parcel_id: parcel,
            why: 'nobody_home',
            found: 'Door closed',
            opened_at: e.now(),
            answer_by: e.now(7200),
          })
        }
      })
    const list = (state = 'waiting') => shop.run('parcels.list_problems', { state })
    const issues = await list()
    assert.equal(issues.length, 8)
    const input = { parcels: issues.slice(0, 3).map((r) => r.parcel), answer: 'try_again', day: e.next, slot: 'am' }
    const { preview } = await shop.run('parcels.answer_problem', input, { dry_run: true })
    assert.equal(preview.length, 3)
    assert.ok(preview.every((r) => Number.isSafeInteger(r.cost)))
    assert.equal((await list()).length, 8)
    assert.deepEqual(await shop.run('parcels.answer_problem', input), preview)
    const fourth = issues[3].parcel
    const [{ link }] = await shop.run('parcels.make_links', { parcels: [fourth] })
    await e.actor(e.demo ? 'visitor-tandem' : null, link).run('parcels.pick_time', { day: e.next, slot: 'pm' })
    assert.equal((await list()).length, 4)
    assert.ok((await list('answered')).some((r) => r.parcel === fourth && r.answer === 'customer_picks'))
    await shop.view('m/orders', /Paste numbers/)
  },
  '06 A hand-over': async (e) => {
    const { id } = await e.shop('Handover shop')
    const shop = e.actor(id)
    const parcels = await make(shop, 'PACK', 9, { pickup: { day: e.next, slot: 'am' } })
    const orders = await shop.run('parcels.list_pickups', { day: e.next })
    const pickup = orders.find((r) => r.items?.includes(parcels[0])).id
    for (const parcel of parcels.slice(0, 8)) await e.owner.run('parcels.scan', { parcel, pickup, hub: e.hub })
    const open = await shop.run('parcels.hand_over', { pickup, count: 9 })
    assert.deepEqual([open.done, open.scanned, open.remaining], [false, 8, [parcels[8]]])
    assert.equal((await shop.run('parcels.hand_over', { pickup, count: 8, left_behind: open.remaining })).done, true)
    assert.equal((await track(shop, parcels[0])).status, 'picked_up')
    assert.equal((await track(shop, parcels[8])).status, 'new')
  },
  '07 A customer': async (e) => {
    const { id, merchant } = await e.shop('Reschedule shop')
    const shop = e.actor(id)
    const [parcel] = await make(shop, 'TIME', 1)
    const visitor = e.actor(e.demo ? 'visitor-tandem' : null)
    const [publicRow] = await visitor.run('parcels.track_number', { numbers: [parcel] })
    assert.deepEqual(Object.keys(publicRow).sort(), ['area', 'day', 'place'])
    await branding(e, shop, visitor)
    const [byReference] = await visitor.run('parcels.track_number', { shop: 'coast-shop', numbers: ['TIME-0'] })
    assert.deepEqual(byReference, publicRow)
    const customer = await verifyCode(e, visitor, parcel)
    assert.equal((await customer.run('parcels.open_tracking_link')).to_pay, undefined)
    await customer.run('parcels.pick_time', { day: e.next, slot: 'pm' })
    await callbacks(e, shop, () => make(shop, 'CALL', 3))
    await e.owner.run('parcels.scan', { parcel, hub: e.hub })
    if (!e.demo) await e.staff('rider', 'Tomorrow rider')
    const chosen = await plan(e.owner, e.hub, e.next)
    const run = chosen.runs.find((r) => r.stops.includes(parcel))
    assert.ok(run, 'Rescheduled order missing from the new day')
    const replacement = e.demo ? 'rider-22' : await e.staff('rider', 'Replacement rider')
    await e.owner.run('parcels.assign_rider', { run: run.id, rider: replacement })
    const next = (await e.owner.run('parcels.list_runs', { day: e.next })).runs.find((r) => r.id === run.id)
    assert.equal(next.rider, replacement)
    assert.ok(next.stops.some((r) => r.id === parcel))
    if (!e.demo) {
      await e.tx((db) => db.update('merchant', merchant, { off_at: e.now() }))
      assert.equal((await visitor.run('parcels.public_page', { shop: 'coast-shop' })).shop, null)
      assert.equal((await customer.request('parcels.open_tracking_link')).ok, false)
      assert.equal((await shop.request('parcels.shop_page')).ok, false)
    }
  },
}
