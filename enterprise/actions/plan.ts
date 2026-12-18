import { validate } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, decode, denied, encode, fields, missing, now, uid } from '../core.js'
import { type Database } from '../database.js'
import { payDate } from '../dates.js'
import { column, count, defaults, entries, nonempty, roundMoney, sequential, values } from '../records.js'
import { Rules } from '../rules.js'
import { counts, inventory } from './counts.js'
import { hub, many } from './parcels.js'
import { orderView, purchaseOrders } from './purchase.js'
import { retail } from './retail.js'
import { fieldPlace } from './visits.js'

export async function plan(c: Context): Promise<any> {
  switch (c.name) {
    case 'plan.list_suppliers':
    case 'plan.change_supplier':
    case 'plan.save_item':
    case 'plan.set_sales':
    case 'plan.set_stock':
      return await planCatalog(c)
    case 'plan.demand':
    case 'plan.set_demand':
    case 'plan.add_event':
    case 'plan.rules':
    case 'plan.change_rule':
      return await planSettings(c)
    case 'plan.explain':
    case 'plan.runs_out':
    case 'plan.draft_orders':
      return await replenish(c)
    case 'plan.list_orders':
    case 'plan.send_orders':
    case 'plan.change_line':
    case 'plan.receive':
    case 'plan.take_in':
      return await purchaseOrders(c)
    case 'plan.stock':
    case 'plan.move_stock':
      return await inventory(c)
    case 'plan.list_counts':
    case 'plan.start_count':
    case 'plan.open_count':
    case 'plan.save_count':
    case 'plan.settle_count':
    case 'plan.write_off':
      return await counts(c)
    case 'plan.import_shop_orders':
    case 'plan.list_shop_orders':
    case 'plan.suggest_shops':
    case 'plan.send_suggestions':
    case 'plan.open_shop_order':
    case 'plan.answer_order':
    case 'plan.accept_orders':
      return await retail(c)
    default:
      return denied()
  }
}

export async function product(db: Database, id: string): Promise<any> {
  return (await db.one('SELECT * FROM item WHERE (id=? OR code=?) AND off_at IS NULL', [id, id])) ?? missing()
}

export async function inventoryChange(
  c: Context,
  place: string,
  item: string,
  cases: number,
  loose: number,
  kind: string,
  source: string | null,
): Promise<Row> {
  const db = c.db
  const unit = (await product(db, item)).per_case
  const r = await db.one('SELECT * FROM stock WHERE item_id=? AND place_id=?', [item, place])
  const next = ((r?.cases ?? 0) + cases) * unit + (r?.loose ?? 0) + loose
  if (!Number.isSafeInteger(next) || next < 0 || next > 9007199254740991) {
    bad('The stock here cannot cover this change.')
  }
  const newValue = Math.trunc(next / unit)
  const pieces = next % unit
  await db.sql(
    'INSERT INTO stock(item_id,place_id,cases,loose) VALUES(?,?,?,?) ON CONFLICT(item_id,place_id) DO UPDATE SET cases=excluded.cases,loose=excluded.loose',
    [item, place, newValue, pieces],
  )
  const out = cases * unit + loose < 0
  await c.add('stock_move', {
    item_id: item,
    from_place: nonempty(out) ? place : null,
    to_place: nonempty(out) ? null : place,
    cases: Math.abs(cases),
    loose: Math.abs(loose),
    kind,
    by: c.who.id,
    at: now(),
    about_id: source,
  })
  return { item, place, cases: newValue, loose: pieces }
}

export async function planCatalog(c: Context): Promise<Row> {
  let rows
  let v
  let s
  let item
  const db = c.db
  const i = c.input
  if (c.name === 'plan.list_suppliers') {
    rows = await db.all(
      "SELECT s.*,(SELECT count(*) FROM item WHERE supplier_id=s.id) AS items,\n            (SELECT coalesce(sum(total),0) FROM buy_order WHERE supplier_id=s.id AND state IN ('sent','confirmed','part_received')) AS coming,\n            (SELECT count(*) FROM buy_order WHERE supplier_id=s.id AND due_on<? AND state IN ('sent','confirmed','part_received')) AS late\n            FROM supplier s WHERE s.off_at IS NULL AND s.name ILIKE ? ORDER BY s.name",
      [await payDate(db), '%' + (i?.text ?? '') + '%'],
    )
    return values(values(rows).filter((s: any) => !nonempty(i?.late) || s.late > 0))
  }
  if (c.name === 'plan.change_supplier') {
    if (!String(i.name ?? '').trim() || (i?.days ?? 0) < 0) {
      bad('Check the supplier name and lead time.')
    }
    v = fields(i, ['name', 'phone', 'email', 'days', 'smallest_order'])
    if (!(i?.supplier != null)) {
      return await c.add('supplier', v)
    }
    s = (await db.row('supplier', i.supplier)) ?? missing()
    c.version(s)
    return await c.update('supplier', s.id, v)
  }
  if (c.name === 'plan.save_item') {
    if (
      !nonempty(String(i.name ?? '').trim()) ||
      !String(i.code ?? '').trim() ||
      i.price < 1 ||
      i.cost < 1 ||
      i.per_case < 1 ||
      (i?.per_pallet ?? 1) < 1 ||
      (await db.row('item', i.code, 'code'))
    ) {
      bad('Use a new item code and positive prices and sizes.')
    }
    ;(await db.row('supplier', i.supplier)) ?? missing()
    return await c.add(
      'item',
      defaults(
        { supplier_id: i.supplier },
        fields(i, ['name', 'code', 'kind', 'price', 'cost', 'per_case', 'per_pallet']),
      ),
    )
  }
  const place = (await hub(c, i.place)).id
  if (!i.lines || count(i.lines) > 500) {
    bad('Include one to 500 lines.')
  }
  for (let l of values(i.lines)) {
    item = (await product(db, l?.item ?? '')).id
    if (!Number.isSafeInteger(l?.cases ?? null) || l.cases < 0 || l.cases > 1000000000) {
      bad('Check case quantities.')
    }
    if (c.name === 'plan.set_stock') {
      if (await db.value('SELECT 1 FROM stock WHERE item_id=? AND place_id=?', [item, place])) {
        bad('This item already has an opening balance. Start a count to change it.')
      }
      await inventoryChange(c, place, item, l.cases, 0, 'counted', null)
    } else {
      if (!Number.isSafeInteger(l?.days_out ?? null) || l.days_out < 0 || l.days_out > 7) {
        bad('Enter 0 to 7 days out of stock.')
      }
      validate({ type: 'string', format: 'date' }, l?.week ?? null, 'week')
      await db.sql(
        'INSERT INTO sale_week(item_id,place_id,week,cases,days_out) VALUES(?,?,?,?,?) ON CONFLICT(item_id,place_id,week) DO UPDATE SET cases=excluded.cases,days_out=excluded.days_out',
        [item, place, l.week, l.cases, l.days_out],
      )
    }
  }
  return { added: count(i.lines) }
}

export async function salesForecast(db: Database, item: Row, place: string, weeks: number = 4): Promise<any> {
  let n
  let week
  let end
  let lastValue
  let season
  let effect
  let adjustment
  let expected
  let low
  let high
  let yours
  let cases
  const id = item.id
  const historyValue = (
    await db.all(
      'SELECT week,cases,days_out FROM sale_week WHERE item_id=? AND place_id=? ORDER BY week DESC LIMIT 104',
      [id, place],
    )
  ).reverse()
  const recent = historyValue.slice(-4)
  const days =
    7 * count(recent) - values(column(recent, 'days_out')).reduce((sum: number, item) => sum + Number(item), 0)
  const base = days
    ? Math.trunc(
        Number(
          roundMoney(
            (7 * values(column(recent, 'cases')).reduce((sum: number, item) => sum + Number(item), 0)) / days,
          ),
        ) || 0,
      )
    : 0
  const events = values(
    values(
      await db.all(
        'SELECT id,name,from_on AS "from",to_on AS "to",effect_percent,items FROM event WHERE to_on>=?',
        [await payDate(db)],
      ),
    ).filter((r: any) => !nonempty(decode(r.items)) || values(decode(r.items)).includes(id)),
  )
  const previous = column(await db.all('SELECT * FROM demand WHERE item_id=?', [id]), null, 'week')
  const forecast: any[] = []
  let why: any = ''
  for (n = 0; n < Math.min(weeks, 52); n++) {
    week = await payDate(db, n * 7 + 1)
    end = await payDate(db, n * 7 + 7)
    lastValue = historyValue?.[count(historyValue) - 52 + n] ?? null
    season = lastValue ? Math.trunc(Number(roundMoney((lastValue.cases - base) * 0.25)) || 0) : 0
    effect = 0
    for (let ev of values(events)) {
      if (ev.from <= end && ev.to >= week) {
        effect += ev.effect_percent
      }
    }
    adjustment = Math.trunc(Number(roundMoney(((base + season) * effect) / 100)) || 0)
    expected = Math.max(0, base + season + adjustment)
    low = Math.trunc(Number(Math.floor(0.85 * expected)) || 0)
    high = Math.trunc(Number(Math.ceil(1.15 * expected)) || 0)
    yours = previous?.[week]?.yours ?? null
    why = previous?.[week]?.why ?? why
    cases = yours ?? expected
    forecast.push({
      week,
      base,
      season,
      adjustment,
      expected,
      low,
      high,
      yours,
      cases,
    })
  }
  const a_day = Math.trunc(
    Number(
      roundMoney(
        values(column(forecast, 'cases')).reduce((sum: number, item) => sum + Number(item), 0) /
          Math.max(1, 7 * count(forecast)),
      ),
    ) || 0,
  )
  return defaults({ history: historyValue, events, forecast, why, a_day }, { item: id, name: item.name })
}

export async function buyingRules(db: Database): Promise<any> {
  const rows = await db.all(
    'SELECT *,supplier_id AS supplier FROM buy_rule WHERE off_at IS NULL AND (until_on IS NULL OR until_on>=?) ORDER BY n',
    [await payDate(db)],
  )
  for (let row of values(rows)) {
    row.match = decode(row.match)
  }
  return rows
}

export async function planSettings(c: Context): Promise<Row> {
  let match
  let attributes
  let f
  const db = c.db
  const i = c.input
  if (c.name === 'plan.rules') {
    return await buyingRules(db)
  }
  if (c.name === 'plan.change_rule') {
    match = i.match
    for (let [key, v] of entries(match)) {
      if (!(typeof v === 'string') || !values(['id', 'name', 'code', 'kind', 'supplier_id']).includes(key)) {
        bad('Choose an item, code, name, category or supplier.')
      }
    }
    if (i?.supplier != null) {
      ;(await db.row('supplier', i.supplier)) ?? missing()
    }
    attributes = defaults(
      {
        name: values(match).join(' · ') ? values(match).join(' · ') : 'Everything',
        match: encode(match),
        changed_by: c.who.id,
        supplier_id: i?.supplier ?? null,
        spare_days: i?.spare_days ?? null,
      },
      fields(i, ['keep_days', 'round']),
    )
    if (!(i?.rule != null)) {
      return await c.add(
        'buy_rule',
        defaults({ n: 1 + Math.trunc(Number(await db.value('SELECT max(n) FROM buy_rule')) || 0) }, attributes),
      )
    }
    return await c.update('buy_rule', i.rule, attributes)
  }
  if (c.name === 'plan.add_event') {
    if (i.from > i.to || i.effect_percent < -100 || i.effect_percent > 1000) {
      bad('Check the event dates and percentage.')
    }
    for (let id of values(i?.items ?? [])) {
      await product(db, id)
    }
    return await c.add('event', {
      name: i.name,
      from_on: i.from,
      to_on: i.to,
      effect_percent: i.effect_percent,
      items: encode(i?.items ?? []),
    })
  }
  const item = await product(db, i.item)
  const place = await fieldPlace(c)
  const data = await salesForecast(db, item, place, i.weeks && Number.isSafeInteger(i.weeks) ? i.weeks : 4)
  if (c.name === 'plan.demand') {
    return data
  }
  const parts = column(data.forecast, null, 'week')
  if (!String(i.why ?? '').trim()) {
    bad('Explain this change.')
  }
  for (let [week, qty] of entries(i.weeks)) {
    if (!Number.isSafeInteger(qty) || qty < 0 || !(parts?.[week] != null)) {
      bad('Enter whole cases for a week shown here.')
    }
    f = parts[week]
    await db.sql(
      'INSERT INTO demand(item_id,week,suggested,low,high,yours,parts,why,by) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(item_id,week) DO UPDATE SET yours=excluded.yours,why=excluded.why,by=excluded.by',
      [item.id, week, f.expected, f.low, f.high, qty, encode(f), i.why, c.who.id],
    )
  }
  return { updated: count(i.weeks) }
}

export async function howMany(db: Database, item: Row, place: string, rules: Row): Promise<any> {
  let rule
  rule = []
  each0: for (let r of values(rules)) {
    for (let [key, value] of entries(r.match)) {
      if ((item?.[key] ?? null) !== value) {
        continue each0
      }
    }
    rule = r
  }
  const s = (await db.row('supplier', rule?.supplier_id ?? item.supplier_id)) ?? missing()
  const sales = await salesForecast(db, item, place)
  const id = item.id
  const a = sales.a_day
  const have = Math.trunc(
    Number(await db.value('SELECT cases FROM stock WHERE place_id=? AND item_id=?', [place, id])) || 0,
  )
  const coming = Math.trunc(
    Number(
      await db.value(
        "SELECT sum(l.cases) FROM buy_line l JOIN buy_order b ON b.id=l.buy_order_id WHERE l.item_id=? AND b.place_id=? AND b.state IN ('sent','confirmed','part_received')",
        [id, place],
      ),
    ) || 0,
  )
  const delivery = await db.one(
    "SELECT count(*) AS n,avg(CASE WHEN receipt>due_on THEN receipt::date-due_on::date END) AS delay,count(*) FILTER (WHERE receipt>due_on) AS late FROM buy_order WHERE supplier_id=? AND state='received'",
    [s.id],
  )
  let spare: any = Math.trunc(
    Number(
      Math.ceil(
        a *
          (rule?.spare_days ??
            (delivery?.delay ?? 0) * 1.65 * Math.sqrt((delivery?.late ?? 0) / Math.max(1, delivery?.n ?? 0))),
      ),
    ) || 0,
  )
  if (rule?.keep_days != null) {
    spare = Math.max(spare, Math.trunc(Number(Math.ceil(a * Math.max(0, rule.keep_days - s.days - 7))) || 0))
  }
  const input: Row = {
    a_day: a,
    in_stock: have,
    coming,
    days_to_arrive: s.days,
    days_until_next_look: 7,
    spare,
    round_to: (rule?.round ?? 'case') === 'pallet' ? Math.max(1, item?.per_pallet ?? 1) : 1,
  }
  const calc = Rules.how_much_to_buy(input)
  const days = a ? Math.trunc(Number(Math.floor(have / a)) || 0) : null
  const cost = calc.buy * item.cost
  if (!Number.isSafeInteger(cost) || cost > 9007199254740991) {
    bad('The cost is outside the supported range.')
  }
  return defaults(defaults(input, calc), {
    id,
    item: id,
    name: item.name,
    place,
    supplier: s.id,
    supplier_name: s.name,
    minimum: s.smallest_order,
    unit_cost: item.cost,
    cost,
    days,
    rule: rule?.name ?? 'Standard',
    keep_days: rule?.keep_days ?? 0,
    preferred: calc.buy > 0 && days != null && days <= (rule?.keep_days ?? 14),
    history: column(sales.history.slice(-12), 'cases'),
    loss: Math.max(0, s.days + 7 - (days ?? 0)) * a * Math.max(0, item.price * item.per_case - item.cost),
  })
}

export async function replenish(c: Context): Promise<Row> {
  let r
  let remaining
  let id
  let n
  let o
  const db = c.db
  const i = c.input
  const place = i?.place != null ? (await hub(c, i.place)).id : await fieldPlace(c)
  const rules = await buyingRules(db)
  if (i?.item != null) {
    return await howMany(db, await product(db, i.item), place, rules)
  }
  const rows: any[] = []
  const items =
    i?.items != null
      ? await sequential(values(many(i.items)), async (id: any) => await product(db, id))
      : await db.all('SELECT * FROM item WHERE off_at IS NULL ORDER BY name')
  for (let item of values(items)) {
    r = await howMany(db, item, place, rules)
    if (i?.supplier != null && i.supplier !== r.supplier) {
      continue
    }
    if (c.name === 'plan.runs_out') {
      if (r.days == null || r.days <= i.days) {
        rows.push(r)
      }
    } else if (r.buy && (i?.items != null || r.days <= Math.max(i.keep_days, r.keep_days))) {
      rows.push(r)
    }
  }
  rows.sort((a: any, b: any) => Number(b.loss) - Number(a.loss))
  if (c.name === 'plan.runs_out') {
    return rows.slice((i.page - 1) * 100, (i.page - 1) * 100 + 100)
  }
  const budget = (remaining =
    i?.budget ?? values(column(rows, 'cost')).reduce((sum: number, item) => sum + Number(item), 0))
  const pending: Row = Object.create(null)
  const accepted: Row = Object.create(null)
  const left: any[] = []
  const orders: any[] = []
  const batch = uid()
  for (let r of values(rows)) {
    id = r.supplier
    ;(pending[id] ??= []).push(r)
    n = values(column(pending[id], 'cost')).reduce((sum: number, item) => sum + Number(item), 0)
    if (!(accepted?.[id] != null) && n < r.minimum) {
      continue
    }
    if (n > remaining) {
      left.push(defaults(pending[id].pop(), { reason: 'Over budget' }))
      continue
    }
    remaining -= n
    accepted[id] = [...(accepted?.[id] ?? []), ...pending[id]]
    pending[id] = []
  }
  for (let lines of values(pending)) {
    for (let r of values(lines)) {
      left.push(defaults(r, { reason: 'Below the supplier minimum' }))
    }
  }
  if (!accepted) {
    bad('Nothing fits the budget and supplier minimums.')
  }
  for (let [id, lines] of entries(accepted)) {
    o = await c.add('buy_order', {
      code: 'PO-' + (await db.serial('purchase', 1000)),
      batch,
      budget,
      place_id: place,
      supplier_id: id,
      total: values(column(lines, 'cost')).reduce((sum: number, item) => sum + Number(item), 0),
      due_on: await payDate(db, lines[0].days_to_arrive),
      state: 'draft',
      made_by: c.who.id,
      made_at: now(),
    })
    for (let l of values(lines)) {
      await c.add('buy_line', {
        buy_order_id: o.id,
        item_id: l.id,
        cost: l.unit_cost,
        cases: l.buy,
        suggested: l.buy,
        parts: encode(l),
      })
    }
    orders.push(await orderView(db, o))
  }
  return { orders, left, remaining }
}
