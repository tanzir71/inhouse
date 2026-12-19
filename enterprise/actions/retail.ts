import { validate } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, encode, fields, missing, now } from '../core.js'
import { type Database, company } from '../database.js'
import { payDate } from '../dates.js'
import { column, count, defaults, entries, nonempty, roundMoney, unique, values } from '../records.js'
import { makeLink, queueNotice } from '../sessions.js'
import { postMoney } from './accounts.js'
import { inventoryChange, product } from './plan.js'
import { fieldShop } from './visits.js'

export async function retailLines(db: Database, id: string): Promise<any> {
  return await db.all(
    'SELECT l.id,l.item_id AS item,i.name,coalesce(l.took,l.suggested) AS qty,l.price,l.why AS reason,l.usual,l.suggested FROM shop_order_line l JOIN item i ON i.id=l.item_id WHERE l.shop_order_id=? ORDER BY l.id',
    [id],
  )
}

export async function retailView(db: Database, o: Row, s: Row): Promise<any> {
  return defaults(
    defaults(
      fields(o, ['id', 'code', 'day', 'state', 'total', 'channel', 'version']),
      fields(s, ['name', 'area', 'owes']),
    ),
    {
      shop: o.shop_id,
      suggested: o.suggested_total,
      lines: await retailLines(db, o.id),
      parcel: o.parcel_id ? ((await db.row('parcel', o.parcel_id)) ?? missing()).code : null,
    },
  )
}

export async function earlierOrders(c: Context): Promise<Row> {
  let date
  let p
  let qty
  let total
  let o
  const i = c.input
  const db = c.db
  const shopValue =
    (await db.one('SELECT * FROM shop WHERE (code=? OR id=?) AND closed_at IS NULL', [i.shop, i.shop])) ??
    missing()
  c.guard(null, i.limit, shopValue.place_id)
  if (i.limit < 0 || !i.lines || count(i.lines) > 500) {
    bad('Enter a credit limit and up to 500 lines.')
  }
  const orders: Row = Object.create(null)
  for (let row of values(i.lines)) {
    date = validate({ type: 'string', format: 'date' }, row?.day ?? null, 'day')
    p = await product(db, row?.item ?? '')
    qty = row?.qty ?? null
    if (date > (await payDate(db)) || !Number.isSafeInteger(qty) || qty < 0 || qty > 10000 || !p.price) {
      bad('Check the dates, prices and quantities.')
    }
    const lines = (orders[date] ??= Object.create(null))
    if (lines[p.id] != null) {
      bad('Use one line per item per day.')
    }
    lines[p.id] = { item_id: p.id, suggested: qty, took: qty, price: p.price, why: 'Earlier purchase' }
  }
  for (let [day, lines] of entries(orders)) {
    if (await db.value('SELECT 1 FROM shop_order WHERE shop_id=? AND day=?', [shopValue.id, day])) {
      bad('There is already an order on ' + day + '.')
    }
    total = values(values(lines).map((l: any) => l.price * l.took)).reduce(
      (sum: number, item) => sum + Number(item),
      0,
    )
    o = await c.add('shop_order', {
      shop_id: shopValue.id,
      code: 'H-' + (await db.serial('history', 1000)),
      day,
      state: 'delivered',
      channel: 'History',
      total,
      suggested_total: total,
    })
    for (let line of values(lines)) {
      await c.add('shop_order_line', defaults(line, { shop_order_id: o.id }))
    }
  }
  await c.update('shop', shopValue.id, { credit_limit: i.limit })
  return { count: count(orders) }
}

export async function retailSuggestions(c: Context): Promise<any> {
  let scope
  let args
  let historyValue
  let n
  let total
  let refused
  let id
  let credit
  let p
  let usual
  let q
  let available
  let open
  let weight
  let left
  let remainders
  let exact
  let take
  let order
  let o
  const db = c.db
  const i = c.input
  ;[scope, args] = c.scope('s.place_id')
  const shops = await db.all(
    `SELECT s.* FROM shop s WHERE (${scope}) AND closed_at IS NULL AND (?::text IS NULL OR area=?)
        AND NOT EXISTS(SELECT 1 FROM shop_order o WHERE o.day=? AND o.shop_id=s.id)
        AND credit_limit>owes ORDER BY s.id`,
    [...args, i?.area ?? null, i?.area ?? null, i.day],
  )
  const wanted: Row = Object.create(null)
  const byShop: Row = Object.create(null)
  for (let s of values(shops)) {
    historyValue = await db.all(
      "SELECT id,state FROM shop_order WHERE shop_id=? AND day<? AND state IN ('accepted','changed','confirmed','on_the_way','delivered','said_no') ORDER BY day DESC,id DESC LIMIT 8",
      [s.id, i.day],
    )
    if (!historyValue.length) {
      continue
    }
    byShop[s.id] = s
    n = count(historyValue)
    total = Object.create(null)
    refused = Object.create(null)
    for (let o of values(historyValue)) {
      for (let l of values(await retailLines(db, o.id))) {
        id = l.item
        if (!l.qty || o.state === 'said_no') {
          refused[id] = 1 + (refused?.[id] ?? 0)
        } else {
          total[id] = l.qty + (total?.[id] ?? 0)
        }
      }
    }
    credit = s.credit_limit - s.owes
    for (let [id, amount] of entries(total)) {
      p = await db.row('item', id)
      if (!p || p.off_at || !p.price || (refused?.[id] ?? 0) >= 2) {
        continue
      }
      usual = amount / n
      q = Math.trunc(
        Number(Math.min(roundMoney(usual), Math.floor(1.3 * usual), Math.trunc(credit / p.price))) || 0,
      )
      if (!q) {
        continue
      }
      credit -= q * p.price
      const products = (wanted[s.place_id] ??= Object.create(null))
      const requests = (products[id] ??= Object.create(null))
      requests[s.id] = {
        item: id,
        name: p.name,
        usual,
        price: p.price,
        need: q,
        qty: 0,
        reason: `${amount} in the last ${n} orders`,
      }
    }
  }
  const allocated: Row = Object.create(null)
  for (let [place, items] of entries(wanted)) {
    for (let [item, requestsValue] of entries(items)) {
      available = Math.trunc(
        Number(
          await db.value(
            'SELECT s.cases*i.per_case+s.loose FROM stock s JOIN item i ON i.id=s.item_id WHERE place_id=? AND item_id=?',
            [place, item],
          ),
        ) || 0,
      )
      open = Object.keys(requestsValue)
      while (open.length && available > 0) {
        weight = values(values(open).map((k: any) => requestsValue[k].usual)).reduce(
          (sum: number, item) => sum + Number(item),
          0,
        )
        left = available
        remainders = Object.create(null)
        for (let k of values(open)) {
          exact = (left * requestsValue[k].usual) / weight
          take = Math.min(Math.trunc(Number(Math.floor(exact)) || 0), requestsValue[k].need - requestsValue[k].qty)
          available -= take
          requestsValue[k].qty += take
          if (requestsValue[k].qty < requestsValue[k].need) {
            remainders[k] = exact - Math.floor(exact)
          }
        }
        remainders = Object.fromEntries(entries(remainders).sort((a, b) => b[1] - a[1]))
        open = []
        for (let [k, _] of entries(remainders)) {
          if (!available) {
            break
          }
          requestsValue[k].qty++
          available--
          if (requestsValue[k].qty < requestsValue[k].need) {
            open.push(k)
          }
        }
      }
      for (let [key, l] of entries(requestsValue)) {
        if (l.qty) {
          ;(allocated[key] ??= []).push(l)
        }
      }
    }
  }
  const out: any[] = []
  for (let [id, lines] of entries(allocated)) {
    total = values(values(lines).map((l: any) => l.qty * l.price)).reduce(
      (sum: number, item) => sum + Number(item),
      0,
    )
    order = { shop_id: id, day: i.day, suggested_total: total, total, state: 'draft' }
    if (i?.dry_run ?? true) {
      out.push(defaults(order, { name: byShop[id].name, lines }))
      continue
    }
    o = await c.add('shop_order', defaults(order, { code: 'SO-' + (await db.serial('shop_order', 1000)) }))
    for (let l of values(lines)) {
      await c.add('shop_order_line', {
        shop_order_id: o.id,
        item_id: l.item,
        suggested: l.qty,
        price: l.price,
        why: l.reason,
        usual: l.usual,
      })
    }
    out.push(await retailView(db, o, byShop[id]))
  }
  return out
}

export async function retailReply(c: Context): Promise<Row> {
  let left
  let l
  let qty
  const db = c.db
  const i = c.input
  const link = c.who.link ?? missing()
  if (link.kind !== 'shop') {
    missing()
  }
  const o = (await db.row('shop_order', link.about_id)) ?? missing()
  c.guard(o)
  const s = (await db.row('shop', o.shop_id)) ?? missing()
  if (s.closed_at) {
    missing()
  }
  const view = await retailView(db, o, s)
  if (c.name === 'plan.open_shop_order') {
    view.lines = values(view.lines).map((l: any) => fields(l, ['item', 'name', 'price', 'qty']))
    return fields(view, ['day', 'name', 'owes', 'total', 'lines', 'state', 'parcel'])
  }
  if (!values(['sent', 'no_answer']).includes(o.state)) {
    bad('This order already has an answer.')
  }
  let state: any = 'said_no'
  let total = 0
  if (i.yes) {
    state = 'accepted'
    left = column(view.lines, null, 'item')
    for (let line of values(i.lines)) {
      l = left?.[line?.item ?? ''] ?? missing()
      delete left[l.item]
      qty = line?.qty ?? null
      if (!Number.isSafeInteger(qty) || qty < 0 || qty > 10000) {
        bad('Enter a whole quantity up to 10,000.')
      }
      total += qty * l.price
      if (qty !== l.suggested) {
        state = 'changed'
      }
      await c.update('shop_order_line', l.id, { took: qty })
    }
    if (nonempty(left) || !total) {
      bad('Enter each quantity or decline the order.')
    }
    if (total + s.owes > s.credit_limit) {
      bad('This is over your credit limit. Reduce the quantities.')
    }
  }
  await c.update('shop_order', o.id, { total, state, answered_by: 'Shop link' })
  return { state, total }
}

export async function shopDelivery(c: Context, s: Row, o: Row): Promise<string> {
  const db = c.db
  if (!values(['accepted', 'changed']).includes(o.state) || o.parcel_id) {
    bad('Choose an order the shop agreed to.')
  }
  if (s.owes + o.total > s.credit_limit) {
    bad(s.name + ' would go over its credit limit.')
  }
  if (!s.phone) {
    bad('Add a delivery number for ' + s.name + '.')
  }
  let merchant: any = await db.setting('distribution_merchant')
  if (!merchant) {
    merchant = (await c.add('merchant', { name: (await company(db)).name, joined_on: await payDate(db) })).id
    await db.set('distribution_merchant', merchant)
  }
  const items: any[] = []
  const contents: any[] = []
  for (let l of values(await retailLines(db, o.id))) {
    if (l.qty) {
      await inventoryChange(c, s.place_id, l.item, 0, -l.qty, 'sold', o.id)
      items.push([l.name, l.qty])
      contents.push(l.qty + ' × ' + l.name)
    }
  }
  const codeValue = 'TC-' + String(String((await db.serial('parcel', 10000)) ?? '')).padStart(5, '0')
  const p = await c.add(
    'parcel',
    defaults(
      {
        code: codeValue,
        merchant_id: merchant,
        their_number: o.code,
        recipient: s.owner ? s.owner : s.name,
        hub_id: s.place_id,
        items: encode(items),
        contents: values(contents).join(', '),
        cash: o.total,
        said_g: 1000,
        zone: 'same_area',
        made_at: now(),
        held_by_id: merchant,
        want_day: o.day,
      },
      fields(s, ['phone', 'address', 'area', 'lat', 'lng']),
    ),
  )
  await c.add('custody', {
    parcel_id: p.id,
    at: now(),
    kind: 'new',
    to_kind: 'merchant',
    to_id: merchant,
    by: c.who.id,
  })
  await c.update('shop_order', o.id, { state: 'confirmed', parcel_id: p.id })
  await c.update('shop', s.id, { owes: s.owes + o.total })
  await postMoney(c, o.total, 'Shop sales', s.name, 'Order ' + o.code, o.id)
  return codeValue
}

export async function retail(c: Context): Promise<any> {
  let scope
  let args
  let out
  let o
  let s
  let link
  let url
  const db = c.db
  const i = c.input
  if (c.name === 'plan.import_shop_orders') {
    return await earlierOrders(c)
  }
  if (c.name === 'plan.suggest_shops') {
    return await retailSuggestions(c)
  }
  if (values(['plan.open_shop_order', 'plan.answer_order']).includes(c.name)) {
    return await retailReply(c)
  }
  if (c.name === 'plan.list_shop_orders') {
    ;[scope, args] = c.scope('s.place_id')
    out = []
    for (let o of values(
      await db.all(
        `SELECT o.* FROM shop_order o JOIN shop s ON o.shop_id=s.id WHERE (${scope}) AND s.closed_at IS NULL
            AND (?::text IS NULL OR o.day=?) AND (?::text IS NULL OR o.state=?) AND (?::text IS NULL OR s.area=?) ORDER BY o.day DESC,o.code`,
        [
          ...args,
          i?.day ?? null,
          i?.day ?? null,
          i?.state ?? null,
          i?.state ?? null,
          i?.area ?? null,
          i?.area ?? null,
        ],
      ),
    )) {
      out.push(await retailView(db, o, (await db.row('shop', o.shop_id)) ?? missing()))
    }
    return out
  }
  const ids = i?.orders ?? i.suggestions
  const result: any[] = []
  let amount = 0
  if (!nonempty(ids) || count(ids) > 500 || count(unique(ids)) !== count(ids)) {
    bad('Choose up to 500 different orders.')
  }
  for (let id of values(ids)) {
    o = (await db.row('shop_order', id)) ?? missing()
    s = await fieldShop(c, o.shop_id)
    amount += o.total
    c.guard(null, amount, s.place_id)
    if (c.name === 'plan.accept_orders') {
      result.push(await shopDelivery(c, s, o))
      continue
    }
    if (!values(['draft', 'no_answer']).includes(o.state)) {
      bad('Choose new suggestions.')
    }
    await db.sql("UPDATE link SET revoked_at=? WHERE kind='shop' AND about_id=?", [now(), id])
    link = await makeLink(db, 'shop', id, null, 7 * 86400)
    await c.update('shop_order', id, { state: 'sent', channel: 'Link' })
    if ((url = await db.setting('public_url')) && s.phone) {
      await queueNotice(
        db,
        s.phone,
        'Review your order for ' + o.day + '. ' + String(url).replace(/\/+$/, '') + '/#/o/' + link,
        'shop',
      )
    }
    result.push({ name: s.name, link })
  }
  return i?.orders != null ? { parcels: result } : result
}
