import { validate } from './access.js'
import { type Row, bad } from './core.js'
import type { Database } from './database.js'

export const CHECK_FIELDS = ['status', 'amount', 'distance', 'accuracy', 'place', 'ref', 'subject', 'moved']
export const CHECK_OPS: Record<string, string> = { eq: '=', ne: '<>', gt: '>', lt: '<', ge: '>=', le: '<=' }
const projections: Record<string, string> = {
  parcels:
    'SELECT substr(a.at,1,10) AS day,p.code AS ref,r.rider_id AS subject,r.rider_id AS person,h.name AS place,h.id AS place_id,a.result AS status, p.cash AS amount,a.metres_away AS distance,a.accuracy_m AS accuracy,0::bigint AS moved FROM try a JOIN parcel p ON a.parcel_id=p.id JOIN stop s ON a.stop_id=s.id JOIN run r ON s.run_id=r.id JOIN place h ON h.id=r.hub_id WHERE a.at>=:start AND a.at<:end AND p.hidden=0',
  visits:
    'SELECT v.planned_on AS day,v.id AS ref,v.person_id AS subject,v.person_id AS person,h.name AS place,h.id AS place_id,v.state AS status, 0::bigint AS amount,v.metres_away AS distance,v.accuracy_m AS accuracy,0::bigint AS moved FROM visit v LEFT JOIN route r ON v.route_id=r.id LEFT JOIN place h ON h.id=r.place_id WHERE v.planned_on>=:start AND v.planned_on<:end',
  pay: "SELECT b.to_on AS day,l.id AS ref,l.owner_id AS subject,CASE WHEN l.owner_kind='rider' THEN l.owner_id END AS person,h.name AS place,h.id AS place_id,l.state AS status, l.amount AS amount,NULL::float8 AS distance,NULL::float8 AS accuracy,0::bigint AS moved FROM pay_run b JOIN pay_line l ON l.pay_run_id=b.id LEFT JOIN rider r ON r.person_id=l.owner_id LEFT JOIN place h ON h.id=r.hub_id WHERE b.to_on>=:start AND b.to_on<:end",
  plan: 'SELECT substr(m.at,1,10) AS day,m.id AS ref,i.code AS subject,NULL AS person,h.name AS place,h.id AS place_id,m.kind AS status, m.cases*i.cost AS amount,NULL::float8 AS distance,NULL::float8 AS accuracy,0::bigint AS moved FROM stock_move m JOIN item i ON m.item_id=i.id LEFT JOIN place h ON h.id=coalesce(m.from_place,m.to_place) WHERE m.at>=:start AND m.at<:end',
  file: 'SELECT day,ref,subject,NULL AS person,place,NULL AS place_id,status,amount,distance,accuracy,0::bigint AS moved FROM check_entry WHERE source_id=:source AND day>=:start AND day<:end',
}

export function compileCheck({ look_at, last_days, steps }: Row) {
  if (
    typeof look_at !== 'string' ||
    !Object.hasOwn(projections, look_at) ||
    !Number.isInteger(last_days) ||
    last_days < 1 ||
    last_days > 365 ||
    !Array.isArray(steps) ||
    steps.length < 2 ||
    steps.length > 13
  )
    bad('Choose a source, a period and up to 12 conditions.')
  const last = steps.at(-1),
    { group, order, minimum } = last ?? {}
  if (
    !['subject', 'place', 'ref'].includes(group) ||
    !['amount', 'times', 'farthest'].includes(order) ||
    !Number.isInteger(minimum) ||
    minimum < 1 ||
    minimum > 10000
  )
    bad('Check how to group and order the matches.')
  const end: Row = { group, order, minimum }
  if (look_at === 'file') end.source = validate({ type: 'string', format: 'id' }, last.source, 'source')
  const args: Row = {},
    parts: string[] = []
  const conditions: Row[] = steps.slice(0, -1).map((step, j) => {
    const { field, op } = step ?? {}
    let value = step?.value
    if (
      !CHECK_FIELDS.includes(field) ||
      typeof op !== 'string' ||
      !Object.hasOwn(CHECK_OPS, op) ||
      !['string', 'number'].includes(typeof value) ||
      String(value).length > 400
    )
      bad('Only listed fields and comparisons can be used.')
    const number = ['amount', 'accuracy', 'distance', 'moved'].includes(field)
    if (number) {
      if (!String(value).trim() || !Number.isFinite(Number(value))) bad('Enter a number for ' + field + '.')
      value = Number(value)
    } else {
      if (!['eq', 'ne'].includes(op)) bad('Use is or is not for text.')
      value = String(value)
    }
    args[':p' + j] = value
    parts.push(field + ' ' + CHECK_OPS[op] + ' ' + (number ? 'CAST(:p' + j + ' AS numeric)' : ':p' + j))
    return { field, op, value }
  })
  const predicate = parts.join('\n  AND ')
  const query = `SELECT ${group}, COUNT(*) AS times,\n MAX(distance) AS farthest, SUM(amount) AS amount\nFROM ${look_at}\nWHERE day BETWEEN :start AND :end\n  AND ${predicate}\nGROUP BY ${group}\nHAVING COUNT(*) >= :minimum\nORDER BY ${order} DESC LIMIT 10000`
  return { look_at, last_days, steps: [...conditions, end], query, predicate, args, end }
}
export async function runBoundedQuery(db: Database, spec: Row, from: string, to: string) {
  const start = performance.now()
  const deadline = () => {
    if (performance.now() - start >= 10000) bad('This check took ten seconds. Try fewer days.')
  }
  for (const day of [from, to]) validate({ type: 'string', format: 'date' }, day, 'date')
  if (from > to || Date.parse(to) - Date.parse(from) > 365 * 86400000) bad('Choose up to a year of history.')
  const compiled = compileCheck(spec),
    cfg = compiled.end
  // Only a fixed SELECT and allowlisted comparison operators reach PostgreSQL.
  // Ignore SQL saved in a recipe, a model response, a heading or an uploaded cell.
  const source = projections[compiled.look_at],
    params: unknown[] = []
  const args: Row = {
    ...compiled.args,
    ':source': cfg.source,
    ':start': from,
    ':end': new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10),
  }
  const sql = `SELECT *, (${compiled.predicate}) AS matched FROM (${source}) AS facts LIMIT 10001`.replace(
    /(?<!:):(?:source|start|end|p\d+)/g,
    (k) => {
      params.push(args[k])
      return '?'
    },
  )
  const rows = await db
    .atomic(async () => {
      deadline()
      await db.sql("SET LOCAL work_mem = '4MB'")
      await db.sql("SELECT set_config('statement_timeout', ?, true)", [
        String(Math.max(1, Math.floor(10000 - (performance.now() - start)))),
      ])
      return db.all(sql, params)
    }, true)
    .catch((e) => {
      if (e.code === '57014') bad('This check took ten seconds. Try fewer days.')
      throw e
    })
  if (rows.length > 10000) bad('This source has over 10,000 rows in that period. Try fewer days.')
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = row[cfg.group]
    if (!row.matched || key == null || key === '') continue
    if (!Number.isSafeInteger(row.amount)) bad('Check the amounts in the source.')
    delete row.matched
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  const matches: Row[] = [],
    freq: number[] = []
  for (const [subject, items] of groups) {
    deadline()
    items.sort((a, b) => a.day.localeCompare(b.day) || String(a.ref).localeCompare(String(b.ref)))
    let first = 0,
      left = 0,
      times = 0
    for (const [j, row] of items.entries()) {
      while (Date.parse(row.day) - Date.parse(items[left].day) >= compiled.last_days * 86400000) left++
      if (j + 1 - left >= times) {
        first = left
        times = j + 1 - left
      }
    }
    freq.push(times)
    if (times < cfg.minimum) continue
    const evidence = items.slice(first, first + times),
      head = evidence[0]
    const amount = evidence.reduce((n, r) => n + r.amount, 0),
      farthest = Math.max(...evidence.map((r) => r.distance ?? 0))
    if (!Number.isSafeInteger(amount)) bad('Check the amounts in this group.')
    matches.push({
      subject,
      name: subject,
      person: cfg.group === 'subject' ? head.person : null,
      place: head.place,
      place_id: head.place_id,
      amount,
      times,
      farthest,
      evidence,
    })
  }
  matches.sort((a, b) => b[cfg.order] - a[cfg.order])
  const alternatives = []
  for (let limit = Math.max(1, cfg.minimum - 1); limit <= cfg.minimum + 1; limit++)
    alternatives.push({ limit, count: freq.filter((n) => n >= limit).length })
  deadline()
  return { matches, read: rows.length, alternatives, ms: Math.ceil(performance.now() - start) }
}
