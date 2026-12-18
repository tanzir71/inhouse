import { sequential } from '../records.js'
import { type Row, encode, decode, now, bad, missing, denied, fields } from '../core.js'
import { type Database } from '../database.js'
import { personnel, within, phone } from '../access.js'
import { Context } from '../actions.js'
import { dateString, timestamp } from '../dates.js'
import { privateFile } from '../files.js'
import { code, queueNotice, makeLink } from '../sessions.js'
import { nonempty, count, values, defaults } from '../records.js'
import { checks } from './checks.js'
import { history } from './parcels.js'
import { holdPay } from './payout.js'

export async function caseOverview(db: Database, r: Row): Promise<any> {
  const person = r.about_kind === 'person' ? r.about_id : null
  const name = person ? await db.value('SELECT name FROM person WHERE id=?', [person]) : r.about_id
  const owner = await db.value('SELECT name FROM person WHERE id=?', [r.owner_id])
  const decided = r.decided_by ? await db.value('SELECT name FROM person WHERE id=?', [r.decided_by]) : null
  return defaults(
    {
      id: r.code,
      rule: r.rule_id,
      title: await db.value('SELECT name FROM rule WHERE id=?', [r.rule_id]),
      owner: owner ? owner : 'Reviewer',
      state: r.state === 'decided' ? 'decided' : 'open',
      name: name ? name : 'Former team member',
      flagged_person: person,
      times: count(decode(r.rows)),
      place: await db.value('SELECT name FROM place WHERE id=?', [r.place_id]),
      answered: nonempty(r.reply_at),
      decided_by: decided,
      deadline: r.told_at ? dateString('Y-m-d\\TH:i:s\\Z', timestamp(r.told_at) + 172800) : null,
    },
    fields(r, ['version', 'amount', 'opened_at', 'told_at', 'decided_at', 'result', 'why', 'escalated_at']),
  )
}

export async function casePayment(db: Database, r: Row): Promise<any | null> {
  if (r.about_kind !== 'person') {
    return null
  }
  return await db.one(
    "SELECT l.id,l.amount FROM pay_line l JOIN pay_run b ON l.pay_run_id=b.id\n        WHERE l.owner_kind='rider' AND l.owner_id=? AND b.state IN ('draft','questions','asked','approved') AND l.amount>0\n        AND l.state IN ('ready','approved','held') ORDER BY b.to_on DESC LIMIT 1",
    [r.about_id],
  )
}

export async function askForReply(c: Context, r: Row, text: string | null = null): Promise<Row> {
  let url
  const db = c.db
  if (r.state === 'decided' || r.about_kind !== 'person') {
    bad('Choose an open case with a person attached.')
  }
  const p = await personnel(db, r.about_id)
  text = String(text ?? '').trim()
    ? String(text ?? '').trim()
    : count(decode(r.rows)) + ' records matched this check. Please review the details and tell us what happened.'
  if (String(text ?? '').length > 2000) {
    bad('Use a short question.')
  }
  await db.sql("UPDATE link SET revoked_at=? WHERE kind='answer' AND about_id=?", [now(), r.id])
  const link = await makeLink(db, 'answer', r.id, p.id, 172800)
  const until = now(172800)
  const hist = decode(r.history)
  hist.push({ at: now(), text, person: c.who.name })
  await c.update('case_', r.id, {
    question: text,
    history: encode(hist),
    told_at: now(),
    state: 'asked',
    escalated_at: null,
  })
  if ((url = await db.setting('public_url')) && p.phone) {
    await queueNotice(
      db,
      p.phone,
      'Please review case ' +
        r.code +
        ' and give your side within two days. ' +
        String(url).replace(/\/+$/, '') +
        '/#/q/' +
        link,
      'case',
    )
  }
  return { link, until }
}

export async function checkAnswer(c: Context): Promise<Row> {
  let view
  let evidence
  const db = c.db
  const i = c.input
  const link = c.who.link ?? missing()
  if (link.kind !== 'answer') {
    missing()
  }
  const r = (await db.row('case_', link.about_id)) ?? missing()
  c.guard(r)
  if (r.about_kind !== 'person' || r.about_id !== c.who.id) {
    missing()
  }
  if (c.name === 'checks.open_question') {
    view = await caseOverview(db, r)
    evidence = values(decode(r.rows)).map((e: any) => fields(e, ['ref', 'day', 'distance', 'status']))
    return defaults(
      defaults(fields(view, ['id', 'state', 'deadline', 'owner', 'why']), {
        question: r.question,
        reply: link.used_at ? r.reply : null,
      }),
      { evidence },
    )
  }
  if (r.state !== 'asked' || link.used_at) {
    bad('This question has already been answered or closed.')
  }
  if (!String(i.text ?? '').trim() || String(i.text ?? '').length > 8000) {
    bad('Write an answer up to 8,000 bytes.')
  }
  if (i?.photo != null) {
    await privateFile(db, c.who, i.photo, 'answer')
  }
  const historyValue = decode(r.history)
  historyValue.push({ at: now(), person: c.who.name, text: String(i.text ?? '').trim() })
  await c.update('case_', r.id, {
    reply: String(i.text ?? '').trim(),
    reply_at: now(),
    reason: i?.reason ?? null,
    photo_id: i?.photo ?? null,
    history: encode(historyValue),
    state: 'open',
  })
  await db.update('link', link.token_hash, { used_at: now() }, 'token_hash')
  return { id: r.code }
}

export async function reviewCase(c: Context): Promise<Row> {
  let scope
  let args
  let where
  let rows
  let r
  let past
  let held
  let payment
  let why
  let h
  let contact
  let phoneValue
  const db = c.db
  const i = c.input
  ;[scope, args] = c.scope('place_id', null, null, 'owner_id')
  if (c.name === 'checks.list_cases') {
    where =
      (i?.state ?? '') === 'open'
        ? "state<>'decided'"
        : (i?.state ?? '') === 'decided'
          ? "state='decided'"
          : 'TRUE'
    rows = await db.all(
      `SELECT * FROM case_ WHERE (${scope}) AND ${where} AND amount>=? AND (?::text IS NULL OR rule_id=?) ORDER BY opened_at DESC,id DESC LIMIT 10000`,
      [...args, i.over, i?.check ?? null, i?.check ?? null],
    )
    return await sequential(values(rows), async (r: any) => await caseOverview(db, r))
  }
  r = (await db.one('SELECT * FROM case_ WHERE code=? OR id=?', [i.case, i.case])) ?? missing()
  c.guard(r, i?.amount ?? 0)
  c.version(r)
  if (c.name === 'checks.get_case') {
    past = await db.all(
      `SELECT * FROM case_ WHERE (${scope}) AND rule_id=? AND id<>? AND state='decided' ORDER BY decided_at DESC LIMIT 4`,
      [...args, r.rule_id, r.id],
    )
    held = Math.trunc(
      Number(
        await db.value('SELECT coalesce(sum(unclear),0) FROM hold WHERE case_id=? AND released_at IS NULL', [
          r.id,
        ]),
      ) || 0,
    )
    return defaults(
      defaults(
        await caseOverview(db, r),
        fields(r, ['reply', 'reply_at', 'question', 'reason', 'summary', 'summary_by']),
      ),
      {
        alternatives: decode(r.could_be),
        evidence: decode(r.rows),
        history: decode(r.history),
        held,
        available: (await casePayment(db, r))?.amount ?? 0,
        photo: r.photo_id,
        priorCases: await sequential(values(past), async (p: any) => await caseOverview(db, p)),
      },
    )
  }
  if (c.name === 'checks.tell_person') {
    return await askForReply(c, r, i?.text ?? null)
  }
  if (r.about_id === c.who.id) {
    denied('Another person must decide this case.')
  }
  const again = c.name === 'checks.reopen'
  if ((r.state === 'decided') !== again) {
    bad('The case has already changed.')
  }
  if (c.name === 'checks.hold_pay') {
    payment = (await casePayment(db, r)) ?? bad('There is no open payment to hold.')
    held = Math.trunc(
      Number(
        await db.value('SELECT coalesce(sum(unclear),0) FROM hold WHERE case_id=? AND released_at IS NULL', [
          r.id,
        ]),
      ) || 0,
    )
    if (held + i.amount > r.amount) {
      bad('Only hold the amount still in question.')
    }
    why =
      'Case ' +
      r.code +
      '. ' +
      (String(c.options.why ?? '').trim() ? String(c.options.why ?? '').trim() : 'The records are being reviewed.')
    h = await holdPay(c, { line: payment.id, case: r.id, amount: i.amount, until: i.until, why })
    contact = await askForReply(
      c,
      r,
      why + ' The payment is on hold until ' + i.until + '. Please give your side.',
    )
    return defaults({ id: h.id }, contact)
  }
  if (!String(i.why ?? '').trim()) {
    bad('Explain this decision.')
  }
  const historyValue = decode(r.history)
  historyValue.push({
    person: c.who.name,
    at: now(),
    text: String(i.why ?? '').trim(),
    result: i?.result ?? 'reopened',
  })
  const attributes = again
    ? { state: 'open', reopened_from: r.id, result: null, why: null, decided_at: null, decided_by: null }
    : {
        state: 'decided',
        result: i.result,
        why: String(i.why ?? '').trim(),
        decided_at: now(),
        decided_by: c.who.id,
      }
  if (!again && i.tell_person && r.about_kind === 'person') {
    phoneValue = await db.value("SELECT phone FROM person WHERE id=? AND state='active'", [r.about_id])
    if (phoneValue) {
      await queueNotice(
        db,
        phoneValue,
        'Case ' + r.code + ' was decided. ' + i.why + ' Contact the reviewer if you disagree.',
        'decision',
      )
    }
  }
  return await caseOverview(
    db,
    await c.update('case_', r.id, defaults(attributes, { history: encode(historyValue) })),
  )
}
