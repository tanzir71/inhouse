import { Context } from '../actions.js'
import { bad, encode, missing, now } from '../core.js'
import { type Database } from '../database.js'
import { column, count, defaults, nonempty, values } from '../records.js'
import { Rules } from '../rules.js'
import { many, moveParcel } from './parcels.js'
import { runRow, runScope, runStops, runView } from './runs.js'

export async function amounts(db: Database, id: string): Promise<any> {
  return await db.one(
    "SELECT coalesce(sum(CASE WHEN a.result='delivered' AND a.paid_by='cash' THEN a.amount ELSE 0 END),0) AS cash_due,\n        coalesce(sum(CASE WHEN a.result='delivered' AND a.paid_by IN ('card','mobile') THEN a.amount ELSE 0 END),0) AS mobile,\n        coalesce(sum(CASE WHEN a.result='failed' AND p.paid_first=0 THEN p.cash ELSE 0 END),0) AS came_back\n        FROM stop s INNER JOIN parcel p ON p.id=s.parcel_id LEFT JOIN try a ON a.stop_id=s.id WHERE s.run_id=?",
    [id],
  )
}

export async function cash(c: Context): Promise<any> {
  let scope
  let args
  let filter
  let gaps
  let bags
  let runs
  let list
  let bag
  let run
  let id
  let side
  let calc
  const db = c.db
  const i = c.input
  if (c.name === 'parcels.list_cash') {
    ;[scope, args] = runScope(c)
    filter = ''
    if (i?.hub != null) {
      filter += ' AND r.hub_id=?'
      args.push(i.hub)
    }
    if (i?.day != null) {
      filter += ' AND r.day=?'
      args.push(i.day)
    }
    gaps = await db.all(
      `SELECT g.id,g.amount,g.why,p.name AS person,r.code AS run FROM cash_gap g JOIN run r ON r.id=g.run_id JOIN person p ON p.id=g.person_id WHERE (${scope}) ${filter} AND g.settled_at IS NULL`,
      args,
    )
    bags = await db.all(
      `SELECT b.id,b.hub_id AS hub,b.amount AS counted,b.state,r.code AS run,d.name AS rider,b.at AS time,p.name AS "by",k.should_be AS cash_due,b.amount-k.should_be AS gap
            FROM cash_bag b JOIN run r ON r.id=b.run_id LEFT JOIN person d ON d.id=r.rider_id LEFT JOIN cash_count k ON k.run_id=r.id AND k.side='hub'
            LEFT JOIN person p ON k.by=p.id WHERE (${scope}) ${filter} ORDER BY b.at DESC`,
      args,
    )
    runs = []
    for (let r of values(
      await db.all(
        `SELECT r.*,p.name AS rider_name,h.total AS hub_count FROM run r JOIN person p ON p.id=r.rider_id
            LEFT JOIN cash_count h ON h.run_id=r.id AND h.side='hub' WHERE (${scope}) ${filter} AND r.state IN ('back','out','sent')`,
        args,
      ),
    )) {
      runs.push(defaults(defaults(await runView(c, r), await amounts(db, r.id)), { hub_count: r.hub_count }))
    }
    if (i?.state != null) {
      bags = values(values(bags).filter((b: any) => b.state === i.state))
    }
    return { bags, gaps, runs }
  }
  if (c.name === 'parcels.settle_gap') {
    const gap = (await db.lockedRow('cash_gap',i.gap)) ?? missing()
    const run = (await db.row('run',gap.run_id)) ?? missing()
    await runRow(c,run.code)
    if (gap.settled_at || !i.how.trim()) bad('Choose an open difference and give the settlement reference.')
    return c.update('cash_gap',gap.id,{settled_at:now(),settled_how:i.how.trim()})
  }
  if (c.name === 'parcels.bank_cash') {
    list = many(i.bags)
    for (let id of values(list)) {
      bag = (await db.lockedRow('cash_bag', id)) ?? missing()
      c.guard(bag)
      if (bag.state === 'in_bank') {
        bad('This bag was already banked.')
      }
      await c.update('cash_bag', id, { state: 'in_bank', slip: i.slip })
    }
    return { banked: count(list) }
  }
  run = await runRow(c, i.run)
  id = run.id
  if (run.state !== 'back') {
    bad('Finish the run before counting cash.')
  }
  const totals = await amounts(db, id)
  const due = totals.cash_due
  const countsValue = column(await db.all('SELECT * FROM cash_count WHERE run_id=?', [id]), null, 'side')
  const rider = countsValue?.rider ?? null
  const hubValue = countsValue?.hub ?? null
  if (c.name === 'parcels.count_cash') {
    side = c.who.link != null || c.who.id === run.rider_id ? 'rider' : 'hub'
    if (countsValue?.[side] != null) {
      bad('This count was already saved.')
    }
    if (side === 'hub' && (!rider || rider.by === c.who.id)) {
      bad('The rider must count first. Someone else counts at the hub.')
    }
    if (
      nonempty(values(Object.keys(i.notes)).filter((item) => !values([50, 100, 200, 500, 1000]).includes(Number(item)))) ||
      (i?.coins ?? 0) < 0
    ) {
      bad('Use the note values on the cash page.')
    }
    calc = Rules.cash_count(defaults(i, totals))
    await c.add('cash_count', {
      run_id: id,
      side,
      notes: encode(i.notes),
      coins: i?.coins ?? 0,
      total: calc.counted,
      should_be: due,
      by: c.who.id,
      at: now(),
    })
    if (side === 'hub') {
      calc = defaults(calc, {
        balanced: rider.total === due && calc.counted === due,
        rider_gap: rider.total - due,
        hub_gap: calc.counted - rider.total,
      })
    }
    return calc
  }
  if (!hubValue || !rider) {
    bad('Both counts must be saved before closing the run.')
  }
  if ((rider.total !== due || hubValue.total !== due) && String(i?.why_short ?? '').trim() === '') {
    bad('Give a reason for the difference.')
  }
  bag = await c.add('cash_bag', {
    run_id: id,
    code: 'C-' + (await db.serial('cash_bag', 100)),
    hub_id: run.hub_id,
    amount: hubValue.total,
    state: 'in_safe',
    at: now(),
  })
  for (let [person, gap] of [
    [rider.by, rider.total - due],
    [hubValue.by, hubValue.total - rider.total],
  ]) {
    if (gap) {
      await c.add('cash_gap', { run_id: id, amount: gap, person_id: person, why: i.why_short })
    }
  }
  for (let p of values(await runStops(c, run))) {
    if (p.status === 'failed') {
      await moveParcel(c, p, 'at_hub', 'hub', run.hub_id, [], 'Returned by rider')
    }
  }
  await db.sql("UPDATE link SET revoked_at=? WHERE about_id=? AND kind='rider'", [now(), id])
  await c.update('run', id, { state: 'closed', closed_at: now() })
  return { id: bag.id, counted: bag.amount, gap: bag.amount - due }
}
