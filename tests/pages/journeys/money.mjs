import { receipt, disputed } from './reconciliation.mjs'
import { upload } from './tracking.mjs'
import assert from 'node:assert/strict'
import { make, plan, send, track } from './delivery.mjs'
import { suggestColumns } from '../../../app/tools/pay/matching.js'

async function evening(e, ref) {
  const desk = e.actor(e.demo ? 'farah' : e.owner.id)
  let run = { id: 'R-118', rider: 'brian' }
  let client,
    prepaid = 'TC-60481'
  if (!e.demo) {
    await e.staff('rider', ref + ' rider')
    client = await e.shop(ref + ' shop')
    const parcels = await make(e.actor(client.id), ref, 4)
    prepaid = parcels[0]
    for (const parcel of parcels) await desk.run('parcels.scan', { parcel, hub: e.hub })
    run = (await plan(desk, e.hub, e.today)).runs.find((r) => r.stops.includes(parcels[0]))
    assert.ok(run)
  }
  if (ref === 'CASH') {
    client ??= await e.shop('Cash shop')
    const amount = (await track(e.owner, prepaid)).cash
    const input = { parcel: prepaid, amount, reference: 'Advance payment 123' }
    await e.owner.run('parcels.mark_paid', input)
    assert.equal((await e.owner.request('parcels.mark_paid', input)).ok, false)
  }
  const sent = await send(desk, run.id)
  const rider = e.actor(e.demo ? run.rider : null, sent.link)
  const read = async () => (await rider.run('parcels.list_runs')).runs[0]
  const initial = await read()
  return { desk, rider, read, client, prepaid, run: run.id, stops: initial.stops }
}

export const money = {
  '08 Rider evening': async (e) => {
    const { rider, read, stops } = await evening(e, 'EVE')
    const p = await rider.view('r/' + rider.link)
    await p.setViewportSize({ width: 375, height: 700 })
    const button = (name) => p.getByRole('button', { name, exact: true })
    const deliver = async () => {
      await button('Delivered and paid').click()
      await button('Record delivery').click()
    }
    await p.getByText(stops[0].id, { exact: true }).waitFor()
    await deliver()
    await p.getByText(stops[1].id, { exact: true }).waitFor()
    await p.getByRole('link', { name: 'Couldn’t deliver' }).click()
    await p.getByLabel('Nobody home').check()
    await button('Save, go to the next stop').click()
    await p.getByText(stops[2].id, { exact: true }).waitFor()
    await p.context().setOffline(true)
    try {
      await deliver()
      await p.getByText(/1 waiting/).waitFor()
      await deliver()
      await p.getByText(/2 waiting/).waitFor()
    } finally {
      await p.context().setOffline(false)
    }
    await p.getByText(/0 waiting/).waitFor()
    await button('Send now').click()
    const arrived = (await read()).stops.slice(0, 4)
    assert.deepEqual(
      arrived.map((r) => r.status),
      ['delivered', 'failed', 'delivered', 'delivered'],
    )
    assert.deepEqual(
      arrived.map((r) => r.version),
      stops.slice(0, 4).map((r) => r.version + 1),
    )
  },
  '09 Cash': async (e) => {
    const { desk, rider, run, stops, client, prepaid } = await evening(e, 'CASH')
    const shop = e.actor(client.id)
    const { id: photo } = await upload(e, rider, 'delivery')
    assert.ok(stops.find((p) => p.id === prepaid).paid)
    let due = 0
    for (const p of stops) {
      const amount = p.paid ? 0 : p.cash
      due += amount
      const input = {
        parcel: p.id,
        at: e.now(),
        place: { lat: p.lat ?? -1.29, lng: p.lng ?? 36.79, accuracy_m: 8 },
        result: 'delivered',
        amount,
        paid_by: amount ? 'cash' : 'prepaid',
        ...(p.id === prepaid ? { photo } : {}),
      }
      const options = { once: 'delivery-' + p.id, seen_version: p.version }
      const first = await rider.run('parcels.record_try', input, options)
      assert.deepEqual(await rider.run('parcels.record_try', input, options), first)
    }
    const notes = { 1000: Math.floor(due / 100000) }
    const coins = due % 100000
    const count = { run, notes, coins }
    assert.equal((await desk.request('parcels.count_cash', count)).ok, false)
    assert.equal((await rider.run('parcels.count_cash', count)).counted, due)
    const hub = await desk.run('parcels.count_cash', { run, notes: { 1000: notes[1000] - 1 }, coins })
    assert.equal(hub.hub_gap, -100000)
    assert.equal((await desk.request('parcels.close_cash', { run })).ok, false)
    const result = await desk.run('parcels.close_cash', { run, why_short: 'One note missing at the desk' })
    assert.equal(result.gap, -100000)
    const gaps = async () => (await desk.run('parcels.list_cash')).gaps.filter((g) => g.run === run)
    const [gap] = await gaps()
    assert.deepEqual([gap.amount, gap.person], [-100000, e.demo ? 'farah' : 'Joel Owner'])
    await desk.run('parcels.settle_gap', { gap: gap.id, how: 'Recovered note, receipt 457' })
    assert.equal((await gaps()).length, 0)
    assert.equal((await rider.request('parcels.list_runs')).ok, false)
    const action = 'parcels.close_cash'
    const audit = await e.owner.run('access.log', { action })
    assert.ok(audit.rows.some((r) => r.action === action && r.person === desk.id))
    await receipt(e, shop, prepaid, photo)
    await disputed(e, shop, client.merchant, prepaid)
  },
  '10 Two at one desk': async (e) => {
    const parcel = 'TC-60481'
    if (!e.demo) {
      const { merchant } = await e.shop('Edit shop')
      await e.tx((db) =>
        db.add('parcel', {
          id: e.uid(),
          merchant_id: merchant,
          code: parcel,
          hub_id: e.hub,
          phone: '0712555000',
          address: '21 Example Street',
          area: 'Kilimani',
          zone: 'next_day_city',
          recipient: 'Customer',
          said_g: 500,
          cash: 100000,
          made_at: e.now(),
        }),
      )
    }
    const first = e.actor(e.demo ? 'farah' : e.owner.id)
    const second = await first.second()
    const seen = (await track(second, parcel)).version
    await first.run('parcels.change_order', { parcel, changes: { address: '20 Park Road' }, seen_version: seen })
    const edit = { parcel, changes: { note: 'Side entrance' }, seen_version: seen }
    const conflict = await second.request('parcels.change_order', edit)
    assert.equal(conflict.code, 'conflict')
    await second.run('parcels.change_order', { ...edit, seen_version: conflict.version })
    const merged = await track(first, parcel)
    assert.deepEqual([merged.address, merged.note], ['20 Park Road', 'Side entrance'])
  },
  '11 A statement': async (e) => {
    const clerk = e.actor(e.demo ? 'bilal' : e.owner.id)
    const columns = {}
    for (const [key, cells] of Object.entries(e.sample.paySample)) {
      columns[key] = suggestColumns(key, cells)
      await clerk.sheet(key, cells)
    }
    const report = await clerk.run('pay.match', { orders: 'orders', statement: 'statement', columns })
    const { lines } = await clerk.run('pay.gaps', { statement: report.id, over: 0 })
    assert.deepEqual([lines.length, report.due - report.paid], [42, 17827])
    const request = { statement: report.id, lines: lines.map((l) => l.id), message: 'Check these payments' }
    const claim = await clerk.run('pay.send_claim', request, { once: 'claim-1' })
    assert.ok(claim.id)
    assert.deepEqual(await clerk.run('pay.send_claim', request, { once: 'claim-1' }), claim)
    assert.equal((await clerk.run('pay.gaps', { statement: report.id })).state, 'claimed')
  },
  '12 Pay the riders': async (e) => {
    const farah = e.actor(e.demo ? 'farah' : await e.staff('operations_lead', 'Farah'))
    const peter = e.actor(e.demo ? 'peter' : await e.staff('accounts_lead', 'Peter'))
    let run = 'week-50'
    const rider = e.demo ? 'peterochieng' : await e.staff('rider', 'Weekly rider')
    if (!e.demo) {
      await e.tx(async (db) => {
        await db.add('run', {
          id: e.uid(),
          code: 'R-955',
          rider_id: rider,
          hub_id: e.hub,
          day: e.day(-4),
          km: 100,
          minutes: 120,
          state: 'closed',
          sent_at: e.now(-4 * 86400),
          closed_at: e.now(-4 * 86400 + 7200),
        })
        await db.add('pay_account', {
          id: e.uid(),
          owner_kind: 'person',
          owner_id: rider,
          kind: 'bank',
          name: 'Weekly rider',
          ends: '2345',
          number_secret: db.seal('000012345'),
          typed_by: e.owner.id,
          accepted_by: peter.id,
          state: 'in_use',
        })
      })
      const made = await farah.run('pay.make_run', { kind: 'riders', from: e.day(-5), to: e.day(-3) })
      run = made.id
      assert.equal((await peter.request('pay.approve_run', { run })).ok, false)
      // Simulate the end of the one-day question window on the isolated fixture.
      await e.tx((db) => db.update('pay_run', run, { review_until: e.now(-60) }))
    }
    const original = (await peter.run('pay.list_runs')).find((r) => r.id === run)
    assert.equal(original.made_by, farah.id)
    assert.equal((await farah.request('pay.approve_run', { run })).ok, false)
    const approved = await peter.run('pay.approve_run', { run })
    assert.equal(approved.total, original.total)
    assert.ok(approved.total > 0)
    const [columns, ...rows] = (await peter.run('pay.payout_file', { run, format: 'bank_csv' })).rows
    assert.ok(rows.length > 0)
    const amount = columns.indexOf('amount')
    assert.ok(rows.every((row) => Number(row[amount]) > 0))
    if (!e.demo) assert.equal(Math.round(Number(rows[0][amount]) * 100), approved.total)
    else {
      assert.equal(approved.total, 38821000)
      await peter.run('pay.payout_file', { run, format: 'mobile_money_csv' })
    }
    await e.owner.run('access.remove_person', { person: rider, last_day: e.today, work_goes_to: farah.id })
    const settlement = { person: rider, reference: 'Weekly pay received' }
    const final = async () => (await peter.run('pay.list_final')).find((f) => f.id === rider)
    assert.ok((await final()).lines.some((l) => l.run === run))
    assert.equal((await peter.request('pay.settle_final', settlement)).ok, false)
    await peter.run('pay.mark_run', { run, state: 'sent', reference: 'Week 50' })
    assert.equal((await peter.request('pay.settle_final', settlement)).ok, false)
    await peter.run('pay.mark_run', { run, state: 'arrived', reference: 'Week 50' })
    assert.equal((await final()).lines.length, 0)
    await peter.run('pay.settle_final', settlement)
    assert.equal((await final()).state, 'settled')
  },
}
