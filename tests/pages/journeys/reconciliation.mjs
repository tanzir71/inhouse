import assert from 'node:assert/strict'
import { verifyCode } from './tracking.mjs'

export async function receipt(e, shop, parcel, photo) {
  const visitor = e.actor(e.demo ? 'visitor-tandem' : null)
  const [ordinary] = await shop.run('parcels.make_links', { parcels: [parcel] })
  const customer = await verifyCode(e, visitor, parcel)
  const view = () => customer.run('parcels.open_tracking_link')
  const proof = await view()
  assert.ok(proof.paid_before)
  assert.equal(proof.photo, photo)
  assert.equal(proof.returns.state, 'available')
  const plain = await e.actor(visitor.id, ordinary.link).run('parcels.open_tracking_link')
  assert.ok(!plain.photo)
  if (!e.demo) {
    const client = (await visitor.page()).request
    const read = (link) => client.get(e.base + 'api/file/' + photo, { headers: { 'X-Inhouse-Link': link } })
    assert.equal((await read(ordinary.link)).ok(), false)
    assert.ok((await read(customer.link)).ok())
  }
  await customer.run('parcels.ask_to_return', { why: 'Wrong size' })
  assert.equal((await view()).returns.state, 'open')
  await shop.run('parcels.answer_problem', { parcels: [parcel], answer: 'bring_back' })
  assert.equal((await view()).returns.state, 'accepted')
  const input = { parcel, received: true, why: 'Received at returns desk' }
  await e.owner.run('parcels.return_parcel', input)
  assert.equal((await e.owner.request('parcels.return_parcel', input)).ok, false)
  assert.equal((await view()).returns.state, 'received')
}

export async function disputed(e, shop, merchant, line) {
  const finance = e.actor(e.demo ? 'peter' : await e.staff('accounts_lead', 'Merchant approver'))
  const statement = () => shop.run('pay.explain')
  const due = async () => {
    const rows = await finance.run('pay.explain', { merchant })
    return rows.filter((r) => r.merchant === merchant && r.due <= e.today).reduce((sum, r) => sum + r.net, 0)
  }
  const original = await due()
  const lines = (await statement()).lines
  const charge = lines.find((l) => l.id === line)
  assert.ok(charge.net > 0)
  assert.ok(lines.some((l) => l.id === 'return-' + line && l.net === -14000))
  const input = { line, text: 'Check the charge on this parcel' }
  const { id: question } = await shop.run('pay.ask_about_line', input)
  assert.equal((await shop.request('pay.ask_about_line', input)).ok, false)
  assert.ok((await statement()).lines.find((l) => l.id === line).questioned)
  const rest = await due()
  assert.equal(original - rest, charge.net)
  assert.ok(rest > 0)
  const maker = e.demo ? e.actor('farah') : e.owner
  const run = await maker.run('pay.make_run', { kind: 'merchants', from: e.day(-1), to: e.today })
  const bill = await finance.run('pay.explain', { run: run.id, merchant })
  assert.ok(bill.lines.length)
  assert.equal(
    bill.lines.reduce((sum, r) => sum + r.net, 0),
    rest,
  )
  const text = 'This charge will be handled separately.'
  await finance.run('pay.answer_question', { question, text })
  const result = await statement()
  assert.equal(result.questions.find((q) => q.id === question).answer, text)
  assert.equal(await due(), charge.net)
  if (e.demo) {
    // The public sample freezes the clock and omits accounts for some other
    // shops. Supply only those prerequisites in this disposable browser.
    await (
      await finance.page()
    ).evaluate(() =>
      globalThis.journeyClient.store.transaction((state) => {
        state.now = new Date(Date.parse(state.now) + 86401000).toISOString()
        const accounts = state.tables.pay_account
        for (const { id: person, name, company } of state.tables.merchant) {
          if (company !== 'tandem' || accounts.some((a) => a.person === person && a.state === 'checked')) continue
          accounts.push({
            id: crypto.randomUUID(),
            company,
            person,
            name,
            method: 'bank',
            last: '1234',
            version: 1,
            state: 'checked',
            demo_number: '00001234',
          })
        }
      }),
    )
  } else {
    await e.tx(async (db) => {
      // Fixture accounts and elapsed review time for all merchants in this batch.
      const ids = await db.all('SELECT owner_id FROM pay_line WHERE pay_run_id=?', [run.id])
      for (const { owner_id } of ids) {
        await db.add('pay_account', {
          id: e.uid(),
          owner_kind: 'merchant',
          owner_id,
          kind: 'bank',
          name: 'Shop',
          ends: '2345',
          number_secret: db.seal('000012345'),
          typed_by: e.owner.id,
          accepted_by: finance.id,
          state: 'in_use',
        })
      }
      await db.update('pay_run', run.id, { review_until: e.now(-60) })
    })
  }
  const approval = await finance.request('pay.approve_run', { run: run.id })
  if (approval.code === 'waiting') {
    const decision = await e.owner.run('access.answer', { request: approval.request, yes: true })
    assert.equal(decision.decision, 'approved')
  } else assert.ok(approval.ok, approval.say)
  const amounts = []
  for (const format of e.demo ? ['bank_csv', 'mobile_money_csv'] : ['bank_csv']) {
    const [columns, ...rows] = (await finance.run('pay.payout_file', { run: run.id, format })).rows
    const amount = columns.indexOf('amount')
    amounts.push(...rows.map((r) => Math.round(Number(r[amount]) * 100)))
  }
  assert.ok(amounts.includes(rest))
  assert.equal(
    amounts.reduce((a, b) => a + b, 0),
    run.total,
  )
  for (const state of ['sent', 'arrived'])
    await finance.run('pay.mark_run', { run: run.id, state, reference: 'Synthetic settlement' })
}
