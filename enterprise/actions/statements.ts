import { Context } from '../actions.js'
import { type Row, bad, decode, encode, fields, missing, now, uid } from '../core.js'
import { type Database } from '../database.js'
import { payDate, timestamp } from '../dates.js'
import { privateFile, sheetRows } from '../files.js'
import { column, count, defaults, entries, mapFields, nonempty, sequential, values } from '../records.js'
import { Rules } from '../rules.js'

export function statementKey(value: string): string {
  return String(String(String(value).replace(new RegExp('[\\s-]+', 'g'), '')).toUpperCase()).replace(
    new RegExp('^([A-Z]*)0+(?=\\d)', 'g'),
    '$1',
  )
}

export function sheetNumber(v: any, weight: boolean = false): any {
  v = String(String(String(v ?? '') ?? '').trim()).replaceAll(',', '')
  if (
    !new RegExp('^-?\\d{1,12}(?:\\.\\d+)?$', '').test(v) ||
    (!weight && Number(v) !== Number(Math.trunc(Number(v) || 0)))
  ) {
    bad('Check the numbers. Amounts must be whole units.')
  }
  return weight ? Number(v) : Math.trunc(Number(v) || 0)
}

export async function moneySheet(c: Context, type: string): Promise<any> {
  let names
  let cell
  let order
  let phoneValue
  let cashValue
  let date
  let returned
  let weight
  let data
  const file = await privateFile(c.db, c.who, c.input[type], 'statement')
  const sheet = await sheetRows(file.path)
  const options = c.input.columns ?? []
  const map = options?.[type] ?? []
  const start = map?.start ?? 0
  if (!Number.isSafeInteger(start) || start < 0 || !(sheet?.[start + 1] != null)) {
    bad('Check the row with the column names.')
  }
  if (!map) {
    names = {
      order: ['order', 'reference', 'ref', 'order number', 'order id'],
      phone: ['phone', 'mobile'],
      cash: ['cash', 'amount', 'cash taken', 'cod'],
      city: ['city', 'dest'],
      date: ['placed', 'delivered on', 'dlv date', 'date'],
      payout: ['payout', 'inv'],
      state: ['state', 'status'],
      zone: ['zone', 'rate'],
      weight: ['wt', 'weight', 'kg', 'kilos'],
      they_paid: ['paid', 'net', 'paid to you'],
      fee_used: ['delivery fee', 'fee'],
    }
    for (let [n, title] of values(sheet[start]).entries()) {
      for (let [field, choices] of entries(names)) {
        if (values(choices).includes(String(title).toLowerCase())) {
          map[field] = n
        }
      }
    }
  }
  for (let [key, n] of entries(map)) {
    if (!Number.isSafeInteger(n) || n < 0 || n > 511) {
      bad('Choose a column in the sheet.')
    }
  }
  const out: any[] = []
  for (let row of values(sheet.slice(start + 1))) {
    if (!nonempty(values(row).filter(nonempty))) {
      continue
    }
    cell = (k: any) => row?.[map?.[k] ?? -1] ?? ''
    order = cell('order')
    phoneValue = String(cell('phone')).replace(new RegExp('\\D', 'g'), '')
    cashValue = cell('cash') !== '' ? sheetNumber(cell('cash')) : null
    date = cell('date')
    if (!nonempty(order) && (!phoneValue || cashValue == null)) {
      bad('Choose a reference or a phone number and the amount.')
    }
    returned = nonempty(new RegExp('return|undelivered', 'i').test(cell('state')))
    weight = sheetNumber(
      cell('weight')
        ? cell('weight')
        : cell(type === 'orders' ? 'weight_kg' : 'charged_kg')
          ? cell(type === 'orders' ? 'weight_kg' : 'charged_kg')
          : 0,
      true,
    )
    data = { order, phone: phoneValue, cash: cashValue, date }
    if (type === 'orders') {
      if (cashValue == null) {
        bad('Enter each amount collected.')
      }
      out.push(
        defaults(data, {
          weight_kg: weight,
          city: cell('city'),
          returned,
          delivered: !returned,
          fee_used: sheetNumber(cell('fee_used') !== '' ? cell('fee_used') : (options?.fee ?? 250)),
          return_fee: sheetNumber(options?.return_fee ?? 125),
        }),
      )
    } else {
      out.push(
        defaults(data, {
          charged_kg: weight,
          marked_returned: returned,
          other_city: nonempty(new RegExp('other.city', 'i').test(cell('zone'))),
          they_paid: sheetNumber(cell('they_paid')),
          payout: cell('payout'),
        }),
      )
    }
  }
  if (!nonempty(out)) {
    bad('Choose a sheet with orders.')
  }
  return out
}

export async function matchMoney(c: Context): Promise<any> {
  let refs
  let a
  let b
  let index
  let o
  let x
  const i = c.input
  const orders = await moneySheet(c, 'orders')
  const statement = await moneySheet(c, 'statement')
  const keys: Row = Object.create(null)
  const unmatched: any[] = []
  const payouts: Row = Object.create(null)
  refs = (r: any) => [
    r.order !== '' ? 'o' + statementKey(r.order) : '',
    !!nonempty(r?.phone) && r?.cash != null ? 'p' + r.phone + '|' + r.cash : '',
  ]
  for (let [index, row] of values(orders).entries()) {
    for (let key of values(refs(row))) {
      if (key !== '') {
        keys[key] = Object.hasOwn(keys, key) ? -1 : index
      }
    }
    orders[index] = defaults(orders[index], {
      they_paid: 0,
      charged_kg: 0,
      payouts: [],
      line_count: 0,
      marked_returned: false,
      other_city: false,
    })
  }
  for (let s of values(statement)) {
    if (s.payout !== '') {
      payouts[s.payout] = true
    }
    ;[a, b] = refs(s)
    index = keys?.[a] ?? keys?.[b] ?? -1
    if (index < 0) {
      unmatched.push(s)
      continue
    }
    o = orders[index]
    o.they_paid += s.they_paid
    o.line_count++
    o.charged_kg = Math.max(o.charged_kg, s.charged_kg)
    if (s.marked_returned) {
      o.marked_returned = true
    }
    if (s.other_city) {
      o.other_city = true
    }
    if (s.payout !== '') {
      ;(o.payouts ??= []).push(s.payout)
    }
    if (o.line_count === 1 && s.date) {
      o.date = s.date
    }
  }
  const stats: Row = {
    count: count(orders),
    paid: values(column(statement, 'they_paid')).reduce((sum: number, item) => sum + Number(item), 0),
    due: 0,
    payouts: count(payouts),
  }
  const rows: any[] = []
  for (let r of values(orders)) {
    x = Rules.statement_line(r)
    stats.due += x.should_pay
    if (Math.abs(x.gap) < 10) {
      continue
    }
    r.payout = values(r.payouts).join(', ')
    r.reason =
      true === !r.they_paid
        ? 'never_paid'
        : true === String(x.says).includes('twice')
          ? 'charged_twice'
          : true === String(x.says).startsWith('Return fee')
            ? 'return_fee'
            : 'paid_less'
    rows.push(defaults(r, x))
  }
  for (let r of values(unmatched)) {
    if (Math.abs(r.they_paid) >= 10) {
      rows.push(
        defaults(r, {
          says: 'Only in their file',
          reason: 'in_theirs_only',
          city: '',
          should_pay: 0,
          gap: -r.they_paid,
          line_count: 1,
        }),
      )
    }
  }
  const record = await c.add('statement', {
    company_name: i?.columns?.title ?? 'Statement',
    columns: encode(i?.columns ?? []),
    orders_file: i.orders,
    statement_file: i.statement,
    rate_card: i?.rate_card ?? null,
    by: c.who.id,
    state: 'gaps',
    at: now(),
    stats: encode(stats),
  })
  const ignore = column(await c.db.all('SELECT says FROM gap_rule'), 'says')
  for (let r of values(rows)) {
    await c.db.add('statement_line', {
      id: uid(),
      statement_id: record.id,
      order_no: r.order ? r.order : 'Ending ' + String(r.phone).slice(-4),
      city: r.city,
      cash: (r?.cash ?? 0) * 100,
      delivered_on: r.date,
      payout: r.payout,
      should_pay: r.should_pay * 100,
      they_paid: r.they_paid * 100,
      gap: r.gap * 100,
      reason: r.reason,
      rule: r.says,
      state: values(ignore).includes(r.says) ? 'ignored' : 'open',
      detail: encode(
        fields(r, ['cash_fee', 'fee_used', 'returned', 'return_fee', 'weight_kg', 'charged_kg', 'line_count']),
      ),
    })
  }
  return await statementSummary(c.db, record)
}

export async function statementSummary(db: Database, r: Row): Promise<any> {
  const claim = await db.one(
    'SELECT id AS claim,message FROM claim WHERE statement_id=? ORDER BY rowid DESC LIMIT 1',
    [r.id],
  )
  return defaults(
    defaults(defaults(fields(r, ['id', 'at', 'state']), { title: r.company_name }), decode(r.stats)),
    claim ?? [],
  )
}

export function statementItem(line: Row): any {
  return defaults(
    defaults(
      defaults(fields(line, ['id', 'city', 'payout', 'reason', 'note']), {
        order: line.order_no,
        date: line.delivered_on,
        says: line.rule,
        claim: line.claim_id,
        answer: line.state === 'claimed' ? 'looking' : line.state,
        ignored: line.state === 'ignored',
      }),
      mapFields(fields(line, ['cash', 'should_pay', 'they_paid', 'gap']), (v: any) =>
        Math.trunc(Number(v / 100) || 0),
      ),
    ),
    decode(line.detail),
  )
}

export async function statements(c: Context): Promise<Row> {
  let rows
  let r
  let lines
  let items
  let days
  let total
  let l
  let claim
  let list
  let stats
  let next
  const db = c.db
  const i = c.input
  const who = c.who.id
  if (c.name === 'pay.match') {
    return await matchMoney(c)
  }
  if (c.name === 'pay.list_statements') {
    rows = await db.all('SELECT * FROM statement WHERE (?::text IS NULL OR state=?) ORDER BY at DESC', [
      i?.state ?? null,
      i?.state ?? null,
    ])
    return await sequential(values(rows), async (s: any) => await statementSummary(db, s))
  }
  if (i?.statement != null) {
    r = (await db.row('statement', i.statement)) ?? missing()
    c.guard(r)
    if (c.name === 'pay.gaps') {
      lines = await db.all(
        'SELECT * FROM statement_line WHERE statement_id=? AND abs(gap)>=? AND (?::text IS NULL OR reason=?) ORDER BY rowid',
        [r.id, i.over, i?.reason ?? null, i?.reason ?? null],
      )
      items = values(lines).map(statementItem)
      if ((days = (await db.setting('first_rules', []))?.unpaid_days ?? null)) {
        for (let row of values(items)) {
          if (
            row.reason === 'never_paid' &&
            row.date &&
            Number.isFinite(timestamp(row.date)) &&
            timestamp(row.date) <= timestamp(await payDate(db, -days))
          ) {
            row.says = 'Follow up now. ' + row.says
            row.follow_up = true
          }
        }

        items.sort((a: any, b: any) => Number(b?.follow_up ?? false) - Number(a?.follow_up ?? false))
      }
      return defaults(await statementSummary(db, r), { lines: items })
    }
    if (!i.lines || r.state !== 'gaps' || !String(i.message ?? '').trim()) {
      bad('Choose open lines and a message.')
    }
    lines = Object.create(null)
    total = 0
    for (let id of values(i.lines)) {
      if (!(typeof id === 'string') || lines?.[id] != null) {
        bad('Choose each line once.')
      }
      l = (await db.row('statement_line', id)) ?? missing()
      if (l.statement_id !== r.id || l.state !== 'open') {
        missing()
      }
      lines[id] = l
      total += l.gap
    }
    claim = await c.add('claim', {
      statement_id: r.id,
      amount: total,
      message: i.message,
      made_by: who,
      sent_at: now(),
    })
    for (let [id, line] of entries(lines)) {
      await c.update('statement_line', id, { claim_id: claim.id, state: 'claimed' })
    }
    await c.update('statement', r.id, { state: 'claimed' })
    return claim
  }
  if (i?.line != null) {
    r = (await db.row('statement_line', i.line)) ?? missing()
    c.guard(r)
    c.version(r)
    if (c.name === 'pay.ignore_gap') {
      if (r.state !== 'open' || !String(i.why ?? '').trim()) {
        bad('Choose an open gap and give a reason.')
      }
      list = [r]
      if (i.always) {
        await c.add('gap_rule', { says: r.rule, why: i.why, by: who })
        list = await db.all("SELECT * FROM statement_line WHERE state='open' AND rule=?", [r.rule])
      }
      for (let l of values(list)) {
        await c.update('statement_line', l.id, { state: 'ignored', note: i.why })
      }
      return { ignored: count(list) }
    }
    if (!r.claim_id || ((await db.row('claim', r.claim_id)) ?? missing()).closed_at) {
      bad('Choose an open claim.')
    }
    if (i?.file != null) {
      await privateFile(db, c.who, i.file, 'statement')
    }
    return statementItem(
      await c.update('statement_line', r.id, {
        state: i.answer === 'looking' ? 'claimed' : i.answer,
        note: i?.note ?? '',
      }),
    )
  }
  claim = (await db.row('claim', i.claim)) ?? missing()
  if (claim.closed_at) {
    bad('This claim is closed.')
  }
  const pending = await db.all(
    "SELECT * FROM statement_line WHERE statement_id=? AND state IN ('claimed','open')",
    [claim.statement_id],
  )
  if (nonempty(pending)) {
    stats = {
      count: count(pending),
      due: values(column(pending, 'should_pay')).reduce((sum: number, item) => sum + Number(item), 0) / 100,
      paid: values(column(pending, 'they_paid')).reduce((sum: number, item) => sum + Number(item), 0) / 100,
      payouts: 0,
    }
    next = await c.add('statement', {
      company_name:
        'Carried forward · ' + ((await db.row('statement', claim.statement_id)) ?? missing()).company_name,
      by: who,
      at: now(),
      state: 'gaps',
      stats: encode(stats),
    })
    for (let line of values(pending)) {
      delete line.id
      delete line.claim_id
      delete line.version
      await c.add('statement_line', defaults({ statement_id: next.id, state: 'open' }, line))
    }
  }
  await c.update('claim', claim.id, { closed_at: now() })
  await c.update('statement', claim.statement_id, { state: 'closed' })
  return { moved: count(pending) }
}
