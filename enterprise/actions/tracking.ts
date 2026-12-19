import { answerDeadline } from '../../app/rules/shop.js'
import { returnWindow } from '../../app/rules/shop.js'
import { publicShop, shopSwitches } from './merchants.js'
import { phone } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, decode, denied, encode, equal, fail, fields, missing, now, uid } from '../core.js'
import { type Database, company } from '../database.js'
import { dateString, localDate, timestamp, unix } from '../dates.js'
import { count, defaults, nonempty, values } from '../records.js'
import { Rules } from '../rules.js'
import { code, limit, makeLink, queueNotice } from '../sessions.js'
import { moveParcel, many, parcel, PARCEL_FROM, PARCEL_SELECT } from './parcels.js'

export const TRACK_STATUS: Row = {
  new: 'To pick up',
  picked_up: 'Picked up',
  at_hub: 'At last hub',
  between_hubs: 'On the road',
  on_run: 'Out for delivery',
  delivered: 'Delivered',
  failed: 'Couldn’t deliver',
  returning: 'Returning',
  returned: 'Returned',
  cancelled: 'Cancelled',
  missing: 'Missing',
}

export const TRACK_SLOTS: Row = { am: '9 am to noon', noon: 'Noon to 3 pm', pm: '3 to 6 pm', evening: '6 to 9 pm' }

export async function trackingView(c: Context, p: Row, mode: string): Promise<any> {
  let match
  if (p.hidden || p.made_at <= now(-90 * 86400) || p.closed_at) {
    missing()
  }
  const db = c.db
  const zone = (await company(db)).zone
  const time = localDate(p?.done_at ?? p?.eta ?? 'now').setZone(zone)
  const today = localDate('now', zone).toFormat('yyyy-MM-dd')
  const date = p.done_at ? time.toFormat('yyyy-MM-dd') : (p?.want_day ?? time.toFormat('yyyy-MM-dd'))
  let result: Row = { place: TRACK_STATUS[p.status], area: p.area, day: date === today ? 'today' : date }
  if (mode === 'number') {
    return result
  }
  const page = await db.row('merchant_page', p.merchant_id, 'merchant_id')
  const show = shopSwitches(page ?? {})
  result.first_name = String(String(p.recipient ?? '').trim()).split(new RegExp('\\s+', 'u'))[0]
  let street: any = ''
  for (let part of values(String(p.address).split(','))) {
    if (
      (match = new RegExp(
        '\\b(?:road|street|rd|avenue|lane|st|ave|drive|way|boulevard|blvd|highway|hwy|close|crescent)\\b',
        'iu',
      ).exec(part))
    ) {
      street = String(part).slice(0, match.index + match[0].length)
      street = String(String(street).replace(new RegExp('^\\s*\\d+\\w*\\s+', 'g'), '') ?? '').trim()
      if (
        new RegExp(
          '(?:\\b(?:house|door|apt|flat|room|apartment|unit|suite|floor|gate|block)\\b|#|\\d{6})',
          'iu',
        ).test(street)
      ) {
        street = ''
      }
      break
    }
  }
  result.street = street ? street : p.area
  result.hour = p.done_at
    ? time.toFormat('h:mm a').toLowerCase()
    : (TRACK_SLOTS?.[p?.want_slot ?? ''] ?? (p.eta ? time.toFormat('h:mm a').toLowerCase() : 'Time pending'))
  result.stops_left = 0
  if (show.amount) {
    result.to_pay = p.paid_first ? 0 : p.cash
  }
  if (p.status === 'on_run' && !!nonempty(p?.run_id)) {
    result.stops_left = Math.trunc(
      Number(
        await db.value('SELECT count(*) FROM stop WHERE run_id=? AND n<? AND done_at IS NULL', [p.run_id, p.stop]),
      ) || 0,
    )
    result.rider_first_name = String(String(p?.rider_name ?? '').trim()).split(' ')[0]
    result.rider_phone = (await db.value("SELECT phone FROM person WHERE id=? AND state='active'", [p.rider_id]))
      ? await db.value("SELECT phone FROM person WHERE id=? AND state='active'", [p.rider_id])
      : null
    if (p.eta && timestamp(p.eta) < unix() - 1800) {
      result.hour = 'Running late · expected by ' + localDate('+1 hour', zone).toFormat('h:mm a').toLowerCase()
    }
  }
  if (mode === 'code' && p.status === 'delivered') {
    result.photo = p?.photo_id ?? null
    result.signature = p?.signature ?? null
  }
  result = fields(result, Rules.tracking_shows({ opened_by: mode }).shows)
  if (show.contents) {
    result.contents = p.contents
  }
  if (page) result.brand = publicShop(page)
  if (show.amount && !['cancelled','returned','returning'].includes(p.status)) {
    result.paid_before=!!p.paid_first
    if (p.status==='delivered' && p.paid_first) result.to_pay=p.cash
    if (p.status!=='delivered' && result.to_pay>0) result.mobile_money=(await db.setting('courier_page',{})).mobile_money
  }
  if (p.status === 'delivered' && show.returns) {
    const request = await db.one('SELECT answer,received_at FROM return_ask WHERE parcel_id=?',[p.id])
    result.returns = returnWindow(p.done_at,page?.return_days,now(),request)
  }
  return result
}

export async function publicLimit(c: Context, kind: string, units: number = 1): Promise<string> {
  const db = c.db
  const hash = db.hash('visitor', c.options.address ?? 'local')
  await db.lock('public:' + hash)
  const row = await db.one(
    'SELECT COALESCE(sum(asked),0) AS n,COALESCE(sum(not_found),0) AS missed,max(at) AS latest FROM public_look WHERE who_hash=? AND kind=? AND at>?',
    [hash, kind, now(-3600)],
  )
  const max = defaults(await db.setting('tracking_limits', []), {
    number: 60,
    misses: 20,
    send_code: 5,
    try_code: 25,
    phone: 3,
  })
  if (!row) missing()
  const n = Math.trunc(Number(row.n) || 0)
  const stop =
    kind === 'number'
      ? row.missed >= max.misses ||
        (n + units > max.number &&
          timestamp(row?.latest ?? '1970-01-01') + Math.min(3600, 5 * Math.max(1, n + units - max.number)) >
            unix())
      : n + units > max[kind]
  if (stop) {
    fail('over_limit', 'Please wait before looking again.')
  }
  return hash
}

export async function registerLook(
  db: Database,
  hash: string,
  kind: string,
  units: number = 1,
  notFound: number = 0,
): Promise<void> {
  await db.add('public_look', { who_hash: hash, kind, at: now(), asked: units, not_found: notFound })
}

export async function publicParcel(
  db: Database,
  number: string | null,
  phoneValue: string | null = null,
): Promise<any | null> {
  if (!number && !phoneValue) {
    return null
  }
  const field = number ? 'p.code' : 'p.phone'
  return await db.one(
    PARCEL_SELECT +
      PARCEL_FROM +
      ` WHERE ${field}=? AND m.off_at IS NULL AND p.hidden=0 AND p.made_at>? AND p.closed_at IS NULL ORDER BY p.made_at DESC LIMIT 1`,
    [number ? number : phone(phoneValue ?? ''), now(-90 * 86400)],
  )
}

async function shopReference(db:Database, shop:string, reference:string) {
  if(!shop.trim() || typeof reference!=='string' || !reference.trim())return null
  const matches=await db.all(PARCEL_SELECT+PARCEL_FROM+`
    WHERE m.off_at IS NULL AND p.hidden=0 AND p.closed_at IS NULL AND p.made_at>?
      AND lower(p.their_number)=lower(?) AND (lower(m.name)=lower(?)
        OR EXISTS(SELECT 1 FROM merchant_page b WHERE b.merchant_id=m.id AND
          (lower(b.address)=lower(?) OR lower(b.name)=lower(?))))
    LIMIT 2`,[now(-90*86400),reference.trim(),shop.trim(),shop.trim(),shop.trim()])
  return matches.length===1?matches[0]:null
}

export async function trackNumbers(c: Context): Promise<any> {
  let number
  let row
  const numbers = c.input.numbers
  many(numbers, 50)
  const hash = await publicLimit(c, 'number', count(numbers))
  const results: any[] = []
  let misses = 0
  for (let typed of values(numbers)) {
    number = Rules.typed_number({ typed })?.number ?? null
    row = c.input.shop ? await shopReference(c.db,c.input.shop,typed) : await publicParcel(c.db, number)
    results.push(nonempty(row) ? await trackingView(c, row, 'number') : null)
    if (!nonempty(row)) {
      ++misses
    }
  }
  await registerLook(c.db, hash, 'number', count(numbers), misses)
  return results
}

export async function trackCode(c: Context, request: boolean): Promise<Row> {
  let max
  let id
  let codeValue
  let attempts
  const db = c.db
  const i = c.input
  const kind = request ? 'send_code' : 'try_code'
  const hash = await publicLimit(c, kind)
  await registerLook(db, hash, kind)
  const p = i.shop ? await shopReference(db,i.shop,i.reference) : await publicParcel(db, i?.parcel ?? null, i?.phone ?? null)
  if (p) {
    await db.lock('tracking-code:' + p.id)
    const current = await db.one(
      'SELECT id FROM parcel WHERE id=? AND phone=? AND version=? AND closed_at IS NULL AND hidden=0 FOR SHARE',
      [p.id, p.phone, p.version],
    )
    if (!current) return request
      ? { say: 'If the number is on a parcel, a code is on its way.' }
      : { opened: false, say: 'This code did not work. Check the six numbers or request another code.' }
  }
  const previous = p
    ? await db.one('SELECT * FROM track_code WHERE parcel_id=? ORDER BY rowid DESC LIMIT 1', [p.id])
    : null
  const blocked = previous && previous.blocked_until > now()
  if (request) {
    max = (await db.setting('tracking_limits', []))?.phone ?? 3
    if (p && !blocked && (await limit(db, 'tracking-phone', p.phone, max, 3600))) {
      id = uid()
      codeValue = code()
      await db.sql('UPDATE track_code SET used_at=? WHERE parcel_id=? AND used_at IS NULL', [now(), p.id])
      await db.add('track_code', {
        id,
        parcel_id: p.id,
        phone_hash: db.hash('phone', p.phone),
        code_hash: db.hash('code-' + id, codeValue),
        made_at: now(),
        ends_at: now(300),
      })
      await queueNotice(db, p.phone, 'Your parcel code is ' + codeValue + '. It lasts five minutes.', 'code', null, null, null, null, { tracking: id })
    }
    return { say: 'If the number is on a parcel, a code is on its way.' }
  }
  const failValue: Row = {
    opened: false,
    say: 'This code did not work. Check the six numbers or request another code.',
  }
  if (
    !previous ||
    blocked ||
    previous.used_at ||
    previous.ends_at <= now() ||
    previous.tries >= 5 ||
    !equal(previous.phone_hash, db.hash('phone', p.phone))
  ) {
    return failValue
  }
  if (!equal(previous.code_hash, db.hash('code-' + previous.id, i.code))) {
    attempts = previous.tries + 1
    await db.update('track_code', previous.id, {
      tries: attempts,
      blocked_until: attempts >= 5 ? now(3600) : null,
    })
    return failValue
  }
  await db.update('track_code', previous.id, { used_at: now() })
  return { opened: true, parcel: p.code, link: await makeLink(db, 'customer', p.id, null, 900, true) }
}

export async function tracking(c: Context): Promise<any> {
  let links
  let p
  let link
  let today
  let attributes
  let problem
  let data
  let returnValue
  const db = c.db
  const i = c.input
  if (c.name === 'parcels.make_links') {
    links = []
    for (let number of values(many(i.parcels))) {
      p = await parcel(c, number)
      if (p.hidden || p.made_at <= now(-90 * 86400)) {
        missing()
      }
      links.push({ parcel: number, link: await makeLink(db, 'customer', p.id, null, 604800) })
    }
    return links
  }
  if (!!nonempty(c.options.dry_run)) {
    denied('Open the customer page to continue.')
  }
  if (c.name === 'parcels.public_page') {
    const shop=i.shop?await db.one('SELECT * FROM merchant_page WHERE address=? AND merchant_id IN (SELECT id FROM merchant WHERE off_at IS NULL)',[i.shop]):null
    const page=await db.setting('courier_page',null)
    return {courier:page?fields(page,['name','colour','phone','logo']):null,shop:shop?publicShop(shop):null}
  }
  if (c.name === 'parcels.track_number') {
    return await trackNumbers(c)
  }
  if (values(['parcels.send_track_code', 'parcels.open_with_code']).includes(c.name)) {
    return await trackCode(c, c.name === 'parcels.send_track_code')
  }
  link = c.who.link ?? missing()
  if (link.kind !== 'customer') {
    missing()
  }
  p = await parcel(c, link.about_id, true)
  if (p.hidden || p.made_at <= now(-90 * 86400)) {
    missing()
  }
  const id = p.id
  if (c.name === 'parcels.open_tracking_link') {
    return defaults(
      { number: p.code, shop: p.merchant_name },
      await trackingView(c, p, link.proof ? 'code' : 'link'),
    )
  }
  if (c.name === 'parcels.pick_time') {
    today = localDate('now', (await company(db)).zone).toFormat('yyyy-MM-dd')
    if (
      values(['delivered', 'returning', 'returned', 'cancelled']).includes(p.status) ||
      i.day < today ||
      i.day > Rules.arrival(today, 5) ||
      dateString('w', timestamp(i.day)) === '0'
    ) {
      bad('Choose an available delivery time.')
    }
    if ((i?.instructions ?? '') === 'guard' && p.cash && !p.paid_first) {
      bad('The courier needs to confirm payment first.')
    }
    attributes = {
      want_day: i.day,
      want_slot: i.slot,
      instructions: i?.instructions ?? 'call',
      who_takes: encode(i?.who ?? []),
      note: i?.note ?? null,
    }
    problem = await db.one(
      "SELECT * FROM problem WHERE parcel_id=? AND answered_at IS NULL AND NOT EXISTS (SELECT 1 FROM return_ask r WHERE r.problem_id=problem.id) ORDER BY opened_at DESC LIMIT 1 FOR UPDATE",
      [id],
    )
    if (problem) {
      if (p.tries >= 3) {
        bad('Please contact the courier about this parcel.')
      }
      await c.update('problem', problem.id, {
        answer: 'customer_picks',
        cost: p.tries === 2 ? 10000 : 0,
        answer_day: i.day,
        answer_slot: i.slot,
        answered_by_kind: 'customer',
        answered_at: now(),
      })
    }
    if (p.status === 'failed') await moveParcel(c,p,'at_hub','hub',p.hub_id,attributes,'Customer chose a new time')
    else await c.update('parcel', id, attributes)
    return fields(i, ['day', 'slot'])
  }
  const page = await db.row('merchant_page',p.merchant_id,'merchant_id')
  const visible = shopSwitches(page ?? {})
  if (c.name === 'parcels.say_how') {
    if (!visible.rating) bad('This shop has turned off delivery ratings.')
    if (p.status !== 'delivered') {
      bad('You can rate the delivery after it arrives.')
    }
    data = { how: i.how, text: i?.text ?? null, at: now() }
    if (await db.row('how_it_went', id, 'parcel_id')) {
      await c.update('how_it_went', id, data, 'parcel_id')
    } else {
      await c.add('how_it_went', defaults({ parcel_id: id }, data), 'parcel_id')
    }
  } else {
    returnValue = c.name === 'parcels.ask_to_return'
    if (returnValue) {
      const existing = await db.one('SELECT answer FROM return_ask WHERE parcel_id=?',[id])
      if (!visible.returns || p.status !== 'delivered' ||
          returnWindow(p.done_at,page?.return_days,now(),existing)?.state !== 'available') {
        bad('Ask the shop about this return.')
      }
    }
    const issue = await c.add('problem', {
      parcel_id: id,
      why: 'asked',
      found: returnValue ? 'Return requested · ' + i.why : i.text,
      opened_at: now(),
      answer_by: answerDeadline(now(),await db.value('SELECT time_zone FROM company LIMIT 1')),
    })
    if (returnValue) await c.add('return_ask', { parcel_id:id, why:i.why, at:now(), problem_id:issue.id })
  }
  return { saved: true }
}
