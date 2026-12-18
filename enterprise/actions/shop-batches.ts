import { identity, isAssistant } from '../access.js'
import { Context, dispatch } from '../actions.js'
import { journal } from '../audit.js'
import { type Row, decode, denied, encode, equal, fail, fields, missing, now, uid } from '../core.js'
import { nonempty } from '../records.js'

export function orderQuote(result: Row): Row {
  return fields(result, ['orders', 'cash_shown', 'charge_shown', 'ready', 'fix', 'already_here'])
}

export async function shopProposal(c: Context): Promise<Row> {
  const db = c.db
  const who = c.who
  if (!nonempty(who?.shop_owner) || !nonempty(c.options.quote?.ready)) {
    return { ok: false, code: 'bad_input', say: 'No orders ready. Preview this batch and check the rows.' }
  }
  const id = uid()
  await db.sql('DELETE FROM shop_batch_review WHERE ends_at<=?', [now()])
  await db.add('shop_batch_review', {
    id,
    merchant_id: who.merchant,
    person_id: who.id,
    key_id: who?.key?.id ?? null,
    input: db.seal(encode(c.input)),
    quote: db.seal(encode(c.options.quote)),
    ends_at: now(900),
  })
  return { ok: false, code: 'waiting', say: c.waiting, request: id, link: '#/m/connect?request=' + id }
}

export async function answerBatch(c: Context): Promise<Row> {
  let requester
  let via: 'browser_tool' | 'mcp'
  let key
  let task
  const db = c.db
  const who = c.who
  if (!nonempty(who?.shop_owner) || who?.key != null || isAssistant(who, c.via)) {
    denied()
  }
  const row =
    (await db.one('SELECT * FROM shop_batch_review WHERE id=? AND merchant_id=? AND person_id=? FOR UPDATE', [
      c.input.request,
      who.merchant,
      who.id,
    ])) ?? missing()
  if (row.decision || row.ends_at <= now()) {
    fail('too_late', 'This batch was already answered or expired.')
  }
  const decision = c.input.yes ? 'approved' : 'declined'
  let result = null
  if (c.input.yes) {
    requester = who
    via = 'browser_tool'
    if (row.key_id) {
      key = (await db.row('shop_key', row.key_id)) ?? missing()
      requester = await identity(db, { bearer: key.key_hash })
      if (
        !nonempty(requester?.key?.assistant_until) ||
        requester.id !== who.id ||
        requester.merchant !== who.merchant
      ) {
        denied()
      }
      via = 'mcp'
    }
    task = await Context.create(db, requester, 'parcels.add_order', decode(db.open(row.input)), { via }, who)
    result = await dispatch(task)
    if (!equal(db.open(row.quote), encode(orderQuote(result)))) {
      fail('conflict', 'The prices or available orders changed. Ask for a new preview.')
    }
    await journal(
      db,
      requester,
      task.name,
      { ok: true },
      { via, why: 'Approved batch ' + row.id },
      task.changes,
      task.says,
    )
  }
  await c.update('shop_batch_review', row.id, { decision })
  return { decision, result }
}
