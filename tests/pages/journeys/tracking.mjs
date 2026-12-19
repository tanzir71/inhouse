import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { Resolver } from 'node:dns/promises'

export async function upload(e, person, purpose) {
  if (e.demo && purpose === 'delivery') return { id: 'data/photos/photo-01.jpg' }
  return (await person.page()).evaluate(
    async ({ purpose, link, demo }) => {
      if (demo) {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 60
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = purpose === 'brand' ? 'blue' : 'orange'
        ctx.fillRect(10, 10, 40, 40)
        return { id: crypto.randomUUID(), mark: canvas.toDataURL() }
      }
      const response = await fetch('trial/data/photos/photo-0' + (purpose === 'courier' ? 2 : 1) + '.jpg')
      if (!response.ok) throw Error('Missing example image')
      const file = new File([await response.blob()], 'example.jpg', { type: 'image/jpeg' })
      return { id: await globalThis.journeyClient.upload(file, purpose, link) }
    },
    { purpose, link: person.link, demo: e.demo },
  )
}

export async function branding(e, shop, visitor) {
  const courier = await upload(e, e.owner, 'courier')
  await e.owner.run(
    'parcels.set_courier_page',
    { name: 'Coast Couriers', colour: '#144229', phone: '0712555100', logo: courier.id },
    { mark: courier.mark },
  )
  const logo = await upload(e, shop, 'brand')
  const changes = {
    name: 'Coast shop',
    address: 'coast-shop',
    colour: '#113366',
    logo: logo.id,
    return_days: 5,
    show: { amount: false, phone: false, contents: true, returns: true },
    messages: { delivered: true, made: false, on_the_way: true },
  }
  await shop.run('parcels.set_shop_page', changes, { mark: logo.mark })
  const settings = await shop.run('parcels.shop_page')
  assert.equal(settings.return_days, 5)
  assert.equal(settings.messages.made, false)
  assert.ok(settings.messages.delivered)
  const page = await visitor.run('parcels.public_page', { shop: changes.address })
  assert.equal(page.shop.show.amount, false)
  assert.equal(page.shop.show.contents, true)
  assert.equal(page.shop.colour, changes.colour)
  assert.equal(page.courier.name, 'Coast Couriers')
  for (const [name, source] of [
    ['shop', logo],
    ['courier', courier],
  ]) {
    const mark = page[name].logo
    if (e.demo) assert.equal(mark, source.mark)
    else {
      assert.ok(mark.endsWith(source.id))
      const response = await (await visitor.page()).request.get(e.base + mark)
      assert.ok(response.ok())
      assert.match(response.headers()['content-type'], /^image\//)
    }
  }
}

// Exercise the worker with a local receiver. No outbound request or DNS lookup.
export async function callbacks(e, shop, makeOrders) {
  const settings = { url: 'https://shop.example.com/events', events: ['made'] }
  const dns = mock.method(Resolver.prototype, 'resolve4', async () => ['93.184.216.34'])
  try {
    await shop.run('parcels.set_shop_news', { ...settings, on: true })
  } finally {
    dns.mock.restore()
  }
  const history = async () => (await shop.run('parcels.shop_page')).news[0].deliveries
  if (!e.demo) {
    const [arrived, pending, expired] = await makeOrders()
    const received = []
    const deliver = async (url, body, headers) => {
      assert.equal(url, settings.url)
      assert.match(headers[0], /^X-Inhouse-Signature: sha256=[\da-f]{64}$/)
      const { parcel, state } = JSON.parse(body)
      assert.equal(state, 'made')
      received.push(parcel)
      return { status: parcel === arrived ? 204 : 503 }
    }
    await e.sendNews(deliver)
    assert.deepEqual(received.sort(), [arrived, pending, expired].sort())
    const initial = await history()
    assert.ok(initial.find((d) => d.code === arrived).arrived_at)
    assert.ok(initial.find((d) => d.code === pending).next_at)
    await e.tx(async (db) => {
      const job = await db.one('SELECT j.* FROM shop_news_sent j JOIN parcel p ON p.id=j.parcel_id WHERE p.code=?', [
        expired,
      ])
      await db.update('shop_news_sent', job.id, {
        next_at: e.now(-1),
        body: JSON.stringify({ ...JSON.parse(job.body), at: e.now(-86401) }),
      })
      await db.sql('UPDATE shop_news_sent SET next_at=? WHERE parcel_id=(SELECT id FROM parcel WHERE code=?)', [
        e.now(-1),
        pending,
      ])
    })
    await e.sendNews(deliver)
    assert.equal(received.length, 4)
    assert.equal(received.at(-1), pending)
  }
  const rows = await history()
  assert.ok(rows.some((r) => r.arrived_at))
  assert.ok(rows.some((r) => r.next_at && r.tries === 2))
  assert.ok(rows.some((r) => r.gave_up_at))
  await shop.run('parcels.set_shop_news', { ...settings, on: false })
  assert.ok((await history()).every((r) => r.arrived_at || r.gave_up_at))
}

export async function verifyCode(e, visitor, parcel) {
  const issue = await visitor.run('parcels.send_track_code', { parcel })
  const code = e.demo ? issue.example : [...(await e.messages()).matchAll(/Your parcel code is (\d{6})/g)].at(-1)?.[1]
  assert.ok(code)
  const proof = await visitor.run('parcels.open_with_code', { parcel, code })
  assert.equal(proof.opened, true)
  return e.actor(visitor.id, proof.link)
}
