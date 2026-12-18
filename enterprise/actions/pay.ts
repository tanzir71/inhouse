import { Context } from '../actions.js'
import { type Row, bad, decode, denied, encode, fields, missing, now } from '../core.js'
import { type Database } from '../database.js'
import { payDate } from '../dates.js'
import { column, defaults, entries, nonempty, titleCase, values } from '../records.js'
import { Rules } from '../rules.js'
import { accountFor, askPay, ledgerActions, paymentDetails, payPeople, rateActions } from './accounts.js'
import { amounts } from './cash.js'
import { liveRates } from './parcels.js'
import { changePayLine, holdPay, payFormats, payHolds, payoutColumns, releasePay, reviewPay } from './payout.js'
import { statementItem, statements } from './statements.js'

export async function pay(c: Context): Promise<any> {
  let scope
  const i = c.input
  const db = c.db
  if (
    c.who.merchant != null &&
    !values(['pay.explain', 'pay.ask_about_line', 'pay.ask_new_account', 'pay.ask_plan']).includes(c.name)
  ) {
    denied()
  }
  if (!(c.who.merchant != null) && !values(['pay.explain', 'pay.ask_about_line']).includes(c.name)) {
    ;[scope] = c.scope('NULL')
    if (scope !== 'TRUE') {
      denied('This payment action requires company-wide access.')
    }
  }
  switch (c.name) {
    case 'pay.match':
    case 'pay.list_statements':
    case 'pay.gaps':
    case 'pay.ignore_gap':
    case 'pay.send_claim':
    case 'pay.answer_claim':
    case 'pay.close_claim':
      return await statements(c)
    case 'pay.rates':
    case 'pay.try_rate':
    case 'pay.draft_rates':
    case 'pay.change_rate':
      return await rateActions(c)
    case 'pay.ledger':
    case 'pay.add_correction':
    case 'pay.close_month':
      return await ledgerActions(c)
    case 'pay.list_people':
      return await payPeople(c)
    case 'pay.change_account':
    case 'pay.ask_new_account':
      return await paymentDetails(c)
    case 'pay.ask_about_line':
    case 'pay.ask_plan':
    case 'pay.answer_question':
      return await askPay(c)
    case 'pay.list_payables':
      return await owedToMerchants(c, null, i?.due_by ?? null, i?.merchant ?? null)
    case 'pay.explain':
      return await explainPay(c)
    case 'pay.list_runs':
      return await payRuns(c)
    case 'pay.make_run':
      return await makePay(c)
    case 'pay.list_holds':
      return await payHolds(c)
    case 'pay.hold_line':
      return await holdPay(c, i)
    case 'pay.release_line':
      return await releasePay(c)
    case 'pay.adjust_line':
    case 'pay.came_back':
      return await changePayLine(c)
    case 'pay.payout_columns':
      return await payoutColumns(c)
    case 'pay.approve_run':
    case 'pay.send_back':
    case 'pay.payout_file':
    case 'pay.mark_run':
      return await reviewPay(c)
    default:
      return denied()
  }
}

export async function merchantWork(
  db: Database,
  from: string | null,
  to: string | null,
  merchant: string | null,
): Promise<any> {
  return await db.all(
    "SELECT p.id,p.merchant_id,p.code,p.their_number,p.recipient,p.status,p.charge,p.rate_version,p.cash,p.paid_first,p.tries,\n        substr(coalesce(p.done_at,p.changed_at,p.made_at),1,10) AS day,m.name,m.owner,m.pays_out,m.plan FROM parcel p JOIN merchant m ON p.merchant_id=m.id\n        WHERE p.status IN ('delivered','returned') AND p.hidden=0 AND (?::text IS NULL OR m.id=?)\n        AND NOT EXISTS(SELECT 1 FROM shop_order so WHERE so.parcel_id=p.id)\n        AND substr(coalesce(p.done_at,p.changed_at,p.made_at),1,10) BETWEEN ? AND ?\n        AND NOT EXISTS(SELECT 1 FROM paid_work w WHERE w.kind='merchant' AND w.source=p.id) ORDER BY day DESC",
    [merchant, merchant, from ?? '0000-01-01', to ?? '9999-12-31'],
  )
}

export function merchantPart(p: Row): Row {
  const collected = p.status === 'delivered' && !p.paid_first ? p.cash : 0
  const back = p.status === 'returned'
  const fee = back ? 14000 : p.charge
  const net = collected - fee
  let cashFee: any = back ? 0 : Rules.pct(collected, 1)
  if (p.plan === 'small_shop') {
    cashFee -= Rules.pct(cashFee, 10)
  }
  if (p.plan === 'large_shop') {
    cashFee -= Rules.pct(cashFee, 20)
  }
  return { collected, fee, net, cashFee, back }
}

export async function owedToMerchants(
  c: Context,
  from: string | null = null,
  to: string | null = null,
  merchant: string | null = null,
): Promise<any> {
  let m
  let a
  let part
  const db = c.db
  const peopleValue: Row = Object.create(null)
  for (let p of values(await merchantWork(db, from, to, merchant))) {
    m = p.merchant_id
    if (!(peopleValue?.[m] != null)) {
      a = await accountFor(db, m)
      peopleValue[m] = {
        id: 'due-' + m,
        merchant: m,
        person: m,
        kind: 'merchant',
        name: p.name,
        owner: p.owner,
        due: p.day,
        frequency: p.pays_out,
        parcels: 0,
        cash: 0,
        fee: 0,
        held: 0,
        sources: [],
        account: a ? a.kind + ' · ' + a.ends : 'Check account',
      }
    }
    part = merchantPart(p)
    peopleValue[m].parcels++
    peopleValue[m].cash += part.collected
    peopleValue[m].fee += part.fee
    ;(peopleValue[m].sources ??= []).push(p.id)
  }
  for (let [id, row] of entries(peopleValue)) {
    row.gross = row.cash - row.fee
    row.held = Math.trunc(
      Number(
        await db.value(
          "SELECT sum(unclear) FROM hold WHERE owner_kind='merchant' AND owner_id=? AND pay_line_id IS NULL AND released_at IS NULL",
          [id],
        ),
      ) || 0,
    )
    row.net = row.gross - row.held
  }
  return values(peopleValue)
}

export async function merchantMoney(c: Context): Promise<any> {
  let part
  let item
  const db = c.db
  const id = c.shopId(c.input.merchant ?? null)
  const lines: any[] = []
  const a = await accountFor(db, id)
  const s: Row = {
    collected: 0,
    delivery_and_weight: 0,
    cash_fee: 0,
    returns: 0,
    return_fee: 14000,
    third_tries: 0,
    third_try_fee: 10000,
    hand_carried: 0,
    hand_carried_fee: 8000,
  }
  s.held = Math.trunc(
    Number(
      await db.value(
        "SELECT sum(unclear) FROM hold WHERE owner_kind='merchant' AND owner_id=? AND pay_line_id IS NULL AND released_at IS NULL",
        [id],
      ),
    ) || 0,
  )
  for (let p of values(await merchantWork(db, null, null, id))) {
    part = merchantPart(p)
    s.collected += part.collected
    s.cash_fee += part.cashFee
    if (part.back) {
      s.returns++
    } else {
      s.delivery_and_weight += part.fee - part.cashFee
    }
    item = defaults(
      defaults(
        { id: p.code, recipient: c.may('parcels.read_names', p) ? p.recipient : 'Customer' },
        fields(p, ['their_number', 'status', 'rate_version']),
      ),
      fields(part, ['collected', 'fee', 'net']),
    )
    if (c.input.order != null && values([p.code, p.their_number]).includes(c.input.order)) {
      return item
    }
    lines.push(item)
  }
  if (c.input.order != null) {
    missing()
  }
  const questions = await db.all(
    'SELECT q.id,p.code AS line,q.message AS text,q.state,q.answer FROM shop_request q LEFT JOIN parcel p ON q.parcel_id=p.id WHERE q.merchant_id=? ORDER BY q.asked_at DESC',
    [id],
  )
  return defaults(defaults(defaults(s, Rules.merchant_statement(s)), { lines, questions }), {
    week: 'Unpaid work',
    next: 'Next approved pay run',
    account: a ? a.kind + ' ending in ' + a.ends : null,
  })
}

export async function riderWork(db: Database, from: string, to: string): Promise<any> {
  let id
  let payValue
  const peopleValue: Row = Object.create(null)
  for (let r of values(
    await db.all(
      "SELECT r.id,r.rider_id,r.km,r.state,p.name,d.per_km,d.per_parcel,h.name AS hub_name,\n        (SELECT count(*) FROM try a JOIN stop s ON a.stop_id=s.id WHERE s.run_id=r.id AND a.result='delivered') AS parcels,\n        (SELECT sum(greatest(0,-g.amount)) FROM cash_gap g WHERE g.run_id=r.id AND g.person_id=r.rider_id AND g.settled_at IS NULL) AS gap\n        FROM run r JOIN rider d ON r.rider_id=d.person_id JOIN person p ON r.rider_id=p.id JOIN place h ON r.hub_id=h.id\n        WHERE r.day BETWEEN ? AND ? AND r.state IN ('back','closed') AND NOT EXISTS(SELECT 1 FROM paid_work w WHERE w.kind='rider' AND w.source=r.id)",
      [from, to],
    ),
  )) {
    id = r.rider_id
    peopleValue[id] ??= defaults(fields(r, ['name', 'hub_name', 'per_parcel', 'per_km']), {
      kind: 'rider',
      person: id,
      parcels: 0,
      km: 0,
      cash_held: 0,
      bonus: 0,
      held: 0,
      sources: [],
    })
    peopleValue[id].parcels += r.parcels
    peopleValue[id].km += r?.km ?? 0
    ;(peopleValue[id].sources ??= []).push(r.id)
    peopleValue[id].cash_held += r.state === 'back' ? (await amounts(db, r.id)).cash_due : (r?.gap ?? 0)
  }
  for (let r of values(peopleValue)) {
    payValue = Rules.rider_pay(r)
    r.fuel = payValue.fuel
    r.gross = payValue.to_pay
    r.held = Math.trunc(
      Number(
        await db.value(
          "SELECT sum(unclear) FROM hold WHERE owner_kind='rider' AND owner_id=? AND pay_line_id IS NULL AND released_at IS NULL",
          [r.person],
        ),
      ) || 0,
    )
    r.net = r.gross - r.held
  }
  return values(peopleValue)
}

export async function makePay(c: Context, released: Row | null = null): Promise<any> {
  let r
  let line
  const db = c.db
  const i = c.input
  const from = released ? await payDate(db) : i.from
  const to = released ? from : i.to
  const kind = released ? released.kind + 's' : i.kind
  if (from > to) {
    bad('Choose an end date on or after the start date.')
  }
  let rows: any = released
    ? [released]
    : kind === 'merchants'
      ? await owedToMerchants(c, from, to)
      : kind === 'riders'
        ? await riderWork(db, from, to)
        : kind === 'partners'
          ? values(
              await db.all(
                "SELECT * FROM partner_due p WHERE due_on BETWEEN ? AND ? AND NOT EXISTS(SELECT 1 FROM paid_work w WHERE w.kind='partner' AND w.source=p.id)",
                [from, to],
              ),
            ).map((r: any) => ({
              kind: 'partner',
              person: r.owner_id,
              name: r.name,
              gross: r.amount,
              net: r.amount,
              held: 0,
              sources: [r.id],
            }))
          : bad('Choose a valid option.')
  rows = values(rows).filter((r: any) => r.gross > 0 && r.net >= 0)
  if (!nonempty(rows)) {
    bad('There is no unpaid work for these dates.')
  }
  r = await c.add('pay_run', {
    kind,
    from_on: from,
    to_on: to,
    state: 'questions',
    made_by: c.who.id,
    made_at: now(),
    total: values(column(rows, 'net')).reduce((sum: number, item) => sum + Number(item), 0),
    rate_version: (await liveRates(db)).version,
    review_until: now(86400),
  })
  for (let row of values(rows)) {
    line = await c.add('pay_line', {
      pay_run_id: r.id,
      owner_kind: row.kind,
      owner_id: row.person,
      amount: row.net,
      parts: encode(row),
      state: row.net ? 'ready' : 'held',
    })
    for (let source of values(row?.sources ?? [])) {
      await c.add('paid_work', { line_id: line.id, kind: row.kind, source })
    }
    if (!released) {
      for (let h of values(
        await db.all(
          'SELECT id FROM hold WHERE owner_id=? AND owner_kind=? AND pay_line_id IS NULL AND released_at IS NULL',
          [row.person, row.kind],
        ),
      )) {
        await c.update('hold', h.id, { pay_line_id: line.id })
      }
    }
  }
  return await runSummary(db, r)
}

export async function runSummary(db: Database, r: Row): Promise<any> {
  return defaults(
    fields(r, ['id', 'kind', 'total', 'made_by', 'version', 'reason', 'review_until', 'approved_by', 'second_by']),
    {
      state: r.state === 'questions' && r.review_until <= now() ? 'review' : r.state,
      from: r.from_on,
      to: r.to_on,
      sent: r.sent_at,
      title: titleCase(r.kind) + ' · ' + r.from_on + ' to ' + r.to_on,
      maker: (await db.row('person', r.made_by))?.name ?? 'Staff',
      approved: r.approved_by ? ((await db.row('person', r.approved_by))?.name ?? 'Staff') : null,
      count: Math.trunc(Number(await db.value('SELECT count(*) FROM pay_line WHERE pay_run_id=?', [r.id])) || 0),
    },
  )
}

export async function payRuns(c: Context): Promise<any> {
  const db = c.db
  const i = c.input
  const out: any[] = []
  for (let r of values(await db.all('SELECT * FROM pay_run ORDER BY rowid DESC'))) {
    if (
      (i?.kind != null && r.kind !== i.kind) ||
      (i?.year != null && Math.trunc(Number(String(r.from_on).slice(0, 0 + 4)) || 0) !== i.year) ||
      (i?.state != null && (i.state === 'paid') !== (r.state === 'arrived'))
    ) {
      continue
    }
    out.push(await runSummary(db, r))
  }
  return out
}

export function payLineView(l: Row): any {
  const row = decode(l.parts)
  delete row.sources
  return defaults(
    { id: l.id, run: l.pay_run_id, state: l.state, version: l.version, net: l.amount, why: l.changed_by_hand },
    row,
  )
}

export async function explainPay(c: Context): Promise<any> {
  let scope
  let r
  const db = c.db
  const i = c.input
  if (c.who.merchant != null && !(i?.run != null)) {
    return await merchantMoney(c)
  }
  ;[scope] = c.scope('NULL')
  const all = scope === 'TRUE' && !(c.who.merchant != null)
  if (i?.order != null && all) {
    if (!c.may('pay.gaps')) {
      denied()
    }
    return statementItem(
      (await db.one('SELECT * FROM statement_line WHERE order_no=? ORDER BY rowid DESC LIMIT 1', [i.order])) ??
        missing(),
    )
  }
  if (!(i?.run != null) && all) {
    return await owedToMerchants(c, null, null, i?.merchant ?? null)
  }
  const rows: any[] = []
  const questions: any[] = []
  for (let l of values(
    await db.all(
      'SELECT * FROM pay_line WHERE (?::text IS NULL OR pay_run_id=?) AND (?::text IS NULL OR owner_id=?) ORDER BY rowid DESC',
      [i?.run ?? null, i?.run ?? null, i?.person ?? i?.merchant ?? null, i?.person ?? i?.merchant ?? null],
    ),
  )) {
    if (
      !all &&
      (l.owner_id !== (c.who.merchant ?? c.who.id) || (c.who.merchant != null) !== (l.owner_kind === 'merchant'))
    ) {
      continue
    }
    rows.push(payLineView(l))
    for (let q of values(
      await db.all(
        "SELECT id,text,answer,CASE WHEN answer IS NULL THEN 'open' ELSE 'answered' END AS state FROM question WHERE pay_line_id=?",
        [l.id],
      ),
    )) {
      questions.push(q)
    }
    if (l.owner_kind === 'merchant') {
      for (let q of values(
        await db.all(
          "SELECT id,message AS text,state,answer FROM shop_request WHERE merchant_id=? AND kind<>'account'",
          [l.owner_id],
        ),
      )) {
        questions.push(q)
      }
    }
  }
  if (!all) {
    return { lines: rows, questions }
  }
  r = (await db.row('pay_run', i.run)) ?? missing()
  return defaults(await runSummary(db, r), { lines: rows, questions, formats: await payFormats(db) })
}
