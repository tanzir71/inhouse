import { can, insist, isAssistant, personnel, validate } from '../access.js'
import { act, Context } from '../actions.js'
import { journal } from '../audit.js'
import { type Row, bad, catalog, decode, denied, encode, fields, missing, now, uid } from '../core.js'
import { type Database, company, identifier } from '../database.js'
import { dateString, localDate, payDate, shiftDate, timestamp } from '../dates.js'
import { privateFile, sheetRows, transfer } from '../files.js'
import { CHECK_FIELDS, CHECK_OPS, compileCheck, runBoundedQuery } from '../query.js'
import {
  count,
  defaults,
  entries,
  nonempty,
  numeric,
  roundMoney,
  sequential,
  unique,
  values,
} from '../records.js'
import { Rules } from '../rules.js'
import { queueNotice } from '../sessions.js'
import { askForReply, checkAnswer, reviewCase } from './cases.js'

export async function checks(c: Context): Promise<any> {
  // Source files and grouped rule results cover the company. Case reads
  // are scoped separately by place, owner or the supplied question link.
  if (c.action.places === 'all' && c.scope('NULL')[0] !== 'TRUE') denied()
  switch (c.name) {
    case 'checks.list_files':
    case 'checks.add_file':
      return await checkSources(c)
    case 'checks.list_rules':
    case 'checks.draft_rule':
    case 'checks.turn_on':
    case 'checks.turn_off':
    case 'checks.run_now':
    case 'checks.test_rule':
    case 'checks.accuracy':
      return await checkRules(c)
    case 'checks.open_question':
    case 'checks.answer':
      return await checkAnswer(c)
    case 'checks.list_cases':
    case 'checks.get_case':
    case 'checks.tell_person':
    case 'checks.decide':
    case 'checks.reopen':
    case 'checks.hold_pay':
      return await reviewCase(c)
    default:
      return denied()
  }
}

export async function checkSources(c: Context): Promise<Row> {
  let out
  let columns
  let due
  let s
  let line
  let v
  const db = c.db
  const i = c.input
  if (c.name === 'checks.list_files') {
    out = []
    for (let [id, table] of entries({ parcels: 'try', visits: 'visit', pay: 'pay_line', plan: 'stock_move' })) {
      columns = ['day', 'ref', 'subject', 'amount', 'status', 'place']
      if (values(['visits', 'parcels']).includes(id)) {
        columns.push('accuracy', 'distance')
      }
      out.push({
        id,
        name: id,
        kind: 'table',
        count: Math.trunc(Number(await db.value('SELECT count(*) FROM ' + identifier(table))) || 0),
        columns,
        state: 'Live',
      })
    }
    for (let s of values(await db.all('SELECT * FROM source WHERE kind=? ORDER BY fresh_at', ['file']))) {
      due = ({ daily: 86400, weekly: 604800 } as Record<string, number>)[s.refresh] ?? null
      out.push(
        defaults(fields(s, ['id', 'name', 'kind', 'refresh']), {
          last: s.fresh_at,
          count: s.rows,
          columns: decode(s.columns),
          hidden: count(decode(s.hidden)),
          state: due && s.fresh_at < now(-due) ? 'Update due' : 'Added',
        }),
      )
    }
    return out
  }
  const rows = await sheetRows(await privateFile(db, c.who, i.file, 'checks'))
  if (count(rows) < 2 || count(rows) > 10001 || !String(i.name ?? '').trim()) {
    bad('Name the file and include headings and up to 10,000 rows.')
  }
  const headers = values(rows.shift()).map((s: string) => s.toLowerCase())
  // Retain physical column positions so an ignored column never shifts
  // private cells into a visible field farther along the row.
  const visibleColumns = headers.map((key, index) => ({ key, index })).filter(({ key: item }) =>
    values(['day', 'ref', 'subject', 'amount', 'status', 'place', 'accuracy', 'distance']).includes(item),
  )
  const keys = visibleColumns.map(c => c.key)
  if (
    nonempty(values(['subject', 'day']).filter((item) => !values(keys).includes(item))) ||
    count(keys) !== count(unique(keys))
  ) {
    bad('Include day and subject. Use each heading once.')
  }
  s = await c.add('source', {
    name: String(i.name ?? '').trim(),
    kind: 'file',
    columns: encode(values(keys)),
    hidden: encode(headers.flatMap((key, n) => keys.includes(key) ? [] : [n])),
    rows: count(rows),
    fresh_at: now(),
    refresh: i.refresh,
  })
  const batch: Row[] = []
  for (let [index, attributes] of rows.entries()) {
    line = Object.create(null)
    for (const { index: n, key } of visibleColumns) {
      v = attributes?.[n] ?? ''
      if (String(v ?? '').length > 400) {
        bad('Use shorter references and labels.')
      }
      if (key === 'ref' && !v) v = 'Line ' + (index + 2)
      if (key === 'day') {
        validate({ type: 'string', format: 'date' }, v, 'day')
      }
      if (key === 'amount') {
        v = Rules.cents(v ? v : '0')
      }
      if (values(['accuracy', 'distance']).includes(key)) {
        if (v !== '' && (!numeric(v) || !Number.isFinite(Number(v)))) {
          bad('Enter metres as a number.')
        }
        v = v === '' ? null : Number(v)
      }
      line[key] = v
    }
    if (!String(line.subject ?? '').trim()) {
      bad('Enter a subject on line ' + (index + 2) + '.')
    }
    batch.push({ id: uid(), source_id: s.id, ref: 'Line ' + (index + 2), amount: 0, ...line })
    if (batch.length === 250 || index === rows.length - 1) {
      await db.sql(
        `INSERT INTO check_entry (id,source_id,day,subject,ref,amount,status,place,distance,accuracy)
         SELECT id,source_id,day,subject,ref,amount,status,place,distance,accuracy
         FROM jsonb_populate_recordset(NULL::check_entry, ?::jsonb)`, [encode(batch)],
      )
      batch.length = 0
    }
  }
  return fields(s, ['id', 'name', 'rows'])
}

export async function checkStats(db: Database, id: string, weeks: number): Promise<any> {
  let cleared
  let j
  const start = await payDate(db, 1 - 7 * weeks)
  const trend: any[] = []
  let confirmed: any = (cleared = 0)
  const reasons: any[] = []
  for (j = 0; j < weeks; j++) {
    trend.push({ start: dateString('Y-m-d', timestamp(start) + 604800 * j), confirmed: 0, cleared: 0 })
  }
  const waiting = Math.trunc(
    Number(await db.value("SELECT count(*) FROM case_ WHERE rule_id=? AND state<>'decided'", [id])) || 0,
  )
  for (let r of values(
    await db.all(
      "SELECT decided_at,result,why FROM case_ WHERE rule_id=? AND state='decided' AND result IN ('cleared','confirmed') AND decided_at>=? ORDER BY decided_at DESC",
      [id, start],
    ),
  )) {
    j = Math.min(weeks - 1, Math.max(0, Math.trunc((timestamp(r.decided_at) - timestamp(start)) / 604800)))
    trend[j][r.result]++
    if (r.result === 'confirmed') {
      confirmed++
    } else {
      cleared++
      if (count(reasons) < 12) {
        reasons.push(r.why)
      }
    }
  }
  const weak = weeks >= 4 && !nonempty(values(trend.slice(-4)).filter((w: any) => w.confirmed >= w.cleared))
  const percent =
    confirmed + cleared ? Math.trunc(Number(roundMoney((100 * confirmed) / (confirmed + cleared))) || 0) : null
  return defaults(
    {
      confirmed,
      cleared,
      percent,
      weak,
      trend,
      waiting,
      reasons,
    },
    { hours: 0, kept: 0 },
  )
}

export async function ruleDetails(db: Database, r: Row): Promise<any> {
  const lastValue = await db.one(
    "SELECT at,found FROM rule_run WHERE rule_id=? AND kind='real' ORDER BY at DESC LIMIT 1",
    [r.id],
  )
  return defaults(
    defaults(fields(r, ['id', 'name', 'state', 'opens_for', 'version', 'query', 'made_by']), decode(r.steps)),
    {
      when: decode(r.when_, null),
      tell_person: nonempty(r.tell_person),
      error: r.last_error,
      last: lastValue?.at ?? null,
      found: lastValue?.found ?? null,
      owner: (await db.value('SELECT name FROM person WHERE id=?', [r.opens_for ? r.opens_for : r.made_by]))
        ? await db.value('SELECT name FROM person WHERE id=?', [r.opens_for ? r.opens_for : r.made_by])
        : 'Unassigned',
      stats: await checkStats(db, r.id, 12),
    },
  )
}

export async function checkSchedule(db: Database, schedule: Row): Promise<string> {
  const kind = schedule?.kind ?? ''
  if (!values(['daily', 'hourly', 'weekly']).includes(kind)) {
    bad('Choose how often this check runs.')
  }
  const time = validate({ type: 'string', format: 'time' }, schedule?.time ?? null, 'time')
  const clock = localDate('now', (await company(db)).zone)
  let at: any = clock.set({
    hour:
      kind === 'hourly'
        ? Math.trunc(Number(clock.toFormat('HH')) || 0)
        : Math.trunc(Number(String(time).slice(0, 0 + 2)) || 0),
    minute: Math.trunc(Number(String(time).slice(3, 3 + 2)) || 0),
    second: 0,
    millisecond: 0,
  })
  if (kind === 'weekly' && clock.toFormat('c') !== '1') {
    at = shiftDate(at, 'next Monday').set({
      hour: Math.trunc(Number(String(time).slice(0, 0 + 2)) || 0),
      minute: Math.trunc(Number(String(time).slice(3, 3 + 2)) || 0),
      second: 0,
      millisecond: 0,
    })
  }
  if (at <= clock) {
    at = shiftDate(
      at,
      kind === 'weekly'
        ? '+1 week'
        : kind === 'daily'
          ? '+1 day'
          : kind === 'hourly'
            ? '+1 hour'
            : bad('Choose a valid option.'),
    )
  }
  return dateString('Y-m-d\\TH:i:s\\Z', at.toUnixInteger())
}

export async function draftCheck(c: Context): Promise<any> {
  let url
  let headers
  let key
  let reply
  let r
  const db = c.db
  const i = c.input
  const name = String(i?.catch ?? '').trim()
  if (!name || String(name ?? '').length > 600) {
    bad('Give the check a short name.')
  }
  if (!nonempty(i?.steps)) {
    url = process.env['INHOUSE_CHECK_MODEL']
      ? process.env['INHOUSE_CHECK_MODEL']
      : bad('Choose steps by hand or connect a model on the server.')
    if (isAssistant(c.who, c.via) || !!nonempty(c.options.dry_run)) {
      denied()
    }
    headers = []
    key = process.env['INHOUSE_CHECK_MODEL_TOKEN']
    if (key && !new RegExp('[\\r\\n]', '').test(key)) {
      headers.push('Authorization: Bearer ' + key)
    }
    reply = await transfer(
      url,
      encode({
        request: name,
        look_at: i?.look_at ?? 'parcels',
        fields: CHECK_FIELDS,
        operators: CHECK_OPS,
        example: [
          { field: 'distance', op: 'gt', value: 500 },
          { group: 'subject', minimum: 3, order: 'amount' },
        ],
      }),
      headers,
      16384,
    )
    if (reply.status !== 200) {
      bad('The model was unavailable. Choose the steps by hand.')
    }
    try {
      i.steps = decode(reply.body)?.steps ?? []
    } catch {
      bad('The model did not return steps.')
    }
  }
  const spec = compileCheck(i)
  if (spec?.end?.source != null) {
    ;(await db.row('source', spec.end.source)) ?? missing()
  }
  r = await c.add('rule', {
    name,
    says: name,
    steps: encode(fields(spec, ['steps', 'look_at', 'last_days'])),
    query: spec.query,
    state: 'draft',
    read_by: c.who.id,
    made_by: c.who.id,
  })
  return await ruleDetails(db, r)
}

export async function checkRules(c: Context): Promise<any> {
  let rows
  let r
  let owner
  let when
  let saved
  let place
  let caseValue
  let contact
  const db = c.db
  const i = c.input
  if (c.name === 'checks.list_rules') {
    rows = await db.all('SELECT * FROM rule WHERE ?::text IS NULL OR state=? ORDER BY id DESC', [
      i?.state ?? null,
      i?.state ?? null,
    ])
    return await sequential(values(rows), async (r: any) => await ruleDetails(db, r))
  }
  if (c.name === 'checks.draft_rule') {
    return await draftCheck(c)
  }
  r = (await db.row('rule', i.rule)) ?? missing()
  c.guard(r)
  c.version(r)
  if (c.name === 'checks.accuracy') {
    return await checkStats(db, r.id, i.weeks)
  }
  if (c.name === 'checks.turn_on') {
    owner = await personnel(db, i.opens_for)
    insist(can(owner, catalog()['checks.get_case']))
    compileCheck(decode(r.steps))
    when = fields(i.when, ['kind', 'time'])
    saved = await c.update('rule', r.id, {
      state: 'on',
      when_: encode(when),
      opens_for: owner.id,
      tell_person: Math.trunc(Number(i.tell_person) || 0),
      approved_by: c.who.id,
      last_error: null,
      next_at: await checkSchedule(db, when),
    })
    return await ruleDetails(db, saved)
  }
  if (c.name === 'checks.turn_off') {
    if (!String(i.why ?? '').trim()) {
      bad('Give a reason for stopping the check.')
    }
    c.says = 'Stopped ' + r.name + '. ' + i.why
    return await ruleDetails(db, await c.update('rule', r.id, { state: 'off', next_at: null }))
  }
  const live = c.name === 'checks.run_now'
  const spec = decode(r.steps)
  if (live) {
    if (r.state !== 'on') {
      bad('Turn on this check first.')
    }
    owner = await personnel(db, r.opens_for)
    const approver = await personnel(db, r.approved_by)
    insist(can(approver, catalog()['checks.turn_on']))
    if (!approver.grants?.some((g: Row) => g.scope === 'all' && g.can.includes(catalog()['checks.turn_on'].needs)))
      denied('This check needs a current company-wide approver.')
  }
  const result = await runBoundedQuery(
    db,
    spec,
    live ? await payDate(db, 1 - spec.last_days) : i.from,
    live ? await payDate(db) : i.to,
  )
  const run = await c.add('rule_run', {
    rule_id: r.id,
    version: r.version,
    at: now(),
    kind: live ? 'real' : 'test',
    rows_read: result.read,
    found: count(result.matches),
    ms: result.ms,
  })
  const opened: any[] = []
  const people = new Map((await db.all('SELECT id,name FROM person WHERE id=ANY(?::text[])',
    [result.matches.flatMap(m => m.person ? [m.person] : [])])).map(p => [p.id, p.name]))
  const cleared = new Set((await db.all(
    "SELECT DISTINCT about_id FROM case_ WHERE rule_id=? AND result='cleared' AND about_id=ANY(?::text[])",
    [r.id, result.matches.map(m => m.subject)],
  )).map(row => row.about_id))
  for (let m of result.matches) {
    if (m.person) m.name = people.get(m.person) ?? m.subject
    m.cleared = cleared.has(m.subject)
    if (!live || !owner) {
      continue
    }
    rows = encode(m.evidence)
    if (
      await db.value("SELECT 1 FROM case_ WHERE rule_id=? AND about_id=? AND (state<>'decided' OR rows=?)", [
        r.id,
        m.subject,
        rows,
      ])
    ) {
      continue
    }
    if (count(opened) >= 500) {
      bad('Over 500 cases in one run. Narrow the check first.')
    }
    place = m.place_id ? m.place_id : await db.setting('default_place')
    insist(can(owner, catalog()['checks.get_case'], { place_id: place, owner_id: owner.id }))
    caseValue = await c.add('case_', {
      code: String((await db.serial('case', 1001)) ?? ''),
      rule_id: r.id,
      run_id: run.id,
      about_id: m.subject,
      about_kind: m.person ? 'person' : 'record',
      amount: Math.max(0, m.amount),
      place_id: place,
      rows,
      owner_id: owner.id,
      opened_at: now(),
      state: 'open',
      could_be: encode(
        spec.look_at === 'parcels'
          ? ['A late update after a phone lost power', 'A changed meeting point or weak location reading']
          : ['A duplicate entry or a late update', 'A change agreed with a supervisor'],
      ),
    })
    contact = []
    if (
      m.person &&
      r.tell_person &&
      (await db.value("SELECT 1 FROM person WHERE id=? AND state='active'", [m.person]))
    ) {
      contact = await askForReply(c, caseValue)
    }
    opened.push(defaults({ id: caseValue.code, name: m.name }, contact))
  }

  return defaults(result, { opened })
}

export async function scheduledChecks(db: Database, id: string): Promise<void> {
  // Use the same lock as a manual run before claiming a due rule.
  if (!await db.tryLock('rule:' + id)) return
  const rule = await db.one("SELECT * FROM rule WHERE id=? AND state='on' AND next_at<=? FOR UPDATE SKIP LOCKED", [id,now()])
  if (!rule) return
  const next = await checkSchedule(db, decode(rule.when_))
  if (
    !(
      await db.sql("UPDATE rule SET next_at=? WHERE id=? AND state='on' AND next_at=? AND version=?", [
        next,
        rule.id,
        rule.next_at,
        rule.version,
      ])
    ).rowCount
  ) {
    return
  }
  const reply = await act(
    db,
    'checks.run_now',
    { rule: rule.id },
    { internal_person: rule.made_by },
    { via: 'system' },
  )
  if (!reply.ok) {
    await db.update('rule', rule.id, {
      state: 'stopped',
      last_error: reply.say,
      next_at: null,
      version: rule.version + 1,
    })
    await db.add('rule_run', {
      id: uid(),
      rule_id: rule.id,
      version: rule.version,
      at: now(),
      kind: 'real',
      error: reply.say,
    })
    const phoneValue = await db.value("SELECT phone FROM person WHERE id=? AND state='active'", [rule.opens_for])
    if (phoneValue) {
      await queueNotice(
        db,
        phoneValue,
        'A scheduled check stopped. Open Checks to review it.',
        'check_stopped',
      )
    }
  }
}

export async function escalateCases(db: Database): Promise<void> {
  await db.atomic(async () => {
    for (let r of values(
      await db.all(
        "SELECT c.id,c.code,p.phone FROM case_ c JOIN person p ON p.id=c.owner_id WHERE c.state='asked' AND c.told_at<=? AND c.reply_at IS NULL AND c.escalated_at IS NULL AND p.state='active' ORDER BY c.told_at LIMIT 100 FOR UPDATE OF c SKIP LOCKED",
        [now(-172800)],
      ),
    )) {
      if (r.phone) {
        await queueNotice(
          db,
          r.phone,
          'No reply to case ' + r.code + ' after two days. Please review it.',
          'case_reminder',
        )
      }
      await db.update('case_', r.id, { escalated_at: now() })
      await journal(
        db,
        { name: 'System' },
        'system.escalate',
        { ok: true },
        { via: 'system' },
        [],
        'Sent case ' + r.code + ' to its reviewer after two days without an answer',
      )
    }
  })
}
