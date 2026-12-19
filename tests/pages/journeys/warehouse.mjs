import { plan, send, track } from './delivery.mjs'
import assert from 'node:assert/strict'

async function inventory(e, code, cases, count = 1) {
  const owner = e.actor(e.demo ? 'rosa' : e.owner.id)
  const place = e.demo ? 'cebu' : e.hub
  const supplier = await owner.run('plan.change_supplier', { name: code + ' supplier', days: 2, smallest_order: 0 })
  const items = []
  for (let i = 1; i <= count; i++) {
    const name = code + ' ' + i
    items.push(
      await owner.run('plan.save_item', {
        code: code + '-' + i,
        name,
        kind: 'Food',
        supplier: supplier.id,
        cost: 1000,
        price: 300,
        per_case: 10,
        per_pallet: 12,
      }),
    )
  }
  await owner.run('plan.set_stock', { place, lines: items.map(({ id }) => ({ item: id, cases })) })
  const balance = async (name) => {
    const item = items.find((i) => i.name === name)
    const { rows } = await owner.run('plan.stock', { item: item.id, place })
    return rows.find((r) => r.id === item.id).amounts[place]
  }
  return { owner, place, items, balance }
}

async function recount(e, owner, place, receiver, name, expected) {
  const { id: count, links } = await owner.run('plan.start_count', { place, shelves: ['Front'], who: [receiver.id] })
  async function counter({ link }) {
    const person = e.actor(e.demo ? 'nestor' : null, link)
    const sheet = await person.run('plan.open_count')
    const line = sheet.lines.find((l) => l.name === name)
    assert.ok(line)
    for (const key of ['first', 'second', 'books', 'gap']) assert.ok(!(key in line))
    const save = (cases) =>
      person.request('plan.save_count', { count, shelf: line.shelf, lines: [{ id: line.id, cases, loose: 0 }] })
    return { line, save }
  }
  const first = await counter(links[0])
  assert.ok((await first.save(expected - 1)).ok)
  assert.equal((await first.save(expected)).code, 'conflict')
  const line = first.line.id
  const again = await owner.run('plan.settle_count', { line, how: 'count_again' })
  assert.notEqual(again.name, links[0].name)
  const second = await counter(again)
  assert.equal(second.line.id, line)
  assert.ok((await second.save(expected)).ok)
  const counts = await owner.run('plan.list_counts', { place })
  const result = counts.find((c) => c.id === count).lines.find((l) => l.id === line)
  assert.equal(result.how, 'agrees')
  assert.equal(result.second, expected)
}

export const warehouse = {
  '15 Low stock to delivered': async (e) => {
    const { owner, place, items, balance } = await inventory(e, 'TEA', 1, 2)
    const receiver = e.actor(e.demo ? 'nestor' : await e.staff('warehouse', 'Nestor'))
    const sales = items.flatMap(({ id }) =>
      Array.from({ length: 10 }, (_, i) => ({ item: id, week: e.day(-7 * (i + 1)), cases: 14, days_out: 0 })),
    )
    await owner.run('plan.set_sales', { place, lines: sales })
    const { orders } = await owner.run('plan.draft_orders', {
      items: items.map((i) => i.id),
      budget: 10000000,
      keep_days: 14,
    })
    assert.equal(orders.length, 1)
    const [{ id: order, lines }] = orders
    assert.equal(lines.length, 2)
    const [accepted, rejected] = lines
    assert.ok(accepted.cases > 2)
    await owner.run('plan.send_orders', { orders: [order], by: 'file' })
    const photo = e.demo
      ? 'data/photos/photo-01.jpg'
      : await (
          await receiver.page()
        ).evaluate(async () => {
          const image = await (await fetch('trial/data/photos/photo-01.jpg')).blob()
          return globalThis.journeyClient.upload(new File([image], 'delivery.jpg', { type: image.type }), 'receipt')
        })
    const receipt = await receiver.run('plan.receive', {
      order,
      photo,
      lines: lines.map((l) => ({ id: l.id, received: l.cases - 1, damaged: 1 })),
    })
    assert.equal(receipt.photo, photo)
    if (!e.demo) {
      const file = e.base + 'api/file/' + photo
      const read = async (actor) => (await (await actor.page()).request.get(file)).ok()
      assert.ok(await read(receiver))
      assert.ok(await read(owner))
      assert.ok(!(await read(e.actor(null))))
      await e.withDamagedUpload(photo, async () => assert.equal(await read(owner), false))
      assert.ok(await read(owner))
    }
    assert.equal(await balance(accepted.name), 1)
    const intake = { order, send_back: [rejected.id] }
    const once = crypto.randomUUID()
    await receiver.run('plan.take_in', intake, { once })
    await receiver.run('plan.take_in', intake, { once })
    assert.equal((await receiver.request('plan.take_in', intake)).ok, false)
    const expected = 1 + accepted.cases - 2
    assert.equal(await balance(accepted.name), expected)
    assert.equal(await balance(rejected.name), 1)
    await recount(e, owner, place, receiver, accepted.name, expected)
  },
  '16 A shop says yes': async (e) => {
    const {
      owner,
      place: hub,
      items: [product],
      balance,
    } = await inventory(e, 'COCOA', 10)
    if (!e.demo) {
      await e.staff('rider', 'Shop rider')
      await e.staff('rider', 'Return rider')
    }
    const place = e.demo ? { lat: 10.33, lng: 123.93, accuracy_m: 8 } : { lat: -1.29, lng: 36.79, accuracy_m: 8 }
    const area = 'Market Street'
    for (let i = 0; i < 3; i++) {
      const { id: shop } = await owner.run('visits.add_shop', {
        name: 'Market ' + i,
        address: 'Shop ' + i,
        area,
        phone: '071255510' + i,
        kind: 'retail',
        place,
      })
      await owner.run('plan.import_shop_orders', {
        shop,
        limit: 2000000,
        lines: [{ day: e.day(-7), item: product.id, qty: 11 }],
      })
    }
    const suggestions = await owner.run('plan.suggest_shops', { area, day: e.today, dry_run: false })
    assert.equal(suggestions.length, 3)
    const ids = suggestions.map((s) => s.id)
    const links = await owner.run('plan.send_suggestions', { suggestions: ids })
    const shops = links.map(({ link }) => e.actor(e.demo ? 'shop-guest' : null, link))
    for (const shop of shops) {
      const {
        lines: [line],
      } = await shop.run('plan.open_shop_order')
      assert.equal(line.qty, 11)
      const answer = await shop.run('plan.answer_order', { yes: true, lines: [{ item: line.item, qty: 10 }] })
      assert.equal(answer.state, 'changed')
      assert.equal(answer.total, 10 * product.price)
    }
    const { parcels } = await owner.run('plan.accept_orders', { orders: ids })
    assert.equal(new Set(parcels).size, 3)
    assert.equal(await balance(product.name), 7)
    const [sold, cancelled, returned] = parcels
    const read = async (index, state, amount) => {
      const order = await shops[index].run('plan.open_shop_order')
      assert.equal(order.parcel, parcels[index])
      assert.equal(order.state, state)
      assert.equal(order.owes, amount)
    }
    await read(1, 'confirmed', 3000)
    await owner.run('parcels.change_order', {
      parcel: cancelled,
      seen_version: (await track(owner, cancelled)).version,
      changes: { status: 'cancelled' },
    })
    await read(1, 'cancelled', 0)
    assert.equal(await balance(product.name), 8)
    for (const [index, parcel] of [
      [0, sold],
      [2, returned],
    ]) {
      await owner.run('parcels.scan', { parcel, hub })
      const run = (await plan(owner, hub, e.today)).runs.find((r) => r.stops.includes(parcel))
      const { link } = await send(owner, run.id)
      await read(index, 'on_the_way', 3000)
      const rider = e.actor(e.demo ? run.rider : null, link)
      const result =
        parcel === sold
          ? { result: 'delivered', amount: 3000, paid_by: 'cash' }
          : { result: 'failed', reason: 'refused' }
      await rider.run('parcels.record_try', { parcel, at: e.now(), place, ...result })
    }
    await read(0, 'delivered', 0)
    await read(2, 'confirmed', 3000)
    const handback = { parcel: returned, why: 'Refused at the door' }
    await owner.run('parcels.return_parcel', handback)
    assert.equal(await balance(product.name), 8)
    await owner.run('parcels.return_parcel', { ...handback, received: true })
    await read(2, 'returned', 0)
    assert.equal(await balance(product.name), 9)
  },
}
