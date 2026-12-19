import { can, insist } from './access.js'
import type { Context } from './actions.js'
import {
  type Answer,
  canonical,
  catalog,
  type Change,
  decode,
  denied,
  encode,
  equal,
  fail,
  fields,
  missing,
  now,
  type Options,
  type Row,
  uid,
} from './core.js'
import type { Database } from './database.js'

function chainHash(db: Database, { undone_by, hash, ...entry }: Row) {
  return db.hash('chain', encode(canonical(entry)))
}
export async function intact(db: Database, progress?: () => Promise<void>) {
  let prev = '',
    n = 0
  for (;;) {
    await progress?.()
    const rows = await db.all('SELECT * FROM log WHERE n>? ORDER BY n LIMIT 256', [n])
    for (const r of rows) {
      if (r.n !== ++n || prev !== r.prev_hash || !equal(chainHash(db, r), r.hash)) return false
      prev = r.hash
    }
    if (rows.length < 256) return (await db.setting('log_head', '')) === prev
  }
}
export async function journal(
  db: Database,
  who: Row,
  name: string,
  answer: Answer,
  options: Options = {},
  changes: Record<string, Change> | Change[] = {},
  description?: string | null,
): Promise<Answer> {
  const task = catalog()[name]
  // Serialize only the tail update so two API instances cannot fork the chain.
  await db.lock('journal')
  const prev = await db.one('SELECT n,hash FROM log ORDER BY n DESC LIMIT 1')
  if ((prev?.hash ?? '') !== await db.setting('log_head', ''))
    throw new Error('The activity log head does not match the latest entry.')
  const id = uid(),
    n = (prev?.n ?? 0) + 1
  const result = answer.ok
    ? 'done'
    : answer.code === 'waiting'
      ? 'waiting'
      : answer.code === 'failed'
        ? 'failed'
        : 'refused'
  const rows = Object.values(changes) as Change[]
  const undo =
    task?.undo && rows.length && answer.ok && !who.link && !['pay.hold_line', 'pay.came_back'].includes(name)
      ? now(['access.change_role', 'access.set_limits'].includes(name) ? 604800 : 3600)
      : null
  const first = rows[0],
    place = first?.after.hub_id ?? first?.after.place_id ?? options.place ?? null
  let author = who.name ?? 'Visitor'
  if (who.assistant) author = who.assistant.name + ', for ' + author
  if (who.key?.assistant_until) author = who.key.name + ', for ' + author
  if (options.via === 'browser_tool') author = 'Browser assistant, for ' + author
  const entry: Row = {
    id,
    n,
    at: now(),
    action: name,
    about_kind: first?.table ?? null,
    about_id: first?.id ?? null,
    about_code: first?.after.code == null ? null : String(first.after.code),
    place_id: place,
    person_id: who.id ?? null,
    assistant_id: who.assistant?.id ?? null,
    via: who.link ? 'link' : (options.via ?? 'page'),
    result,
    says: author + ' · ' + (description ?? task?.title ?? 'Unknown action'),
    why: options.why ?? '',
    before: rows.length ? db.seal(encode(rows.map((c) => fields(c, ['id', 'table', 'pk', 'before'])))) : null,
    after: rows.length ? db.seal(encode(rows.map((c) => c.after))) : null,
    undo_until: undo,
    undone_by: null,
    prev_hash: prev?.hash ?? '',
  }
  entry.hash = chainHash(db, entry)
  await db.add('log', entry)
  await db.set('log_head', entry.hash)
  for (const r of rows)
    await db.add('action_scope', {
      log_id: id,
      table_name: r.table,
      record_id: r.id,
      merchant_id: r.after.merchant_id ?? who.merchant ?? null,
      place_id: r.after.hub_id ?? r.after.place_id ?? place,
    })
  return { ...answer, log: n, undo_until: undo }
}
export async function undo(c: Context) {
  const { db, input } = c
  const entry =
    (await db.one('SELECT * FROM log WHERE n::text=? OR id=? FOR UPDATE', [input.entry, input.entry])) ?? missing()
  if (!entry.undo_until || entry.undo_until <= now() || entry.undone_by)
    fail('too_late', 'This change can no longer be undone.')
  const action = catalog()[entry.action] ?? missing()
  if (!action.undo || entry.action === 'pay.hold_line') denied()
  const before: Change[] = decode(db.open(entry.before)),
    after = decode(db.open(entry.after))
  const check = catalog()[action.undo] ?? missing()
  for (let i = before.length - 1; i >= 0; i--) {
    const { table, id, pk } = before[i]
    const current = (await db.lockedRow(table, id, pk)) ?? missing()
    if (encode(canonical(current)) !== encode(canonical(after[i])))
      fail('conflict', 'A later change was saved. Nothing was undone.')
    for (const required of [action, check]) {
      const decision = can(c.who, required, current, entry.place_id, 0, c.via)
      insist(decision)
      if (decision.waiting) denied()
    }
    const reversals: Record<string, Row> = {
      merchant: { off_at: now() },
      role: { off_at: now() },
      place: { closed_at: now() },
      person: { state: 'left', left_on: now().slice(0, 10) },
      grant_: { ended_at: now() },
      merchant_person: { left_at: now() },
      pickup: { state: 'cancelled' },
      parcel: { status: 'cancelled', closed_at: now(), their_number: null },
      import: { undone_at: now() },
      message_rule: { is_on: 0 },
      shop_news: { is_on: 0 },
      approval: { state: 'taken_back' },
    }
    if (!before[i].before && table === 'custody') continue
    const values =
      before[i].before ?? reversals[table] ?? fail('too_late', 'Open the original page to reverse this change.')
    delete values[pk]
    delete values.version
    await c.update(table, id, values, pk)
  }
  await db.lock('journal')
  await db.update('log', entry.id, { undone_by: String(1 + (await db.value('SELECT max(n) FROM log'))) })
  c.says = 'Undid ' + entry.action
  return { undone: entry.n }
}
