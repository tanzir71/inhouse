import { privateFile } from '../files.js'
import { validate } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, contract, denied, fields, missing, now } from '../core.js'
import { type Database, company } from '../database.js'
import { payDate } from '../dates.js'
import { column, count, defaults, nonempty, sequential, values } from '../records.js'
import { queueNotice } from '../sessions.js'
import { postMoney } from './accounts.js'
import { many } from './parcels.js'
import { inventoryChange } from './plan.js'

export async function orderView(db: Database, o: Row): Promise<any> {
  const lines = await db.all(
    'SELECT l.id,l.cases,l.suggested,l.cost,l.received,l.sent_back,l.damaged,l.best_before,l.why,l.notes,l.version,i.code AS item,i.name,i.per_case\n        FROM buy_line l JOIN item i ON i.id=l.item_id WHERE l.buy_order_id=? ORDER BY l.rowid',
    [o.id],
  )
  const supplier = (await db.row('supplier', o.supplier_id)) ?? missing()
  return defaults(fields(o, ['version', 'state', 'total', 'batch', 'budget', 'made_by', 'second_by', 'channel']), {
    id: o.code,
    photo: o.photo_id,
    receipt: o.receipt,
    day: String(o.made_at).slice(0, 0 + 10),
    supplier: supplier.id,
    supplier_name: supplier.name,
    due: o.due_on,
    lines,
  })
}

export async function buyRecord(db: Database, id: string): Promise<any> {
  return (await db.one('SELECT * FROM buy_order WHERE id=? OR code=?', [id, id])) ?? missing()
}

export async function purchaseOrders(c: Context): Promise<any> {
  let where
  let args
  let rows
  let line
  let o
  let total
  let other
  let ids
  let orders
  let max
  let thresholds
  let saved
  let vendor
  let by
  let state
  let sender
  let possible
  let message
  let seen
  let r
  let qty
  const db = c.db
  const i = c.input
  if (c.name === 'plan.list_orders') {
    ;[where, args] = c.scope('place_id')
    rows = await db.all(
      `SELECT * FROM buy_order WHERE (${where}) AND (?::text IS NULL OR state=?) AND (?::text IS NULL OR supplier_id=?) ORDER BY rowid DESC`,
      [...args, i?.state ?? null, i?.state ?? null, i?.supplier ?? null, i?.supplier ?? null],
    )
    return await sequential(values(rows), async (r: any) => await orderView(db, r))
  }
  if (c.name === 'plan.change_line') {
    line = (await db.row('buy_line', i.line)) ?? missing()
    o = await buyRecord(db, line.buy_order_id)
    c.guard(o)
    c.version(o)
    if (!values(['draft', 'not_sent']).includes(o.state)) {
      bad('Choose an unsent order.')
    }
    if (i.cases !== line.suggested && !String(i?.why ?? '').trim()) {
      bad('Say why this line changed.')
    }
    total = o.total + (i.cases - line.cases) * line.cost
    other = await db.value(
      "SELECT coalesce(sum(total),0) FROM buy_order WHERE batch=? AND id<>? AND state<>'cancelled'",
      [o.batch, o.id],
    )
    if (!Number.isSafeInteger(total) || total + other > o.budget) {
      bad('The revised order exceeds the budget.')
    }
    await c.update('buy_line', line.id, { cases: i.cases, why: i?.why ?? null })
    return await orderView(db, await c.update('buy_order', o.id, { total, state: 'draft', second_by: null }))
  }
  if (c.name === 'plan.send_orders') {
    ids = many(i.orders)
    orders = await sequential(values(ids), async (id: any) => await buyRecord(db, id))
    max = Math.max(...values(column(orders, 'total')))
    thresholds = defaults(await db.setting('two_people_over', []), contract('roles').two_people_over)
    if (count(orders) > 1 && max > thresholds[c.name]) {
      bad('Send each large order separately so each approval covers one amount.')
    }
    saved = []
    for (let o of values(orders)) {
      c.guard(o, o.total)
      c.version(o)
      if (!values(['draft', 'not_sent']).includes(o.state)) {
        bad('This order was already submitted.')
      }
      if (c.approver && c.approver.id === o.made_by) {
        denied('Someone else must approve the order.')
      }
      vendor = (await db.row('supplier', o.supplier_id)) ?? missing()
      if (!o.total || o.total < vendor.smallest_order) {
        bad('The order is below the supplier minimum.')
      }
      by = i.by
      state = 'sent'
      if (by !== 'file') {
        sender = process.env.INHOUSE_SENDER ?? 'show'
        possible =
          by === 'email'
            ? vendor.email && values(['email', 'http']).includes(sender)
            : vendor.phone && sender === 'http'
        state = possible ? 'asked' : 'not_sent'
        if (possible) {
          message =
            'Purchase order ' +
            o.code +
            ' from ' +
            (await company(db)).name +
            '\nPlease deliver by ' +
            o.due_on +
            '.\n'
          for (let l of values((await orderView(db, o)).lines)) {
            message += l.item + ' · ' + l.name + ' · ' + l.cases + ' cases\n'
          }
          message +=
            'Total ' +
            (await company(db)).currency +
            ' ' +
            (o.total / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          await queueNotice(
            db,
            by === 'whatsapp' ? vendor.phone : '',
            message,
            'purchase_' + by,
            by === 'email' ? vendor.email : null,
            null,
            null,
            o.id,
          )
        }
      }
      saved.push(
        await orderView(
          db,
          await c.update('buy_order', o.id, {
            state,
            second_by: c.approver?.id ?? null,
            channel: by,
            sent_at: state === 'sent' ? now() : null,
            sent_by: c.who.id,
          }),
        ),
      )
    }
    return saved
  }
  o = await buyRecord(db, i.order)
  c.guard(o)
  c.version(o)
  if (!values(['sent', 'confirmed', 'part_received']).includes(o.state)) {
    bad('Receive an order already sent, once only.')
  }
  if (c.name === 'plan.receive') {
    if (!i.lines || count(i.lines) > 500) {
      bad('Count up to 500 lines at a time.')
    }
    if (i.photo) await privateFile(db,c.who,i.photo,'receipt')
    seen = Object.create(null)
    for (let l of values(i.lines)) {
      r = (await db.row('buy_line', l?.id ?? '')) ?? missing()
      if (r.buy_order_id !== o.id || seen?.[r.id] != null) {
        missing()
      }
      seen[r.id] = true
      if (
        !Number.isSafeInteger(l?.received ?? null) ||
        l.received < 0 ||
        !Number.isSafeInteger(l?.damaged ?? 0) ||
        (l?.damaged ?? 0) < 0 ||
        (l?.damaged ?? 0) > l.received
      ) {
        bad('Check counted and damaged cases.')
      }
      if (!!nonempty(l?.best_before)) {
        validate({ type: 'string', format: 'date' }, l.best_before, 'best_before')
      }
      await c.update('buy_line', r.id, fields(l, ['received', 'damaged', 'best_before', 'notes']))
    }
    return await orderView(db, await c.update('buy_order', o.id, { state: 'part_received', ...(i.photo ? {photo_id:i.photo} : {}) }))
  }
  if (o.state !== 'part_received') {
    bad('Save the counted cases first.')
  }
  let amount = 0
  for (let line of values(await db.all('SELECT * FROM buy_line WHERE buy_order_id=?', [o.id]))) {
    if (line.received == null) {
      bad('Enter each counted amount first.')
    }
    if (values(i?.send_back ?? []).includes(line.id)) {
      await c.update('buy_line',line.id,{sent_back:1})
      continue
    }
    qty = line.received - (line?.damaged ?? 0)
    if (qty) {
      await inventoryChange(c, o.place_id, line.item_id, qty, 0, 'bought', o.id)
    }
    amount += line.cost * qty
  }
  if (amount) {
    await postMoney(c, amount, 'Suppliers owed', 'Stock', 'Received ' + o.code, o.id)
  }
  return await orderView(db, await c.update('buy_order', o.id, { state: 'received', receipt: await payDate(db) }))
}
