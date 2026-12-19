import { isAssistant } from '../access.js'
import { Context } from '../actions.js'
import { bad, contract, decode, denied, encode, missing, now, type Row } from '../core.js'
import { type Database } from '../database.js'
import { payDate } from '../dates.js'
import { column, count, defaults, nonempty, unique, values } from '../records.js'
import { accountFor, postMoney } from './accounts.js'
import { makePay, owedToMerchants, payLineView, runSummary } from './pay.js'

export async function payFormats(db: Database): Promise<Row> {
  const defaultValue: any[] = ['name', 'account', 'amount', 'reference']
  return {
    bank_csv: await db.setting('bank_csv', defaultValue),
    mobile_money_csv: await db.setting('mobile_money_csv', defaultValue),
  }
}

export async function payoutColumns(c: Context): Promise<Row> {
  const i = c.input
  const columns = i.columns
  if (
    !Array.isArray(columns) ||
    count(columns) !== 4 ||
    nonempty(values(['name', 'account', 'amount', 'reference']).filter((item) => !values(columns).includes(item)))
  ) {
    bad('Use each column once.')
  }
  await c.db.set(i.format, columns)
  return { columns }
}

export async function payHolds(c: Context): Promise<any> {
  const db = c.db
  const i = c.input
  const data = await db.all(
    "SELECT h.id,(SELECT code FROM case_ WHERE id=h.case_id) AS \"case\",h.pay_line_id AS line,h.owner_id AS person,h.owner_kind AS kind,h.amount,h.unclear AS remaining,h.why,h.held_by,p.name AS holder,h.outcome AS note,\n        substr(h.held_at,1,10) AS since,h.until_on AS until,CASE WHEN h.released_at IS NULL THEN 'waiting' ELSE 'let_go' END AS state,\n        coalesce(m.name,d.name,h.owner_id) AS name FROM hold h LEFT JOIN person p ON p.id=h.held_by LEFT JOIN merchant m ON m.id=h.owner_id LEFT JOIN person d ON d.id=h.owner_id\n        WHERE (?::text IS NULL OR h.owner_id=?) ORDER BY h.until_on",
    [i?.who ?? null, i?.who ?? null],
  )
  return values(values(data).filter((r: any) => !(i?.state != null) || i.state === r.state))
}

export async function resetPayApproval(c: Context, id: string, reason: string | null = null): Promise<any> {
  let r
  const db = c.db
  r = (await db.row('pay_run', id)) ?? missing()
  if (!values(['approved', 'draft', 'questions', 'asked']).includes(r.state)) {
    bad('The payment has left. Make a correcting entry instead.')
  }
  const total = Math.trunc(
    Number(await db.value('SELECT sum(amount) FROM pay_line WHERE pay_run_id=?', [id])) || 0,
  )
  for (let row of values(await db.all("SELECT id FROM pay_line WHERE pay_run_id=? AND state='approved'", [id]))) {
    await c.update('pay_line', row.id, { state: 'ready', account_id: null })
  }
  return await c.update('pay_run', id, {
    total,
    state: 'questions',
    approved_by: null,
    second_by: null,
    approved_at: null,
    exports: '[]',
    review_until: reason ? now(86400) : r.review_until,
    reason,
  })
}

export async function editPayLine(c: Context, line: Row, parts: Row, why: string | null = null): Promise<any> {
  const net = parts.gross - parts.held
  if (net < 0) {
    bad('Keep enough to cover the held amount.')
  }
  const updated = await c.update('pay_line', line.id, {
    amount: net,
    parts: encode(defaults({ net }, parts)),
    state: net ? 'ready' : 'held',
    changed_by_hand: why ?? line.changed_by_hand,
    account_id: null,
  })
  await resetPayApproval(c, line.pay_run_id)
  return payLineView(updated)
}

export async function holdPay(c: Context, i: Row): Promise<any> {
  let m
  let row
  let kind
  let id
  let net
  let parts
  const db = c.db
  let line = null
  if (!String(i.why ?? '').trim() || i.until <= (await payDate(db)) || i.until > (await payDate(db, 7))) {
    bad('Give a reason and a date in the next seven days.')
  }
  if (String(i.line).startsWith('due-')) {
    m = String(i.line).slice(4)
    row = (await owedToMerchants(c, null, null, m))?.[0] ?? missing()
    kind = 'merchant'
    id = m
    net = row.net
  } else {
    line = (await db.row('pay_line', i.line)) ?? missing()
    id = line.owner_id
    kind = line.owner_kind
    net = line.amount
    c.guard(line)
  }
  const amount = i?.amount ?? net
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > net) {
    bad('Only hold money that is ready to pay.')
  }
  if (line) {
    parts = decode(line.parts)
    parts.held += amount
    await editPayLine(c, line, parts)
  }
  return await c.add('hold', {
    pay_line_id: line?.id ?? null,
    owner_kind: kind,
    owner_id: id,
    why: i.why,
    amount,
    unclear: amount,
    held_by: c.who.id,
    held_at: now(),
    until_on: i.until,
    case_id: i?.case ?? null,
  })
}

export async function releasePay(c: Context): Promise<any> {
  let line
  let run
  let parts
  const db = c.db
  const i = c.input
  const h = (await db.row('hold', i.line)) ?? missing()
  const amount = i?.amount ?? h.unclear
  c.guard(h, amount)
  c.version(h)
  if (amount <= 0 || amount > h.unclear || !String(i.note ?? '').trim()) {
    bad('Choose a held amount and say what changed.')
  }
  if (h.pay_line_id) {
    line = (await db.row('pay_line', h.pay_line_id)) ?? missing()
    run = (await db.row('pay_run', line.pay_run_id)) ?? missing()
    parts = decode(line.parts)
    if (values(['sent', 'arrived', 'part_back']).includes(run.state)) {
      await makePay(c, {
        name: parts.name,
        kind: line.owner_kind,
        person: line.owner_id,
        gross: amount,
        held: 0,
        net: amount,
        released: h.id,
      })
    } else {
      parts.held -= amount
      await editPayLine(c, line, parts)
    }
  }
  const remaining = h.unclear - amount
  return await c.update('hold', h.id, {
    unclear: remaining,
    outcome: i.note,
    released_at: nonempty(remaining) ? null : now(),
    released_by: c.approver?.id ?? c.who.id,
  })
}

export async function changePayLine(c: Context): Promise<any> {
  let parts
  const db = c.db
  const i = c.input
  const line = (await db.row('pay_line', i.line)) ?? missing()
  c.guard(line)
  c.version(line)
  if (c.name === 'pay.came_back') {
    if (!values(['sent', 'arrived']).includes(line.state)) {
      bad('Only a sent payment can come back.')
    }
    await postMoney(c, line.amount, 'Pay due', 'Bank', 'Returned · ' + i.why, line.id)
    await c.update('pay_run', line.pay_run_id, { state: 'part_back' })
    await c.update('pay_line', line.id, { state: 'came_back', reference: i.why + ' ' + (i?.note ?? '') })
    parts = decode(line.parts)
    return await makePay(c, {
      name: parts.name,
      kind: line.owner_kind,
      person: line.owner_id,
      gross: line.amount,
      net: line.amount,
      held: 0,
      returned: line.id,
    })
  }
  if (!String(i.why ?? '').trim()) {
    bad('Say why the amount changed.')
  }
  return await editPayLine(
    c,
    line,
    defaults({ gross: i.amount, manual_by: c.who.name }, decode(line.parts)),
    i.why,
  )
}

export async function checkedAccount(db: Database, l: Row): Promise<any> {
  const account = await accountFor(db, l.owner_id)
  if (!account || l.account_id !== account.id) {
    bad('Check the payment account and approve the run again.')
  }
  return account
}

export async function reviewPay(c: Context): Promise<any> {
  let account
  let by
  let second
  let over
  let columns
  let rows
  let a
  let attributes: Row
  const db = c.db
  const i = c.input
  const r = (await db.row('pay_run', i.run)) ?? missing()
  const id = r.id
  c.guard(r, c.name === 'pay.approve_run' ? r.total : 0)
  c.version(r)
  if (c.name === 'pay.send_back') {
    if (!String(i.why ?? '').trim()) {
      bad('Give the person who made it a reason.')
    }
    return await resetPayApproval(c, id, i.why)
  }
  const lines = await db.all('SELECT * FROM pay_line WHERE pay_run_id=? AND amount>0 ORDER BY id', [id])
  if (
    !nonempty(lines) ||
    r.total !== values(column(lines, 'amount')).reduce((sum: number, item) => sum + Number(item), 0)
  ) {
    bad('Review the totals before paying.')
  }
  if (c.name === 'pay.approve_run') {
    if (!values(['questions', 'asked']).includes(r.state) || (r?.review_until ?? now(1)) > now()) {
      bad('Give people a day to ask questions before approving.')
    }
    if (c.who.id === r.made_by || (c.approver?.id ?? null) === r.made_by) {
      denied('The person who made this run cannot approve it.')
    }
    if (
      await db.value(
        'SELECT 1 FROM question q JOIN pay_line l ON q.pay_line_id=l.id WHERE l.pay_run_id=? AND q.answer IS NULL',
        [id],
      )
    ) {
      bad('Answer the open questions before approval.')
    }
    for (let l of values(lines)) {
      account = await accountFor(db, l.owner_id)
      if (!account) {
        bad('Check the account for ' + decode(l.parts).name + ' first.')
      }
      await c.update('pay_line', l.id, { state: 'approved', account_id: account.id })
    }
    by = c.who.id
    second = c.approver?.id ?? null
    if (isAssistant(c.who, c.via) && second) {
      over = defaults(await db.setting('two_people_over', []), contract('roles').two_people_over)
      if (r.total > over['pay.approve_run']) {
        denied('Two people must approve this run from their own accounts.')
      }
      by = second
      second = null
    }
    return await runSummary(
      db,
      await c.update('pay_run', id, { approved_at: now(), approved_by: by, second_by: second, state: 'approved' }),
    )
  }
  const formats = decode(r.exports)
  if (c.name === 'pay.payout_file') {
    if (
      c.via !== 'page' ||
      c.who.assistant != null ||
      c.who.key != null ||
      c.approver ||
      !!nonempty(c.options.dry_run)
    ) {
      denied('A person must download the payout file from the page.')
    }
    if (r.state !== 'approved') {
      bad('The run needs approval.')
    }
    columns = (await payFormats(db))[i.format]
    rows = [columns]
    for (let l of values(lines)) {
      a = await checkedAccount(db, l)
      if (a.kind + '_csv' !== i.format) {
        continue
      }
      attributes = {
        name: a.name,
        account: db.open(a.number_secret),
        amount: String(Math.trunc(l.amount / 100)) + '.' + String(l.amount % 100).padStart(2, '0'),
        reference: l.id,
      }
      rows.push(values(columns).map((k: any) => attributes[k]))
    }
    if (count(rows) === 1) {
      bad('There are no payments for this type of account.')
    }
    formats.push(i.format)
    await c.update('pay_run', id, { exports: encode(values(unique(formats))) })
    return { rows }
  }
  const state = i.state
  if (!String(i.reference ?? '').trim()) {
    bad('Enter the transfer reference.')
  }
  const changes: Row = { state }
  if (state === 'sent') {
    if (r.state !== 'approved') {
      bad('The run needs approval.')
    }
    for (let l of values(lines)) {
      if (!values(formats).includes((await checkedAccount(db, l)).kind + '_csv')) {
        bad('Download all required files before marking this run as sent.')
      }
    }
    await postMoney(c, r.total, 'Bank', 'Pay due', 'Pay run · ' + i.reference, id)
    changes.sent_at = now()
  } else if (!values(['sent', 'part_back']).includes(r.state)) {
    bad('Record the transfer first.')
  }
  for (let l of values(lines)) {
    if (l.state === 'came_back') {
      changes.state = 'part_back'
      continue
    }
    await c.update('pay_line', l.id, { state, reference: i.reference })
  }
  return await runSummary(db, await c.update('pay_run', id, changes))
}
