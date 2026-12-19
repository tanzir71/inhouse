import { answerDeadline } from '../../app/rules/shop.js'
import { Context } from '../actions.js'
import { type Row, bad, decode, encode, missing, now } from '../core.js'
import { privateFile } from '../files.js'
import { column, count, defaults, nonempty, titleCase, unique, values } from '../records.js'
import { Rules } from '../rules.js'
import { queueNotice } from '../sessions.js'
import { history, hub, liveRates, many, moveParcel, parcel, parcelView } from './parcels.js'
import { heldCash } from './runs.js'

export async function depot(c: Context): Promise<any> {
  let row
  let scope
  let params
  let rows
  let out
  let runs
  let state
  let bag
  let missingValue
  let other
  let p
  let k
  let scans
  let m
  const db = c.db
  const i = c.input
  if (c.name === 'parcels.trace') {
    return await history(c, await parcel(c, i.parcel))
  }
  if (c.name === 'parcels.pause_rider') {
    row = (await db.row('rider', i.rider, 'person_id')) ?? missing()
    c.guard(row)
    await c.update('rider', i.rider, { paused_at: i.paused ? now() : null }, 'person_id')
    return { id: i.rider, paused: i.paused }
  }
  if (c.name === 'parcels.list_riders') {
    ;[scope, params] = c.scope('d.hub_id', null, 'd.person_id')
    if (i?.hub != null) {
      scope += ' AND d.hub_id=?'
      params.push(i.hub)
    }
    rows = await db.all(
      `SELECT d.person_id AS id,p.name,p.phone,d.hub_id AS hub,d.vehicle,d.cash_limit,d.paused_at,h.name AS hub_name
            FROM rider d JOIN person p ON p.id=d.person_id JOIN place h ON h.id=d.hub_id WHERE p.state='active' AND (${scope}) ORDER BY p.name`,
      params,
    )
    out = []
    for (let r of values(rows)) {
      runs = await db.all("SELECT code FROM run WHERE rider_id=? AND state IN ('sent','out','back')", [r.id])
      state = r.paused_at ? 'paused' : nonempty(runs) ? 'working' : 'off'
      if (i?.state != null && i.state !== state) {
        continue
      }
      out.push(
        defaults(r, {
          work: nonempty(runs) ? values(column(runs, 'code')).join(', ') : 'Free',
          state: titleCase(state),
          paused: !!r.paused_at,
          cash_held: await heldCash(db, r.id),
        }),
      )
    }
    return out
  }
  if (c.name === 'parcels.list_hubs') {
    return await hubList(c)
  }
  const h = await hub(c, i.hub)
  const id = h.id
  if (c.name === 'parcels.close_bag') {
    bag =
      (await db.one("SELECT * FROM bag WHERE code=? AND to_hub=? AND state IN ('open','sent','receiving')", [
        i.bag,
        id,
      ])) ?? missing()
    c.guard(bag, 0, id)
    c.version(bag)
    missingValue = await db.all(
      'SELECT p.* FROM bag_parcel b JOIN parcel p ON p.id=b.parcel_id WHERE b.bag_id=? AND b.scanned_in_at IS NULL',
      [bag.id],
    )
    if (
      nonempty(missingValue) &&
      (!nonempty(i?.why) ||
        nonempty(values(column(missingValue, 'code')).filter((item) => !values(i?.missing ?? []).includes(item))))
    ) {
      bad('List each missing parcel and say what happened.')
    }
    for (let p of values(missingValue)) {
      await moveParcel(c, p, 'missing', 'bag', bag.id, [], i.why)
    }
    await c.update('bag', bag.id, {
      state: nonempty(missingValue) ? 'closed_short' : 'closed',
      received_at: now(),
      received_by: c.who.id,
    })
    return { missing: column(missingValue, 'code'), closed: true }
  }
  if (c.name === 'parcels.send_bag') {
    other = (await db.row('place', i.destination)) ?? missing()
    if (other.id === id || other.closed_at || other.company_id !== c.who.company) {
      bad('Choose another open hub.')
    }
    bag = await c.add('bag', {
      code: 'B-' + (await db.serial('bag', 101)),
      from_hub: id,
      to_hub: other.id,
      seal: i.seal,
      sent_at: now(),
      state: 'sent',
    })
    for (let number of values(many(i.parcels))) {
      p = await parcel(c, number)
      if (p.hub_id !== id || p.status !== 'at_hub' || p.run_id) {
        bad('Choose parcels at this hub that have no run.')
      }
      await db.add('bag_parcel', { bag_id: bag.id, parcel_id: p.id })
      await moveParcel(c, p, 'between_hubs', 'bag', bag.id, { hub_id: other.id }, 'Sent in ' + bag.code)
    }
    return { id: bag.code }
  }
  p = await parcel(c, i.parcel)
  c.version(p, parcelView(c, p))
  if (i?.pickup != null) {
    k =
      (await db.one("SELECT * FROM pickup WHERE id=? AND hub_id=? AND merchant_id=? AND state='planned'", [
        i.pickup,
        id,
        p.merchant_id,
      ])) ?? missing()
    if (p.status !== 'new' || p.pickup_id !== k.id) {
      bad('This order is not waiting at this pickup.')
    }
    scans = values(unique([...decode(k.scanned), p.code]))
    await c.update('pickup', k.id, { scanned: encode(scans) })
    return { parcel: p.code, scanned: count(scans) }
  }
  if (p.hub_id !== id) {
    missing()
  }
  if (i?.photo != null) {
    await privateFile(db, c.who, i.photo, 'scan')
  }
  const g = i?.weight_g ?? p?.weighs_g ?? p.said_g
  const internal = p.merchant_id === (await db.setting('distribution_merchant'))
  const price = internal
    ? 0
    : Rules.price_of_a_parcel(defaults({ weight_g: g }, p), (await liveRates(db, p.rate_version)).card).total
  const limitValue = (await db.setting('first_rules', []))?.weight_gap_percent ?? null
  if (limitValue && Math.abs(p.said_g - g) * 100 > p.said_g * limitValue) {
    await c.add('problem', {
      parcel_id: p.id,
      why: 'asked',
      found: 'Weight gap above ' + limitValue + '%. Check both weights.',
      opened_at: now(),
      answer_by: answerDeadline(now(),await db.value('SELECT time_zone FROM company LIMIT 1')),
    })
  }
  if (p.status === 'new') {
    p = { ...p, ...await moveParcel(c, p, 'picked_up', 'hub', id, { picked_up_at: now() }) }
  }
  if (p.status === 'between_hubs' && p.held_by_kind === 'bag') {
    await db.sql('UPDATE bag_parcel SET scanned_in_at=? WHERE bag_id=? AND parcel_id=?', [
      now(),
      p.held_by_id,
      p.id,
    ])
  }
  const next = await moveParcel(
    c,
    p,
    'at_hub',
    'hub',
    id,
    { hub_id: id, shelf: i?.shelf ?? null, weighs_g: g, charge: price },
    i?.damage ?? 'Scanned in',
  )
  if (!internal && price !== p.charge) {
    m = (await db.row('merchant', p.merchant_id)) ?? missing()
    if (m.phone) {
      await queueNotice(
        db,
        m.phone,
        'The weight of ' + p.code + ' is now ' + g + ' g. The courier charge has changed.',
        'weight',
      )
    }
  }
  return { id: next.code, price, weight_g: g }
}

export async function hubList(c: Context): Promise<Row> {
  let scope
  let args
  let events
  let rows
  let items
  const db = c.db
  ;[scope, args] = c.scope('h.id')
  const hubs = await db.all(
    `SELECT h.id,h.name,h.kind,m.name AS manager,
        (SELECT count(*) FROM parcel WHERE hub_id=h.id AND status='at_hub') AS here,
        (SELECT count(*) FROM parcel WHERE hub_id=h.id AND status='at_hub' AND made_at<?) AS late,
        (SELECT count(*) FROM rider WHERE hub_id=h.id AND paused_at IS NULL) AS riders,
        (SELECT coalesce(sum(amount),0) FROM cash_bag WHERE hub_id=h.id AND state='in_safe') AS held
        FROM place h LEFT JOIN person m ON h.manager_id=m.id WHERE (${scope}) AND h.kind IN ('hub','partner','depot') AND h.closed_at IS NULL ORDER BY h.name`,
    [now(-86400), ...args],
  )
  const bags: Row[] = []
  events = []
  for (let h of values(hubs)) {
    h.kind = h.kind === 'partner' ? 'Counter' : 'Hub'
    rows = await db.all(
      'SELECT b.*,h.name AS origin FROM bag b JOIN place h ON b.from_hub=h.id WHERE b.to_hub=? ORDER BY b.sent_at DESC LIMIT 50',
      [h.id],
    )
    for (let bag of values(rows)) {
      items = await db.all(
        'SELECT b.scanned_in_at AS time,p.code AS parcel,m.name AS "from",p.area,p.said_g/1000.0 AS said,p.weighs_g/1000.0 AS weight,p.shelf FROM bag_parcel b JOIN parcel p ON p.id=b.parcel_id JOIN merchant m ON p.merchant_id=m.id WHERE b.bag_id=? ORDER BY b.scanned_in_at DESC',
        [bag.id],
      )
      bags.push({
        id: bag.code,
        hub: h.id,
        from: bag.origin,
        state: String(bag.state).startsWith('closed') ? 'sealed' : 'open',
        expected: column(items, 'parcel'),
        scans: values(values(items).filter((r: any) => r.time)),
      })
    }
    events.push(
      ...(await db.all(
        'SELECT p.code AS parcel,p.hub_id AS hub,u.at,u.kind AS status,u.note AS event FROM custody u JOIN parcel p ON u.parcel_id=p.id WHERE p.hub_id=? ORDER BY u.at DESC LIMIT 20',
        [h.id],
      )),
    )
  }
  return { hubs, bags, events }
}
