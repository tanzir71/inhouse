import { customerNotice } from '../../app/rules/shop.js'
import { isAssistant, phone, validate } from '../access.js'
import { Context } from '../actions.js'
import {
  type Row,
  bad,
  catalog,
  contract,
  decode,
  denied,
  digest,
  encode,
  fail,
  fields,
  missing,
  now,
  uid,
} from '../core.js'
import { type Database } from '../database.js'
import { dateString } from '../dates.js'
import { parcelNews, privateFile, sheetRows } from '../files.js'
import { column, count, defaults, entries, nonempty, numeric, roundMoney, unique, values } from '../records.js'
import { Rules } from '../rules.js'
import { makeLink } from '../sessions.js'
import { inventoryChange } from './plan.js'
import { retailLines } from './retail.js'
import { postMoney } from './accounts.js'
import { cash } from './cash.js'
import { depot } from './depot.js'
import { merchants, messages, queueCustomer } from './merchants.js'
import { bookPickup, pickups, problems } from './pickups.js'
import { dispatchRuns } from './runs.js'
import { tracking, trackingView } from './tracking.js'

export async function parcels(c: Context): Promise<any> {
  switch (String(c.name).slice(8)) {
    case 'list_orders':
      return await orderList(c)
    case 'track':
      return await trackOrder(c)
    case 'read_names':
      return await readNames(c)
    case 'read_file':
      return await readOrders(c)
    case 'add_order':
      return await addOrders(c)
    case 'undo_import':
      return await reverseOrders(c)
    case 'change_order':
    case 'change_cash':
    case 'return_parcel':
    case 'mark_paid':
      return await editOrder(c)
    case 'find_many':
      return await findOrders(c)
    case 'price_order':
      return await priceOrder(c)
    case 'print_labels':
      return await labels(c)
    case 'list_pickups':
    case 'add_pickup':
    case 'ask_pickup':
    case 'hand_over':
      return await pickups(c)
    case 'list_problems':
    case 'answer_problem':
      return await problems(c)
    case 'list_runs':
    case 'plan_run':
    case 'undo_plan':
    case 'assign_rider':
    case 'send_runs':
    case 'record_try':
      return await dispatchRuns(c)
    case 'list_cash':
    case 'count_cash':
    case 'settle_gap':
    case 'close_cash':
    case 'bank_cash':
      return await cash(c)
    case 'list_riders':
    case 'pause_rider':
    case 'scan':
    case 'list_hubs':
    case 'close_bag':
    case 'send_bag':
    case 'trace':
      return await depot(c)
    case 'list_merchants':
    case 'add_merchant':
    case 'shop_page':
    case 'set_courier_page':
    case 'set_shop_page':
    case 'set_merchant_can':
    case 'invite_merchant':
    case 'answer_shop_request':
    case 'set_shop_person':
    case 'remove_shop_person':
    case 'make_shop_key':
    case 'stop_shop_key':
    case 'set_shop_news':
    case 'set_shop_sheet':
      return await merchants(c)
    case 'list_messages':
    case 'set_message':
    case 'answer_customer':
    case 'message_customers':
      return await messages(c)
    case 'make_links':
    case 'open_tracking_link':
    case 'public_page':
    case 'track_number':
    case 'send_track_code':
    case 'open_with_code':
    case 'say_how':
    case 'ask_shop':
    case 'ask_to_return':
    case 'pick_time':
      return await tracking(c)
    default:
      return denied()
  }
}

export function many(attributes: any, max: number = 500): any {
  if (!nonempty(attributes) || count(attributes) > max || !Array.isArray(attributes)) {
    bad(`Choose one to ${max} records.`)
  }
  for (let id of values(attributes)) {
    if (!(typeof id === 'string') || String(id ?? '').trim() === '' || String(id ?? '').length > 180) {
      bad('Use a valid number for every row.')
    }
  }
  return values(unique(attributes))
}

export async function shop(c: Context, asked: string | null = null): Promise<any> {
  const id = c.shopId(asked)
  return (await c.db.one('SELECT * FROM merchant WHERE id=? AND off_at IS NULL', [id])) ?? missing()
}

export async function hub(c: Context, asked: string | null = null): Promise<any> {
  const id = asked ?? (await c.db.setting('default_place'))
  const row = (await c.db.one('SELECT * FROM place WHERE id=? AND closed_at IS NULL', [id])) ?? missing()
  if (!nonempty(c.who.merchant) && !(c.who.link != null)) {
    c.guard(null, 0, id)
  }
  return row
}

export async function liveRates(db: Database, version: number | null = null): Promise<Row> {
  const rate = version
    ? await db.row('rate_version', String(version ?? ''), 'version')
    : await db.one(
        "SELECT * FROM rate_version WHERE state='live' AND (from_on IS NULL OR from_on<=?) ORDER BY from_on DESC, version DESC LIMIT 1",
        [dateString('Y-m-d')],
      )
  return { card: decode(rate?.card ?? null, contract('rules')), version: rate?.version ?? null }
}

export const PARCEL_FROM =
  " FROM parcel p JOIN merchant m ON m.id=p.merchant_id LEFT JOIN place h ON p.hub_id=h.id\n    LEFT JOIN stop s ON s.rowid=(SELECT max(s1.rowid) FROM stop s1 INNER JOIN run r1 ON s1.run_id=r1.id WHERE s1.parcel_id=p.id AND r1.state<>'closed')\n    LEFT JOIN run r ON r.id=s.run_id LEFT JOIN person d ON d.id=r.rider_id\n    LEFT JOIN try a ON a.rowid=(SELECT max(a1.rowid) FROM try a1 WHERE a1.parcel_id=p.id) "

export const PARCEL_SELECT =
  'SELECT p.*,m.name AS merchant_name,m.plan,h.name AS hub_name,r.id AS run_id,r.code AS run_code,r.rider_id,d.name AS rider_name,\n    s.id AS stop_id,s.n AS stop,s.eta,s.done_at AS tried_at,EXISTS(SELECT 1 FROM return_ask ra WHERE ra.parcel_id=p.id AND ra.answer=\'yes\' AND ra.received_at IS NULL) AS return_due,(SELECT b.answer FROM problem b WHERE b.parcel_id=p.id AND b.answered_at IS NOT NULL ORDER BY b.answered_at DESC LIMIT 1) AS answer,a.result,a.paid_by,a.reason,a.photo_id,a.signature,a.at AS attempted_at '

export function parcelScope(c: Context): any {
  const link = c.who.link ?? null
  if (link) {
    switch (link.kind) {
      case 'rider':
        return ['r.id=? AND r.rider_id=?', [link.about_id, c.who.id]]
      case 'customer':
        return ['p.id=?', [link.about_id]]
      default:
        return missing()
    }
  }
  return c.scope('p.hub_id', 'p.merchant_id', 'r.rider_id')
}

export async function parcel(c: Context, id: string, internal: boolean = false): Promise<any> {
  let scope
  let args
  ;[scope, args] = parcelScope(c)
  const field = internal ? 'p.id' : 'p.code'
  const row =
    (await c.db.one(PARCEL_SELECT + PARCEL_FROM + ` WHERE (${scope}) AND ${field}=? AND p.closed_at IS NULL`, [
      ...args,
      id,
    ])) ?? missing()
  c.guard(row)
  return row
}

export function parcelView(c: Context, row: Row, rider: boolean = false): any {
  const names =
    rider || (c.may('parcels.read_names', row) && (!(c.who.assistant != null) || c.who.assistant.names_and_phones))
  let out: any = fields(row, [
    'their_number',
    'area',
    'merchant_name',
    'plan',
    'status',
    'shelf',
    'cash',
    'tries',
    'version',
    'zone',
    'stop',
    'result',
    'paid_by',
    'rider_name',
    'changed_by',
    'changed_at',
    'attempted_at',
    'return_requested',
    'return_due',
    'instructions',
    'answer',
  ])
  out = defaults(out, {
    id: row.code,
    merchant: row.merchant_id,
    hub: row.hub_id,
    hubs: [row?.hub_name ?? ''],
    price: row.charge,
    weight_g: row?.weighs_g ?? row.said_g,
    paid: nonempty(row.paid_first),
    run: row?.run_code ?? null,
    rider: row?.rider_id ?? null,
    tried_run: !!nonempty(row?.tried_at) ? row.run_code : null,
    day: row.want_day,
    slot: row.want_slot,
    time: row?.eta ?? row.want_slot,
    created_at: row.made_at,
    info: row?.reason ?? null,
    held_by:
      row.held_by_kind === 'merchant'
        ? (row?.merchant_name ?? 'Shop')
        : row.held_by_kind === 'rider'
          ? (row?.rider_name ?? 'Rider')
          : row.held_by_kind === 'customer'
            ? 'Customer'
            : (row?.hub_name ?? 'Hub'),
  })
  if (names) {
    out = defaults(
      out,
      defaults(
        fields(row, ['phone', 'recipient', 'address', 'landmark', 'note', 'pieces', 'contents', 'lat', 'lng']),
        { items: decode(row.items) },
      ),
    )
  } else {
    out = defaults(out, { phone: 'Hidden', recipient: 'Hidden', address: 'Hidden' })
  }
  if (c.who.merchant != null) {
    delete out.rider
    delete out.changed_by
    delete out.hubs
    delete out.shelf
  }
  return out
}

export async function orderList(c: Context): Promise<Row> {
  let scope
  let args
  let p
  ;[scope, args] = parcelScope(c)
  const i = c.input
  const where: any[] = [`(${scope})`, 'p.closed_at IS NULL']
  for (let [key, predicate] of entries({
    hub: 'p.hub_id=?',
    status: 'p.status=?',
    merchant: 'p.merchant_id=?',
    from: 'p.made_at>=?',
    to: 'substr(p.made_at,1,10)<=?',
  })) {
    if (i?.[key] != null) {
      where.push(predicate)
      args.push(i[key])
    }
  }
  if (!!nonempty(i?.over_a_day)) {
    where.push('p.made_at<=?')
    args.push(now(-86400))
  }
  const sql =
    PARCEL_SELECT + PARCEL_FROM + ' WHERE ' + values(where).join(' AND ') + ' ORDER BY p.made_at DESC,p.code DESC'
  const rows: any[] = []
  const text = String(i?.text ?? '').trim()
  for (let row of values(await c.db.all(sql, args))) {
    p = parcelView(c, row)
    if (
      text !== '' &&
      String(
        values(
          fields(p, ['id', 'their_number', 'recipient', 'phone', 'area', 'merchant_name', 'address', 'run']),
        ).join(' '),
      )
        .toLowerCase()
        .indexOf(String(text).toLowerCase()) < 0
    ) {
      continue
    }
    rows.push(p)
  }
  return {
    rows,
    total: count(rows),
    cash: values(column(rows, 'cash')).reduce((sum: number, item) => sum + Number(item), 0),
    areas: await c.db.setting('areas'),
  }
}

export async function findOrders(c: Context): Promise<any> {
  let scope
  let args
  let key
  let matches
  let keys: Record<string, string>
  let records
  const numbers = c.input.numbers
  many(numbers)
  ;[scope, args] = parcelScope(c)
  const out: any[] = []
  for (let value of values(numbers)) {
    key = String(String(value ?? '').trim()).toUpperCase()
    matches = []
    keys = { 'lower(p.their_number)=lower(?)': key, 'p.code=?': key }
    if (c.may('parcels.read_names') && (!(c.who.assistant != null) || c.who.assistant.names_and_phones)) {
      keys['p.phone=?'] = phone(value)
    }
    for (let [sql, arg] of entries(keys)) {
      records = await c.db.all(
        PARCEL_SELECT +
          PARCEL_FROM +
          ` WHERE (${scope}) AND p.closed_at IS NULL AND ${sql} ORDER BY p.made_at DESC LIMIT 100`,
        [...args, arg],
      )
      if (records.length) {
        matches = values(records).map((p: any) => parcelView(c, p))
        break
      }
    }
    out.push({ number: value, matches })
  }
  return out
}

export async function readNames(c: Context): Promise<Row> {
  const row = await parcel(c, c.input.parcel)
  return fields(parcelView(c, row), ['recipient', 'phone', 'address', 'landmark'])
}

export async function history(c: Context, p: Row): Promise<any> {
  const rows = await c.db.all(
    'SELECT at,kind AS status,to_kind AS holder,note AS event,weight_g FROM custody WHERE parcel_id=? ORDER BY at,rowid',
    [p.id],
  )
  return rows
}

export async function trackOrder(c: Context): Promise<Row> {
  const p = await parcel(c, c.input.parcel)
  if (c.who.link != null) {
    return await trackingView(c, p, c.who.link.proof ? 'code' : 'link')
  }
  const receipt = await c.db.one('SELECT answer,answered_at,received_at FROM return_ask WHERE parcel_id=?',[p.id])
  const issue = await c.db.one('SELECT answer,cost,answered_at FROM problem WHERE parcel_id=? AND answered_at IS NOT NULL ORDER BY answered_at DESC LIMIT 1',[p.id])
  return { parcel: {...parcelView(c,p),receipt,issue}, history: await history(c, p) }
}

export async function moveParcel(
  c: Context,
  p: Row,
  status: string,
  kind: string,
  to: string | null,
  changes: any = [],
  note: string = '',
): Promise<any> {
  let o
  let shopValue
  if (p.status !== status && !values(contract('rules')?.parcel_states?.[p.status] ?? []).includes(status)) {
    bad('That step does not follow this parcel status.')
  }
  const saved = await c.update('parcel', p.id, defaults({ status, held_by_kind: kind, held_by_id: to }, changes))
  await c.add('custody', {
    parcel_id: p.id,
    at: now(),
    kind: status,
    from_kind: p.held_by_kind,
    from_id: p.held_by_id,
    to_kind: kind,
    to_id: to,
    note,
    weight_g: changes?.weighs_g ?? null,
    by: c.who.id ?? 'link',
  })
  if (p.status !== status) {
    if (
      values(['on_run', 'failed', 'delivered','cancelled','returned']).includes(status) &&
      (o = await c.db.one('SELECT * FROM shop_order WHERE parcel_id=?', [p.id]))
    ) {
      await c.update('shop_order', o.id, {
        state: status === 'on_run' ? 'on_the_way' : status === 'failed' ? 'confirmed' : status,
      })
      if (['delivered','cancelled','returned'].includes(status) && !['delivered','cancelled','returned'].includes(o.state)) {
        shopValue = (await c.db.row('shop', o.shop_id)) ?? missing()
        await c.update('shop', shopValue.id, { owes: shopValue.owes - o.total })
        if(status==='delivered') await postMoney(c, o.total, shopValue.name, 'Collections', 'Delivery ' + p.code, o.id)
        else {
          for(const line of await retailLines(c.db,o.id)){
            if(line.qty)await inventoryChange(c,shopValue.place_id,line.item,0,line.qty,'returned',o.id)
          }
          await postMoney(c,o.total,shopValue.name,'Shop sales','Reverse '+o.code+' · '+status,o.id)
        }
      }
    }
    await parcelEvent(c, saved, status)
  }
  return saved
}

async function parcelEvent(c: Context, saved: Row, event: string) {
  await parcelNews(c, saved, event)
  if (saved.hidden) return
  const step = event === 'on_run' ? 'on_the_way' : event
  const rule = await c.db.row('message_rule', step, 'step')
  if (!rule?.is_on) return
  const page = await c.db.row('merchant_page', saved.merchant_id, 'merchant_id')
  let text = customerNotice(step,rule,page,decode(page?.messages,{}))
  if (!text) return
  const base = await c.db.setting('public_url')
  if (base) text += ' ' + String(base).replace(/\/+$/, '') + '/#/t/' + (await makeLink(c.db,'customer',saved.id,null,604800))
  await queueCustomer(c,saved,text,step,rule)
}

export async function priceOrder(c: Context): Promise<any> {
  const planValue = c.who.merchant != null ? (await shop(c)).plan : 'standard'
  let zone: any = (await c.db.setting('areas'))?.[c.input.area] ?? bad('Choose a delivery area.')
  if (c.input.service === 'same_day' && zone === 'next_day_city') {
    zone = 'same_day_city'
  }
  return Rules.price_of_a_parcel(defaults({ zone, plan: planValue }, c.input), (await liveRates(c.db)).card)
}

export function shapeOrder(p: Row): any {
  let v
  const result: Row = Object.create(null)
  for (let field of ['their_number', 'recipient', 'phone', 'address', 'area', 'contents', 'note', 'landmark']) {
    v = p?.[field] ?? (field === 'recipient' ? (p?.name ?? '') : '')
    if (!(typeof v === 'string') || String(v ?? '').length > 1500) {
      bad('Enter plain text for ' + String(field).replaceAll('_', ' ') + '.')
    }
    result[field] = String(v ?? '').trim()
  }
  result.their_number = String(result.their_number).toUpperCase()
  result.phone = phone(result.phone)
  const paid = (p?.paid ?? false) === true
  return defaults(result, {
    weight_g: p?.weight_g ?? 0,
    cash: paid ? 0 : (p?.cash ?? 0),
    pieces: Number.isSafeInteger(p?.pieces ?? null) ? Math.max(1, p.pieces) : 1,
    paid,
  })
}

export function orderError(row: Row, areas: Row): string | null {
  return (
    Rules.order_problem(row, areas) ??
    (row.recipient === '' ? 'recipient' : String(row.address ?? '').length <= 3 ? 'address' : null)
  )
}

export function mapOrder(cells: Row, columns: any, areas: Row): any {
  let key
  const p: Row = Object.create(null)
  for (let [n, value] of values(cells).entries()) {
    key = columns?.[n] ?? ''
    if (
      values([
        'their_number',
        'recipient',
        'phone',
        'address',
        'area',
        'contents',
        'landmark',
        'note',
        'kg',
        'cash',
        'pieces',
        'paid',
      ]).includes(key)
    ) {
      p[key] = String(String(value ?? '') ?? '').trim()
    }
  }
  p.paid = values(['yes', '1', 'true', 'y']).includes(String(p?.paid ?? '').toLowerCase())
  p.weight_g = numeric(p?.kg ?? '1') ? Math.trunc(Number(roundMoney(Number(p?.kg ?? 1) * 1000)) || 0) : 0
  p.pieces = Math.trunc(Number(p?.pieces ?? 1) || 0)
  try {
    p.cash = Rules.cents(p?.cash ?? 0)
  } catch {
    p.cash = -1
  }
  for (let name of values(Object.keys(areas))) {
    if (
      String(p?.area ?? '')
        .toLowerCase()
        .localeCompare(String(name).toLowerCase()) === 0
    ) {
      p.area = name
    }
  }
  return shapeOrder(p)
}

export async function readOrders(c: Context): Promise<any> {
  let p
  let key
  let duplicate
  let issue
  const file = await privateFile(c.db, c.who, c.input.file, 'orders')
  const columns = c.input.columns ?? []
  const m = await shop(c, columns?.merchant ?? null)
  const rows = await sheetRows(file)
  rows.shift()
  const seen: Row = Object.create(null)
  const out: any[] = []
  const areas = await c.db.setting('areas')
  const card = (await liveRates(c.db)).card
  for (let cells of values(rows)) {
    p = mapOrder(cells, columns, areas)
    key = p.their_number
    duplicate =
      seen?.[key] != null ||
      nonempty(await c.db.value('SELECT 1 FROM parcel WHERE merchant_id=? AND their_number=?', [m.id, key]))
    issue = orderError(p, areas)
    if (!issue && p.cash >= 2000000) {
      issue = 'cash'
    }
    if (!duplicate && !issue) {
      p.price = Rules.price_of_a_parcel(defaults(p, { zone: areas[p.area], plan: m.plan }), card).total
      seen[key] = true
    }
    out.push(defaults(p, { merchant: m.id, duplicate, issue }))
  }
  return out
}

export async function addOrders(c: Context): Promise<any> {
  let rows
  let fix
  let already
  let valid
  let p
  let key
  let problem
  let request
  let codeValue
  let row
  const input = c.input
  const db = c.db
  const from = input.orders
  if (!Array.isArray(from) || !from.length || from.length > 500) {
    bad('Send one to 500 rows at a time.')
  }
  const m = await shop(c, c.who.merchant ?? from?.[0]?.merchant ?? null)
  const hubValue = await hub(c, c.who.merchant != null ? null : (from?.[0]?.hub ?? null))
  const areas = await db.setting('areas')
  if ((input?.service ?? '') === 'same_day') {
    for (let [name, zone] of entries(areas)) {
      if (zone === 'next_day_city') {
        areas[name] = 'same_day_city'
      }
    }
  }
  const rate = await liveRates(db)
  const seen: Row = Object.create(null)
  rows = Object.create(null)
  fix = []
  already = []
  valid = []
  for (let item of values(from)) {
    if (!(item != null && typeof item === 'object')) {
      bad('Each order needs named fields.')
    }
    if (item?.merchant != null && item.merchant !== m.id) {
      missing()
    }
    p = shapeOrder(item)
    key = p.their_number
    if (
      seen?.[key] != null ||
      (await db.value('SELECT 1 FROM parcel WHERE merchant_id=? AND their_number=?', [m.id, key]))
    ) {
      already.push(key)
      continue
    }
    if ((problem = orderError(p, areas))) {
      fix.push({ their_number: key, field: problem })
      continue
    }
    seen[key] = true
    valid.push(p)
    rows[key] = p
  }
  const out = Rules.place_many_orders({ orders: valid, areas, plan: m.plan }, rate.card)
  out.fix = fix
  out.already_here = already
  out.added = []
  if (!nonempty(valid)) {
    return out
  }
  let fileId: any = input?.file_id ?? null
  if (fileId) {
    await privateFile(db, c.who, fileId, 'orders')
  } else {
    fileId = uid()
    await db.add('file', {
      id: fileId,
      name: 'Typed orders',
      path: '',
      kind: 'virtual',
      bytes: 0,
      sha256: digest(encode(valid)),
      added_by: c.who.id,
      added_at: now(),
      merchant_id: m.id,
    })
  }
  const kind = isAssistant(c.who, c.via)
    ? 'assistant'
    : c.who.key != null
      ? 'key'
      : input?.file_id != null
        ? 'file'
        : c.who.merchant != null
          ? 'page'
          : 'staff'
  const batch = await c.add('import', {
    kind,
    file_id: fileId,
    columns: '{}',
    merchant_id: m.id,
    hub_id: hubValue.id,
    added: count(valid),
    skipped: count(fix) + count(already),
    by: c.who.id,
    at: now(),
  })
  out.import = batch.id
  let pickup = null
  if (!!nonempty(input?.pickup)) {
    if (!c.may('parcels.ask_pickup', null)) {
      denied()
    }
    request = validate(catalog()['parcels.ask_pickup'].input, input.pickup)
    pickup = await bookPickup(c, m, hubValue.id, defaults(request, { parcels: count(valid) }), batch.id)
  }
  for (let accepted of values(out.orders)) {
    p = rows[accepted.their_number]
    codeValue = 'TC-' + String(String((await db.serial('parcel', 10000)) ?? '')).padStart(5, '0')
    if (String(codeValue ?? '').length > 8) {
      bad('Choose a new parcel number prefix.')
    }
    row = await c.add(
      'parcel',
      defaults(
        fields(p, [
          'their_number',
          'recipient',
          'phone',
          'address',
          'area',
          'contents',
          'landmark',
          'pieces',
          'note',
          'cash',
        ]),
        {
          code: codeValue,
          merchant_id: m.id,
          said_g: p.weight_g,
          zone: areas[p.area],
          service: input?.service ?? 'next_day',
          charge: accepted.price,
          rate_version: rate.version,
          came_by: kind,
          paid_first: Math.trunc(Number(p.paid) || 0),
          hub_id: hubValue.id,
          held_by_id: m.id,
          made_at: now(),
          import_id: batch.id,
          pickup_id: pickup?.id ?? null,
        },
      ),
    )
    await c.add('custody', {
      parcel_id: row.id,
      at: now(),
      kind: 'new',
      to_kind: 'merchant',
      to_id: m.id,
      by: c.who.id,
    })
    await parcelEvent(c, row, 'made')
    ;(out.added ??= []).push({ id: codeValue, their_number: p.their_number })
  }
  c.says = 'Added ' + count(valid) + ' orders from ' + m.name
  return out
}

export async function reverseOrders(c: Context): Promise<Row> {
  let scope
  let args
  ;[scope, args] = c.scope('hub_id', 'merchant_id')
  const batch =
    (await c.db.one(`SELECT * FROM import WHERE (${scope}) AND id=?`, [...args, c.input.import])) ?? missing()
  c.guard(batch)
  if (batch.undone_at || batch.at <= now(-3600)) {
    fail('too_late', 'The first hour has passed, or this sheet was already undone.')
  }
  const rows = await c.db.all('SELECT * FROM parcel WHERE import_id=? AND merchant_id=?', [
    batch.id,
    batch.merchant_id,
  ])
  for (let row of values(rows)) {
    if (row.status !== 'new') {
      fail('too_late', 'One or more orders have moved.')
    }
    await c.update('parcel', row.id, { status: 'cancelled', their_number: null, closed_at: now() })
  }
  for (let r of values(
    await c.db.all('SELECT id FROM pickup WHERE import_id=? AND merchant_id=?', [batch.id, batch.merchant_id]),
  )) {
    await c.update('pickup', r.id, { state: 'cancelled' })
  }
  await c.update('import', batch.id, { undone_at: now() })
  return { removed: count(rows) }
}

export async function editOrder(c: Context): Promise<any> {
  let attributes
  let next
  let status
  const i = c.input
  const p = await parcel(c, i.parcel)
  const merchant = c.who.merchant != null
  c.version(p, parcelView(c, p))
  const allowed: any[] = [
    'recipient',
    'phone',
    'address',
    'landmark',
    'area',
    'contents',
    'note',
    'pieces',
    'weight_g',
    'status',
  ]
  if (c.name === 'parcels.return_parcel') {
    if (!i.why.trim()) bad('Add the handover details.')
    if (i.received) {
      if (merchant || !c.who.id) denied()
      if (p.status === 'delivered') {
        const request = await c.db.one("SELECT id FROM return_ask WHERE parcel_id=? AND answer='yes' AND received_at IS NULL FOR UPDATE",[p.id])
        if (!request) bad('This order has no outstanding approved return.')
        await c.update('return_ask',request.id,{received_at:now(),received_by:c.who.id,receipt_note:i.why})
        await c.add('custody',{parcel_id:p.id,at:now(),kind:'returned',from_kind:'customer',to_kind:'merchant',to_id:p.merchant_id,note:i.why,by:c.who.id})
        await parcelNews(c,p,'returned')
      } else {
        if (p.status !== 'returning') bad('Start the return before recording receipt.')
        await moveParcel(c,p,'returned','merchant',p.merchant_id,{done_at:now()},i.why)
      }
    } else await moveParcel(c, p, 'returning', p.held_by_kind, p.held_by_id, { return_requested: 1 }, i.why)
  } else if (c.name === 'parcels.mark_paid') {
    if (
      merchant ||
      p.paid_first || !p.cash || !i.reference.trim() ||
      p.cash !== i.amount ||
      values(['cancelled', 'delivered', 'returned','returning']).includes(p.status)
    ) {
      bad('Check the unpaid amount before marking this as paid.')
    }
    c.guard(p,i.amount)
    await c.update('parcel', p.id, { paid_first: 1, paid_reference: i.reference })
  } else {
    if (values(['cancelled', 'delivered', 'returned', 'returning']).includes(p.status)) {
      bad('This order cannot be changed now.')
    }
    if (c.name === 'parcels.change_cash') {
      c.guard(p, i.amount)
      if (p.paid_first) {
        bad('This parcel was already paid for.')
      }
      if (merchant && p.status !== 'new' && !c.approver) {
        c.waiting = 'The courier must approve this change.'
      }
      if (merchant && c.approver?.merchant != null) {
        denied('A courier must check this amount.')
      }
      attributes = { cash: i.amount }
    } else {
      attributes = fields(i.changes, allowed)
      if (!nonempty(attributes)) {
        bad('Choose a field to change.')
      }
      if (
        merchant &&
        p.status === 'on_run' &&
        nonempty(values(Object.keys(attributes)).filter((item) => !values(['phone', 'note']).includes(item)))
      ) {
        bad('Only the phone and note can change once a rider has it.')
      }
      for (let [key, value] of entries(attributes)) {
        if (
          !values(['pieces', 'weight_g']).includes(key) &&
          (!(typeof value === 'string') || String(value ?? '').length > 1500)
        ) {
          bad('Check the value for ' + key + '.')
        }
      }
      if (attributes?.phone != null) {
        attributes.phone = phone(validate({ type: 'string', format: 'phone' }, attributes.phone, 'phone'))
        if (attributes.phone !== p.phone) {
          await c.db.lock('tracking-code:' + p.id)
          await c.db.sql("UPDATE link SET revoked_at=? WHERE kind='customer' AND about_id=? AND revoked_at IS NULL", [now(), p.id])
          await c.db.sql('UPDATE track_code SET used_at=? WHERE parcel_id=? AND used_at IS NULL', [now(), p.id])
        }
      }
      for (let key of ['pieces', 'weight_g']) {
        if (attributes?.[key] != null && (!Number.isSafeInteger(attributes[key]) || attributes[key] < 1)) {
          bad('Enter a positive quantity.', key)
        }
      }
      if (attributes?.weight_g != null) {
        attributes.said_g = attributes.weight_g
        delete attributes.weight_g
      }
      if (attributes?.area != null) {
        attributes.zone = (await c.db.setting('areas'))?.[attributes.area] ?? bad('Choose a delivery area.')
      }
    }
    next = defaults(attributes, p)
    attributes.charge = Rules.price_of_a_parcel(
      defaults({ weight_g: next?.weighs_g ?? next.said_g }, next),
      (await liveRates(c.db, p.rate_version)).card,
    ).total
    if (attributes?.status != null) {
      status = attributes.status
      delete attributes.status
      if (
        !values(['cancelled', 'picked_up', 'at_hub', 'between_hubs']).includes(status) ||
        (merchant && (status !== 'cancelled' || p.status !== 'new'))
      ) {
        bad('Use the delivery, pickup or return page for this change.')
      }
      await moveParcel(
        c,
        p,
        status,
        status === 'cancelled' ? 'merchant' : 'hub',
        status === 'cancelled' ? p.merchant_id : p.hub_id,
        attributes,
      )
    } else {
      await c.update('parcel', p.id, attributes)
    }
  }
  c.says = 'Changed ' + p.code
  return parcelView(c, await parcel(c, p.code))
}

export async function labels(c: Context): Promise<Row> {
  let p
  let copy
  const rows: any[] = []
  for (let number of values(many(c.input.parcels))) {
    p = await parcel(c, number)
    copy =
      Math.trunc(Number(await c.db.value('SELECT count(*) FROM label_print WHERE parcel_id=?', [p.id])) || 0) + 1
    await c.add('label_print', { parcel_id: p.id, label: c.input.label, copy, by: c.who.id, at: now() })
    rows.push(parcelView(c, p))
  }
  return { parcels: rows, label: c.input.label }
}
