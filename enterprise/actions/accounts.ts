import { isAssistant } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, decode, denied, encode, fields, missing, now, uid } from '../core.js'
import { type Database } from '../database.js'
import { payDate } from '../dates.js'
import { count, defaults, entries, nonempty, values } from '../records.js'
import { Rules } from '../rules.js'
import { queueNotice } from '../sessions.js'
import { liveRates } from './parcels.js'
import { resetPayApproval } from './payout.js'

export async function postMoney(
  c: Context,
  amount: number,
  from: string,
  to: string,
  why: string,
  source: string | null = null,
): Promise<Row> {
  const db = c.db
  const month = String(await payDate(db)).slice(0, 0 + 7)
  const id = uid()
  const at = now()
  from = String(from ?? '').trim()
  to = String(to ?? '').trim()
  if (!from || !to || from === to || !String(why ?? '').trim() || amount <= 0) {
    bad('Use two different accounts, a reason and a positive amount.')
  }
  if (await db.row('month_close', month, 'month')) {
    bad('This month is closed. Record a correction next month.')
  }
  for (let [account, value] of [
    [from, -amount],
    [to, amount],
  ]) {
    if (!(await db.row('ledger_account', account))) {
      await c.add('ledger_account', { id: account, name: account, kind: 'asset' })
    }
    await c.add('ledger', {
      entry_id: id,
      at,
      month,
      amount: value,
      account_id: account,
      by: c.who.id,
      says: why,
      about_kind: c.name,
      about_id: source,
    })
  }
  if (Math.trunc(Number(await db.value('SELECT sum(amount) FROM ledger WHERE entry_id=?', [id])) || 0)) {
    bad('The entry is out of balance.')
  }
  return { id, amount, from, to, why }
}

export async function ledgerActions(c: Context): Promise<Row> {
  let month
  let totals
  const i = c.input
  const db = c.db
  if (c.name === 'pay.add_correction') {
    c.guard(null, i.amount)
    return await postMoney(c, i.amount, i.from_account, i.to_account, i.why)
  }
  if (c.name === 'pay.close_month') {
    month = i.month
    if (
      !new RegExp('^\\d{4}-(0[1-9]|1[0-2])$', '').test(month) ||
      month > String(await payDate(db)).slice(0, 0 + 7) ||
      (await db.row('month_close', month, 'month'))
    ) {
      bad('Choose an open month up to this month.')
    }
    if (
      await db.one('SELECT entry_id FROM ledger WHERE month=? GROUP BY entry_id HAVING sum(amount)<>0', [month])
    ) {
      bad('Review the unbalanced entries before closing.')
    }
    totals = await db.all(
      'SELECT account_id,sum(amount) AS balance FROM ledger WHERE month=? GROUP BY account_id',
      [month],
    )
    return await c.add(
      'month_close',
      { month, closed_at: now(), closed_by: c.who.id, totals: encode(totals) },
      'month',
    )
  }
  const needle = '%' + (i?.text ?? '') + '%'
  const rows = await db.all(
    'SELECT a.entry_id AS id,substr(a.at,1,10) AS date,substr(a.at,12,5) AS time,a.says AS why,\n        f.name AS "from",t.name AS "to",b.amount,p.name AS author FROM ledger a JOIN ledger b ON a.entry_id=b.entry_id\n        JOIN ledger_account f ON a.account_id=f.id JOIN ledger_account t ON b.account_id=t.id LEFT JOIN person p ON a.by=p.id\n        WHERE a.amount<0 AND b.amount>0 AND substr(a.at,1,10) BETWEEN ? AND ? AND (a.says ILIKE ? OR f.name ILIKE ? OR t.name ILIKE ?)\n        ORDER BY a.rowid DESC LIMIT 100 OFFSET ?',
    [i?.from ?? '0000-01-01', i?.to ?? '9999-12-31', needle, needle, needle, (i.page - 1) * 100],
  )
  for (let r of values(rows)) {
    r.entries = [-r.amount, r.amount]
  }
  return {
    rows,
    months: await db.all('SELECT month,closed_at FROM month_close ORDER BY month DESC LIMIT 12'),
  }
}

export function rateView(row: Row): any {
  const card = decode(row.card)
  return defaults(
    { number: row.version, from: row.from_on, state: row.state, plans: decode(row.plans) },
    fields(card, ['weight_g', 'rates']),
  )
}

export async function rateActions(c: Context): Promise<Row> {
  let planValue
  let extras
  let proposed
  const db = c.db
  const i = c.input
  const n = i?.version ?? (await liveRates(db)).version
  const row = (await db.row('rate_version', String(n ?? ''), 'version')) ?? missing()
  const card = decode(row.card)
  if (c.name === 'pay.rates') {
    return {
      current: rateView(row),
      versions: values(await db.all('SELECT * FROM rate_version ORDER BY version DESC')).map(rateView),
    }
  }
  if (c.name === 'pay.try_rate') {
    planValue =
      i?.merchant != null ? ((await db.row('merchant', c.shopId(i.merchant)))?.plan ?? missing()) : 'standard'
    extras = 0
    for (let extra of values(i?.extras ?? [])) {
      if (!Number.isSafeInteger(extra) || extra < 0) {
        bad('Use a positive amount for each extra.')
      }
      extras += extra
    }
    return Rules.price_of_a_parcel(defaults({ plan: planValue, extras }, i), card)
  }
  if (c.name === 'pay.change_rate') {
    if (row.state !== 'draft' || i.from < (await payDate(db, 14))) {
      bad('Choose a draft and give shops 14 days’ notice.')
    }
    await db.update('rate_version', String(row.version ?? ''), { from_on: i.from, state: 'live' }, 'version')
    for (let m of values(await db.all('SELECT phone FROM merchant WHERE off_at IS NULL AND phone IS NOT NULL'))) {
      await queueNotice(
        db,
        m.phone,
        'New delivery rates start on ' + i.from + '. Contact the courier for the rate card.',
        'rates',
      )
    }
    c.says = 'Scheduled rate card ' + n + ' for ' + i.from
    return { from: i.from, number: n }
  }
  const next = card
  for (let [key, prices] of entries(i.changes)) {
    if (
      !(card?.rates?.[key] != null) ||
      !(prices != null && typeof prices === 'object') ||
      !Array.isArray(prices) ||
      count(prices) !== count(card.weight_g)
    ) {
      bad('Enter a price for each weight.')
    }
    for (let price of values(prices)) {
      if (!Number.isSafeInteger(price) || price < 0 || price > 1000000000) {
        bad('Check the new prices.')
      }
    }
    next.rates[key] = prices
  }
  let previous: any = (proposed = 0)
  for (let parcelValue of values(
    await db.all(
      'SELECT p.zone,p.cash,coalesce(p.weighs_g,p.said_g) AS weight_g,m.plan FROM parcel p JOIN merchant m ON p.merchant_id=m.id WHERE p.hidden=0 AND p.made_at>=?',
      [now(-30 * 86400)],
    ),
  )) {
    previous += Rules.price_of_a_parcel(parcelValue, card).total
    proposed += Rules.price_of_a_parcel(parcelValue, next).total
  }
  const number = 1 + Math.trunc(Number(await db.value('SELECT max(version) FROM rate_version')) || 0)
  await c.add(
    'rate_version',
    defaults(
      { version: number, card: encode(next), from_on: i.from, state: 'draft', made_by: c.who.id },
      fields(row, ['plans', 'extras', 'rider']),
    ),
    'version',
  )
  return { number, previous, proposed }
}

export async function accountFor(db: Database, id: string, state: string = 'in_use'): Promise<any | null> {
  return await db.one('SELECT * FROM pay_account WHERE owner_id=? AND state=?', [id, state])
}

export async function payPeople(c: Context): Promise<any> {
  let id
  let current
  let a
  let waiting
  let due
  const db = c.db
  const i = c.input
  const rows: any[] = []
  const peopleValue = await db.all(
    "SELECT m.id,m.name,m.phone,'merchant' AS kind FROM merchant m WHERE m.off_at IS NULL\n        UNION ALL SELECT p.id,p.name,p.phone,CASE WHEN r.person_id IS NULL THEN 'staff' ELSE 'rider' END FROM person p\n        LEFT JOIN rider r ON p.id=r.person_id WHERE p.state='active' AND NOT EXISTS(SELECT 1 FROM merchant_person mp WHERE mp.person_id=p.id)\n        UNION SELECT owner_id,name,NULL,'partner' FROM partner_due ORDER BY name",
  )
  for (let p of values(peopleValue)) {
    if (i?.kind != null && p.kind !== i.kind) {
      continue
    }
    id = p.id
    current = await accountFor(db, id)
    a = await accountFor(db, id, 'needs_check')
    if (i?.needs_check != null && nonempty(a) !== i.needs_check) {
      continue
    }
    if (isAssistant(c.who, c.via)) {
      delete p.phone
    }
    waiting = null
    if (a) {
      waiting = defaults(fields(a, ['id', 'name']), {
        last: a.ends,
        entered_by: a.typed_by,
        name_changed: a.name !== (current?.name ?? p.name),
        shared: nonempty(
          await db.value(
            "SELECT 1 FROM pay_account WHERE owner_id<>? AND number_hash=? AND state IN ('in_use','needs_check')",
            [id, a.number_hash],
          ),
        ),
      })
    }
    due = await db.one(
      "SELECT coalesce(sum(l.amount),0) AS amount,min(r.to_on) AS due FROM pay_line l JOIN pay_run r ON l.pay_run_id=r.id WHERE l.owner_id=? AND l.state NOT IN ('sent','arrived')",
      [id],
    )
    rows.push(
      defaults(defaults(p, due ?? {}), { waiting, last: current?.ends ?? null, method: current?.kind ?? null }),
    )
  }
  return rows
}

export async function paymentDetails(c: Context): Promise<Row> {
  let current
  const i = c.input
  const db = c.db
  const who = c.who.id
  if (
    c.via !== 'page' ||
    c.who.key != null ||
    c.who.assistant != null ||
    (c.who.merchant != null && !nonempty(c.who.shop_owner))
  ) {
    denied('The account owner must start this change in person.')
  }
  const id = i?.person ?? c.shopId()
  const merchant = await db.row('merchant', id)
  const person =
    merchant ??
    (await db.row('person', id)) ??
    (await db.one('SELECT name FROM partner_due WHERE owner_id=?', [id])) ??
    missing()
  const kind = merchant ? 'merchant' : person?.company_id != null ? 'person' : 'partner'
  const a = i.account
  const pending = await accountFor(db, id, 'needs_check')
  if (!!nonempty(i?.checked_by_call)) {
    if (!nonempty(pending) || (a?.id ?? '') !== pending.id) {
      bad('Choose an account that still needs a call.')
    }
    c.guard(pending)
    current = await accountFor(db, id)
    if (nonempty(current)) {
      await c.update('pay_account', current.id, { state: 'old' })
    }
    await c.update('pay_account', pending.id, {
      state: 'in_use',
      called_at: now(),
      accepted_by: c.approver?.id ?? who,
    })
    for (let q of values(
      await db.all("SELECT * FROM shop_request WHERE account_id=? AND state='call_existing_number'", [pending.id]),
    )) {
      await c.update('shop_request', q.id, { state: 'answered' })
    }
    for (let r of values(
      await db.all("SELECT DISTINCT pay_run_id FROM pay_line WHERE owner_id=? AND state='approved'", [id]),
    )) {
      await resetPayApproval(c, r.pay_run_id)
    }
    return { last: pending.ends }
  }
  if (nonempty(pending)) {
    bad('A new account is already waiting for a call.')
  }
  const number = String(a?.number ?? '').replace(new RegExp('[\\s+-]', 'g'), '')
  if (!new RegExp('^\\d{6,28}$', '').test(number)) {
    bad('Enter an account number of 6 to 28 digits.')
  }
  const method =
    a?.method ?? (new RegExp('mobile|mpesa|m-pesa', 'i').test(a?.service ?? '') ? 'mobile_money' : 'bank')
  if (!values(['bank', 'mobile_money']).includes(method)) {
    bad('Choose a bank or mobile money account.')
  }
  const stored = await c.add('pay_account', {
    owner_kind: kind,
    owner_id: id,
    kind: method,
    name: String(a?.name ?? person.name ?? '').trim(),
    number_secret: db.seal(number),
    number_hash: db.hash('account', number),
    ends: String(number).slice(-4),
    typed_by: who,
    state: 'needs_check',
  })
  if (merchant) {
    await c.add('shop_request', {
      merchant_id: id,
      kind: 'account',
      account_id: stored.id,
      asked_by: who,
      asked_at: now(),
      state: 'call_existing_number',
    })
  }
  return { last: stored.ends, state: 'call_existing_number' }
}

export async function askPay(c: Context): Promise<Row> {
  let q
  let line
  const db = c.db
  const i = c.input
  if (c.name === 'pay.answer_question') {
    q = await db.lockedRow('shop_request', i.question)
    if (q) {
      if (q.kind === 'account' || q.state !== 'open') {
        missing()
      }
      await c.update('shop_request', q.id, { answer: i.text, state: 'answered' })
    } else {
      q = (await db.row('question', i.question)) ?? missing()
      await c.update('question', q.id, { answer: i.text, answered_by: c.who.id })
    }
    return { state: 'answered' }
  }
  if (!(c.who.merchant != null)) {
    line = (await db.row('pay_line', i?.line ?? '')) ?? missing()
    if (line.owner_id !== c.who.id || !values(['ready', 'held', 'question']).includes(line.state)) {
      missing()
    }
    q = await c.add('question', { pay_line_id: line.id, asked_by: c.who.id, text: i.text, at: now() })
    return { id: q.id, state: 'open' }
  }
  const id = c.shopId()
  let parcelValue = null
  if (i?.line != null) {
    const returned = i.line.startsWith('return-')
    const lookup = returned ? i.line.slice(7) : i.line
    parcelValue = (await db.one('SELECT id FROM parcel WHERE (id=? OR code=?) AND merchant_id=? FOR UPDATE',[lookup,lookup,id])) ?? missing()
    parcelValue.source = returned
      ? (await db.value('SELECT id FROM return_ask WHERE parcel_id=? AND received_at IS NOT NULL',[parcelValue.id])) || missing()
      : parcelValue.id
    if (await db.value("SELECT 1 FROM shop_request WHERE merchant_id=? AND source_id=? AND state='open'",[id,parcelValue.source]))
      bad('There is already an open question about this line.')
  }
  q = await c.add('shop_request', {
    merchant_id: id,
    kind: i?.plan != null ? 'plan' : 'line',
    parcel_id: parcelValue?.id ?? null,
    source_id: parcelValue?.source ?? null,
    message: i?.text ?? i.plan,
    asked_by: c.who.id,
    asked_at: now(),
    state: 'open',
  })
  return fields(q, ['id', 'state'])
}
