import { phone } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, decode, encode, fail, fields, missing, now } from '../core.js'
import { type Database, company } from '../database.js'
import { dateString, localDate, timestamp } from '../dates.js'
import { column, count, defaults, entries, nonempty, sequential, unique, values } from '../records.js'
import { Rules } from '../rules.js'
import { hub, many, moveParcel, parcel, parcelScope, parcelView, shop } from './parcels.js'

export async function pickupItems(db: Database, pickup: Row): Promise<any> {
  return await db.all(
    'SELECT id,code,status,merchant_id,hub_id,held_by_kind,held_by_id FROM parcel WHERE pickup_id=? AND merchant_id=? AND closed_at IS NULL ORDER BY code',
    [pickup.id, pickup.merchant_id],
  )
}

export async function bookPickup(
  c: Context,
  merchant: Row,
  hubValue: string,
  i: Row,
  batch: string | null = null,
): Promise<any> {
  let from
  let to
  let rows
  let next
  const db = c.db
  const today = localDate('now', (await company(db)).zone).toFormat('yyyy-MM-dd')
  const day = i?.day ?? today
  if (day < today || dateString('w', timestamp(day)) === '0') {
    bad('Pick an open day from Monday to Saturday.')
  }
  const slot = i?.slot ?? null
  ;[from, to] =
    slot === 'am'
      ? ['09:00', '12:00']
      : slot === 'noon'
        ? ['12:00', '15:00']
        : slot === 'pm'
          ? ['15:00', '18:30']
          : [i.from_time, i.to_time]
  if (to <= from) {
    bad('Choose an end time after the start.')
  }
  if (
    i?.rider != null &&
    !(await db.value('SELECT 1 FROM rider WHERE person_id=? AND hub_id=? AND paused_at IS NULL', [
      i.rider,
      hubValue,
    ]))
  ) {
    missing()
  }
  const old =
    slot && !batch
      ? await db.one(
          "SELECT * FROM pickup WHERE merchant_id=? AND day=? AND slot=? AND state='planned' AND import_id IS NULL",
          [merchant.id, day, slot],
        )
      : null
  if (old && nonempty(decode(old.scanned))) {
    bad('The rider has already started scanning.')
  }
  const cancel = !!nonempty(i?.cancel)
  if (!old && cancel) {
    missing()
  }
  const attributes: Row = {
    merchant_id: merchant.id,
    hub_id: hubValue,
    day,
    slot,
    from_time: from,
    to_time: to,
    rider_id: i?.rider ?? old?.rider_id ?? null,
    expected: i?.parcels ?? 0,
    address: i?.address ?? old?.address ?? merchant.name,
    state: cancel ? 'cancelled' : 'planned',
    import_id: batch,
  }
  const r = old ? await c.update('pickup', old.id, attributes) : await c.add('pickup', attributes)
  if (!batch) {
    rows = await db.all(
      "SELECT id,pickup_id FROM parcel WHERE merchant_id=? AND hub_id=? AND status='new' AND closed_at IS NULL AND (pickup_id IS NULL OR pickup_id=?) ORDER BY pickup_id IS NULL,made_at,code",
      [merchant.id, hubValue, r.id],
    )
    for (let [j, p] of values(rows).entries()) {
      next = !cancel && j < (i?.parcels ?? count(rows)) ? r.id : null
      if (next !== p.pickup_id) {
        await c.update('parcel', p.id, { pickup_id: next })
      }
    }
  }
  return r
}

export async function pickups(c: Context): Promise<any> {
  let scope
  let args
  let filters
  let rows
  let items
  let merchant
  let place
  const i = c.input
  const db = c.db
  ;[scope, args] = c.scope('k.hub_id', 'k.merchant_id', 'k.rider_id')
  if (c.name === 'parcels.list_pickups') {
    filters = [`(${scope})`]
    for (let [key, field] of entries({ state: 'state', day: 'day', hub: 'hub_id' })) {
      if (i?.[key] != null) {
        filters.push(`k.${field}=?`)
        args.push(i[key])
      }
    }
    rows = await db.all(
      'SELECT k.*,m.name,d.name AS rider FROM pickup k JOIN merchant m ON m.id=k.merchant_id LEFT JOIN person d ON d.id=k.rider_id WHERE ' +
        values(filters).join(' AND ') +
        ' ORDER BY day,from_time',
      args,
    )
    return await sequential(values(rows), async (r: any) => {
      items = await pickupItems(db, r)
      return defaults(
        fields(r, ['id', 'name', 'rider', 'day', 'from_time', 'to_time', 'address', 'slot', 'state', 'version']),
        {
          items: column(items, 'code'),
          scans: decode(r.scanned),
          merchant: r.merchant_id,
          hub: r.hub_id,
          parcels: r.expected ? r.expected : count(items),
          left_behind: decode(r.left_behind),
          count: r.shop_count,
          note: r.state,
        },
      )
    })
  }
  if (c.name !== 'parcels.hand_over') {
    merchant = await shop(c, i?.merchant ?? null)
    place = await hub(c, i?.hub ?? null)
    return await bookPickup(c, merchant, place.id, i)
  }
  const pickup =
    (await db.one(`SELECT k.* FROM pickup k WHERE (${scope}) AND k.id=?`, [...args, i.pickup])) ?? missing()
  c.guard(pickup)
  c.version(pickup)
  if (pickup.state !== 'planned') {
    bad('This hand-over has closed.')
  }
  items = await pickupItems(db, pickup)
  const codes = column(items, 'code')
  const scans = decode(pickup.scanned)
  const left = unique(i?.left_behind ?? [])
  if (
    nonempty(values(left).filter((item) => !values(codes).includes(item))) ||
    nonempty(values(left).filter((item) => values(scans).includes(item))) ||
    nonempty(values(scans).filter((item) => !values(codes).includes(item))) ||
    i.count > count(items)
  ) {
    bad('Choose only the parcels that were left behind.')
  }
  const accounted = new Set([...values(scans), ...values(left)])
  const remaining = values(codes).filter((item) => !accounted.has(item))
  const done = !nonempty(remaining) && count(scans) === i.count && count(items) > 0
  if (done) {
    for (let p of values(items)) {
      if (p.status !== 'new') {
        fail('conflict', 'One of these parcels has already moved.')
      }
      if (values(left).includes(p.code)) {
        await c.update('parcel', p.id, { pickup_id: null })
      } else {
        await moveParcel(c, p, 'picked_up', 'rider', pickup.rider_id, { picked_up_at: now() }, 'Handed over')
      }
    }
  }
  await c.update('pickup', pickup.id, {
    shop_count: i.count,
    taken: count(scans),
    left_behind: encode(values(left)),
    state: done ? 'done' : 'planned',
    closed_by: done ? c.who.id : null,
  })
  return { done, scanned: count(scans), remaining }
}

export async function problems(c: Context): Promise<any> {
  let scope
  let args
  let state
  let items
  let p
  let names
  let issue
  let back
  let fee
  let cost
  let changes
  let r
  const db = c.db
  const i = c.input
  if (c.name === 'parcels.list_problems') {
    ;[scope, args] = parcelScope(c)
    state =
      i.state === 'waiting'
        ? 'b.answered_at IS NULL'
        : i.state === 'answered'
          ? "b.answered_at IS NOT NULL AND b.answer<>'bring_back'"
          : i.state === 'coming_back'
            ? "b.answer='bring_back'"
            : bad('Choose a valid option.')
    if (i?.why != null) {
      state += ' AND b.why=?'
      args.push(i.why)
    }
    items = await db.all(
      'SELECT b.*,p.code,EXISTS(SELECT 1 FROM return_ask ra WHERE ra.problem_id=b.id) AS is_return FROM problem b JOIN parcel p ON b.parcel_id=p.id WHERE (' +
        scope +
        ') AND ' +
        state +
        ' AND p.closed_at IS NULL ORDER BY b.answer_by',
      args,
    )
    return await sequential(values(items), async (issue: any) => {
      p = await parcel(c, issue.code)
      names = c.may('parcels.read_names', p) && (!(c.who.assistant != null) || c.who.assistant.names_and_phones)
      return defaults(fields(issue, ['id', 'why', 'answer', 'cost', 'answered_at']), {
        parcel: issue.code,
        order: {...parcelView(c, p),issue_id:issue.id,is_return:issue.is_return,issue_kind:issue.why},
        reason: names ? issue.found : String(issue.why).replaceAll('_', ' '),
        due: issue.answer_by,
      })
    })
  }
  const answer = i.answer
  const result: any[] = []
  if ((answer === 'fix_phone' && !nonempty(i?.phone)) || (answer === 'fix_address' && !nonempty(i?.address))) {
    bad('Enter the missing detail.')
  }
  if (i?.day != null && (i.day < dateString('Y-m-d') || dateString('w', timestamp(i.day)) === '0')) {
    bad('Pick an open day for delivery.')
  }
  for (let id of values(many(i.parcels))) {
    p = await parcel(c, id)
    issue = await db.one(
      'SELECT * FROM problem WHERE parcel_id=? AND (?::text IS NULL OR id=?) AND answered_at IS NULL ORDER BY opened_at LIMIT 1 FOR UPDATE',
      [p.id,i.issues?.[id]??null,i.issues?.[id]??null],
    )
    back = answer === 'bring_back'
    if (!issue && (i.issues?.[id] || !back || p.return_requested || ['returned','returning','cancelled','delivered'].includes(p.status))) {
      fail('conflict', 'Someone already answered. Open the list again.')
    }
    const request = issue && await db.one('SELECT * FROM return_ask WHERE problem_id=? AND answer IS NULL FOR UPDATE',[issue.id])
    if (request && (!c.who.merchant || !['bring_back','decline_return'].includes(answer)))
      bad('Ask the shop to accept or decline this return.')
    if (!request && answer === 'decline_return') bad('Choose a return request.')
    if (p.status === 'delivered' && !request) bad('Reply to the customer on this delivered order.')
    fee = Rules.what_an_answer_costs({ tries_used: p.tries, answer })
    if (fee?.refused != null) {
      bad('Three delivery attempts have already been used.')
    }
    cost = fee.cost
    changes =
      answer === 'fix_phone'
        ? { phone: phone(i.phone) }
        : answer === 'fix_address'
          ? { address: i.address }
          : answer === 'bring_back'
            ? { return_requested: 1 }
            : { want_day: i?.day ?? null, want_slot: i?.slot ?? null }
    if (request) {
      await c.update('return_ask',request.id,{answer:back?'yes':'no',answered_by:c.who.id,answered_at:now()})
      if (back) await c.update('parcel',p.id,{return_requested:1})
    } else if (p.status === 'failed' || (back && p.status === 'at_hub')) {
      await moveParcel(
        c,
        p,
        back ? 'returning' : 'at_hub',
        'hub',
        p.hub_id,
        changes,
        String(answer).replaceAll('_', ' '),
      )
    } else {
      await c.update('parcel', p.id, changes)
    }
    r = {
      answer,
      answer_day: i?.day ?? null,
      answer_slot: i?.slot ?? null,
      cost,
      answered_at: now(),
      answered_by: c.who.id,
      answered_by_kind: c.who.merchant != null ? 'merchant' : 'staff',
    }
    if (issue) {
      await c.update('problem', issue.id, r)
    } else {
      await c.add(
        'problem',
        defaults(r, {
          parcel_id: p.id,
          why: 'asked',
          found: 'Return to shop',
          opened_at: now(),
          answer_by: now(),
        }),
      )
    }
    result.push({ id, cost })
  }
  return result
}
