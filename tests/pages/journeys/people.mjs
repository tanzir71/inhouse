import { publish } from './field.mjs'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

async function prepareCase(e, reviewer) {
  if (e.demo) {
    const preview = await reviewer.run('checks.test_rule', { rule: 'far', from: '2026-11-19', to: e.today })
    assert.equal(preview.matches.length, 4)
    return { person: 'brian', run: 'week-50', amount: 180000 }
  }
  const person = await e.staff('rider', 'Case rider')
  await e.tx((db) =>
    db.add('run', {
      id: e.uid(),
      code: 'R-959',
      rider_id: person,
      hub_id: e.hub,
      day: e.day(-10),
      km: 100,
      minutes: 60,
      state: 'closed',
      sent_at: e.now(-864000),
      closed_at: e.now(-860400),
    }),
  )
  const { id: run } = await reviewer.run('pay.make_run', { kind: 'riders', from: e.day(-10), to: e.day(-10) })
  const { id: rule } = await reviewer.run('checks.draft_rule', {
    catch: 'Review the rider payment',
    look_at: 'pay',
    last_days: 25,
    steps: [
      { field: 'subject', op: 'eq', value: person },
      { group: 'subject', order: 'amount', minimum: 1 },
    ],
  })
  await reviewer.run('checks.turn_on', {
    rule,
    when: { kind: 'daily', time: '08:30' },
    opens_for: reviewer.id,
    tell_person: false,
  })
  await reviewer.run('checks.run_now', { rule })
  return { person, run, amount: 500 }
}

export const people = {
  '17 A case': async (e) => {
    const reviewer = e.actor(e.demo ? 'nadia' : e.owner.id)
    const finance = e.actor(e.demo ? 'peter' : e.owner.id)
    const { person, run, amount } = await prepareCase(e, reviewer)
    const cases = await reviewer.run('checks.list_cases', { state: 'open' })
    const match = cases.find((r) => (e.demo ? r.id === '1184' : r.flagged_person === person))
    assert.equal(match.flagged_person, person)
    const input = { case: match.id }
    const get = () => reviewer.run('checks.get_case', input)
    const question = 'Please explain this amount.'
    const { link } = await reviewer.run('checks.tell_person', { ...input, text: question })
    const respondent = e.actor(e.demo ? person : null, link)
    assert.equal((await respondent.run('checks.open_question')).question, question)
    assert.equal((await respondent.request('checks.get_case', input)).ok, false)
    const text = 'The south gate was closed.'
    await respondent.run('checks.answer', { text })
    assert.equal((await respondent.request('checks.answer', { text: 'Another reply' })).ok, false)
    const before = await get()
    assert.equal(before.reply, text)
    assert.ok(before.available > amount)
    const total = async () => (await finance.run('pay.list_runs')).find((r) => r.id === run).total
    const original = await total()
    const hold = { ...input, amount, until: e.next }
    await reviewer.run('checks.hold_pay', hold, { once: 'case-hold' })
    await reviewer.run('checks.hold_pay', hold, { once: 'case-hold' })
    const after = await get()
    assert.equal(after.held - before.held, amount)
    assert.equal(before.available - after.available, amount)
    assert.equal(original - (await total()), amount)
    await reviewer.run('checks.decide', { ...input, result: 'partly', why: 'Reviewed the gate log.' })
    const decided = await get()
    assert.equal(decided.state, 'decided')
    assert.equal(decided.result, 'partly')
    assert.equal(decided.reply, text)
  },
  '18 Someone leaves': async (e) => {
    const company = await e.shop('Accounts desk')
    const seller = e.actor(company.id)
    const { roles } = JSON.parse(await readFile('contracts/roles.json', 'utf8'))
    const can = roles.find((r) => r.id === 'merchant_accounts').can
    const clerk = await seller.run('parcels.set_shop_person', { name: 'Accounts clerk', phone: '0712555171', can })
    // Model the invited colleague having completed sign-in.
    if (!e.demo) await e.tx((db) => db.update('person', clerk.id, { state: 'active' }))
    const member = e.actor(clerk.id)
    await member.run('pay.explain')
    assert.equal((await member.request('parcels.list_orders')).ok, false)
    await seller.run('parcels.remove_shop_person', { person: clerk.id })
    assert.equal((await member.request('pay.explain')).ok, false)
    await seller.run('pay.explain')
    const owner = e.actor(e.demo ? 'rosa' : e.owner.id)
    const person = e.demo ? 'liza' : await e.staff('field_person', 'Field worker leaving')
    const replacement = e.demo ? 'carmela' : await e.staff('field_person', 'Field worker taking over')
    const employee = e.actor(person)
    if (!e.demo && !(await owner.run('visits.list_steps')).some((r) => r.state === 'live')) await publish(owner, e)
    const area = 'North'
    const { id: shop } = await owner.run('visits.add_shop', {
      name: 'Corner Store',
      address: 'Market Street',
      area,
      kind: 'retail',
    })
    const { id: route } = await owner.run('visits.change_route', {
      route: 'new',
      name: 'North route',
      area,
      person,
      shops: [shop],
    })
    const { link } = await owner.run('visits.send_route', { route })
    const mobile = e.actor(e.demo ? person : null, link)
    const { id: ticket } = await owner.run('visits.change_ticket', { shop, who: person, text: 'Check the display' })
    const { id: assistant } = await owner.run('access.connect_assistant', {
      name: 'Visit helper',
      acts_for: person,
      can: ['visits.list_routes'],
      until: e.next,
    })
    await employee.run('visits.list_routes')
    await mobile.run('visits.list_routes')
    const assistants = () => owner.run('access.list_assistants')
    assert.ok((await assistants()).some((a) => a.id === assistant && !a.revoked))
    const reference = 'No outstanding work'
    const settle = () => owner.request('pay.settle_final', { person, reference })
    assert.equal((await settle()).ok, false)
    await owner.run('access.remove_person', { person, last_day: e.today, work_goes_to: replacement })
    assert.equal((await employee.request('visits.list_routes')).ok, false)
    assert.equal((await mobile.request('visits.list_routes')).ok, false)
    assert.ok(!(await assistants()).some((a) => a.id === assistant && !a.revoked))
    const tickets = await owner.run('visits.list_tickets')
    assert.equal(tickets.find((t) => t.id === ticket).who, replacement)
    const { routes } = await owner.run('visits.list_routes')
    assert.equal(routes.find((r) => r.id === route).person_id, replacement)
    const final = async () => (await owner.run('pay.list_final')).find((f) => f.id === person)
    assert.equal((await final()).state, 'needs_count')
    assert.equal((await settle()).ok, true)
    assert.equal((await final()).reference, reference)
    assert.equal((await settle()).ok, false)
  },
}
