import { can, insist, isAssistant, personnel } from '../access.js'
import { Context } from '../actions.js'
import {
  type Row,
  bad,
  catalog,
  contract,
  decode,
  denied,
  digest,
  encode,
  fail,
  fields,
  missing,
  now,
  token,
} from '../core.js'
import { dateString, payDate, timestamp, unix } from '../dates.js'
import { column, count, defaults, nonempty, values } from '../records.js'
import { revoke } from '../sessions.js'
import { protectOwner } from './access.js'
import { many } from './parcels.js'

export async function requests(c: Context): Promise<any> {
  let action
  let saved
  let row
  let scope
  let args
  let meta
  let body
  let v
  const db = c.db
  const i = c.input
  const who = c.who
  if (c.name === 'access.ask') {
    action = catalog()?.[i.action] ?? missing()
    if (timestamp(i.until) <= unix() || ['anyone','link'].includes(action.places) || who.merchant ||
        ['access.roles.approve', 'access.system.approve'].includes(action.needs) ||
        (i.place && action.places === 'all')) {
      bad('Choose an internal action and a future end time.')
    }
    if (i?.place != null && !(await db.row('place', i.place))) {
      missing()
    }
    saved = await c.add('approval', {
      action: i.action,
      input: db.seal(encode(i)),
      place_id: i?.place ?? null,
      why: i.why,
      asked_by: who.id,
      asked_at: now(),
      needs_from: action.needs,
      ends_at: now(259200),
      context: encode({ kind: 'grant', until: dateString('Y-m-d\\TH:i:s\\Z', timestamp(i.until)) }),
    })
    return { request: saved.id, until: saved.ends_at }
  }
  if (c.name === 'access.take_back') {
    row = (await db.lockedRow('approval', i.request)) ?? missing()
    if (row.asked_by !== who.id || row.state !== 'waiting') {
      missing()
    }
    await c.update('approval', row.id, { state: 'taken_back' })
    return { request: row.id, state: 'withdrawn' }
  }
  ;[scope, args] = c.scope('a.place_id', null, null, 'a.asked_by')
  const rows = await db.all(
    `SELECT a.id,a.action,a.context,a.input,a.why AS note,a.amount,a.place_id AS place,a.asked_by,a.asked_by_assistant AS assistant,a.asked_at AS at,
        a.ends_at AS until,a.state,a.answered_by,a.answered_at,a.note AS answer,p.name AS author
        FROM approval a JOIN person p ON a.asked_by=p.id WHERE (${scope}) OR a.asked_by=? ORDER BY a.asked_at DESC`,
    [...args, who.id],
  )
  const out: any[] = []
  for (let r of values(rows)) {
    meta = decode(r.context)
    body = r.input
    delete r.input
    delete r.context
    if (who?.merchant != null && (meta?.merchant ?? null) !== who.merchant) {
      continue
    }
    if ((meta?.via ?? null) === 'browser_tool') {
      r.assistant = 'Browser assistant'
    }
    if (meta?.kind != null) {
      r.kind = meta.kind
      r.grant_until = meta?.until ?? null
    }
    action = catalog()?.[r.action] ?? null
    v = action ? can(who, action, null, r.place, r?.amount ?? 0) : { ok: false }
    r.reviewable =
      v.ok &&
      !nonempty(v?.waiting) &&
      r.asked_by !== who.id &&
      c.may('access.answer', { place_id: r.place, asked_by: r.asked_by })
    if (!!nonempty(meta?.merchant) && !r.reviewable && r.asked_by !== who.id) {
      continue
    }
    if (!isAssistant(who, c.via) && (r.reviewable || r.asked_by === who.id)) {
      r.input = decode(db.open(body))
    }
    r.state =
      r.state === 'waiting'
        ? r.until > now()
          ? 'waiting'
          : 'expired'
        : r.state === 'yes'
          ? 'approved'
          : r.state === 'no'
            ? 'declined'
            : r.state === 'taken_back'
              ? 'withdrawn'
              : 'expired'
    if (!(i?.state != null) || (r.state === 'waiting') === (i.state === 'waiting')) {
      out.push(r)
    }
  }
  return out
}

export async function grantRequest(c: Context, req: Row, meta: Row): Promise<Row> {
  const action = catalog()?.[req.action] ?? missing()
  const db = c.db
  const recipient = await personnel(db, req.asked_by)
  if (recipient.merchant || meta.until <= now() || ['anyone', 'link'].includes(action.places) ||
      ['access.roles.approve', 'access.system.approve'].includes(action.needs) ||
      (req.place_id && (action.places === 'all' || !(await db.value(
        'SELECT 1 FROM place WHERE id=? AND company_id=? AND closed_at IS NULL', [req.place_id, recipient.company],
      ))))) {
    denied()
  }
  const check = can(c.who, action, null, req.place_id)
  insist(check)
  if (!!nonempty(check?.waiting)) {
    denied()
  }
  const eligible: any[] = []
  for (let g of values(c.who.grants)) {
    if (g.until_at || !values(g.can).includes(action.needs)) {
      continue
    }
    if (g.scope !== 'all' && (!req.place_id || g.scope !== 'own' || g.place !== req.place_id)) {
      continue
    }
    eligible.push(g)
  }
  if (!nonempty(eligible)) {
    denied('You cannot give access outside your own places.')
  }
  const role = await c.add('role', {
    name: action.title,
    scope: req.place_id ? 'own' : 'all',
    can: encode([action.needs]),
    limits: encode(eligible[0].limits),
  })
  await c.add('grant_', {
    role_id: role.id,
    person_id: recipient.id,
    place_id: req.place_id,
    until_at: meta.until,
    given_by: c.who.id,
    given_at: now(),
  })
  return { role: role.id, granted: recipient.id }
}

export async function reviews(c: Context): Promise<any> {
  let review
  let scope
  let args
  let subset
  let grants
  let lastValue
  let item
  let grant
  let saved
  const db = c.db
  const i = c.input
  if (c.name === 'access.start_review') {
    if (i.due < (await payDate(db)) || (i.who !== 'everyone' && !nonempty(i?.target))) {
      bad('Choose a group and a future date.')
    }
    review = await c.add('review', { about: i.who, due_on: i.due, started_by: c.who.id })
    ;[scope, args] = c.scope('g.place_id')
    subset = i.who === 'place' ? 'g.place_id=?' : i.who === 'role' ? 'g.role_id=?' : 'TRUE'
    if (subset !== 'TRUE') {
      args.push(i.target)
    }
    grants = await db.all(
      `SELECT g.id,g.person_id,g.role_id FROM grant_ g JOIN person p ON p.id=g.person_id WHERE g.ended_at IS NULL AND (${scope}) AND (${subset}) AND p.state='active' AND (g.until_at IS NULL OR g.until_at>?) AND NOT EXISTS(SELECT 1 FROM merchant_person m WHERE m.person_id=p.id)`,
      [...args, now()],
    )
    if (!nonempty(grants)) {
      bad('There are no active grants in that group.')
    }
    if (i.who === 'everyone') {
      await db.set('next_review', await payDate(db, 90))
    }
    for (let g of values(grants)) {
      lastValue = await db.value("SELECT max(at) FROM log WHERE person_id=? AND result='done'", [g.person_id])
      await c.add('review_item', {
        review_id: review.id,
        grant_id: g.id,
        last_used_at: lastValue ? lastValue : null,
      })
    }
    return { id: review.id, items: count(grants) }
  }
  if (c.name === 'access.review') {
    item = (await db.row('review_item', i.item)) ?? missing()
    grant = (await db.row('grant_', item.grant_id)) ?? missing()
    c.guard(grant)
    if (item.decided_at) {
      fail('conflict', 'Someone already reviewed this grant.')
    }
    if (!i.keep) {
      if (grant.role_id === 'owner') {
        await protectOwner(db, grant.person_id)
      }
      await c.update('grant_', grant.id, { ended_at: now() })
      await revoke(db, grant.person_id)
    }
    saved = await c.update('review_item', item.id, {
      keep: Math.trunc(Number(i.keep) || 0),
      note: i?.note ?? null,
      decided_by: c.who.id,
      decided_at: now(),
    })
    if (
      !(await db.value('SELECT 1 FROM review_item WHERE review_id=? AND decided_at IS NULL', [item.review_id]))
    ) {
      await c.update('review', item.review_id, { finished_at: now() })
    }
    return saved
  }
  ;[scope, args] = c.scope('g.place_id')
  const out: any[] = []
  for (let r of values(await db.all('SELECT * FROM review ORDER BY due_on DESC'))) {
    if (i?.review != null && i.review !== r.id) {
      continue
    }
    r.items = await db.all(
      `SELECT v.*,p.name,g.role_id AS role,g.place_id AS place,g.person_id AS person FROM review_item v
            JOIN grant_ g ON v.grant_id=g.id JOIN person p ON g.person_id=p.id WHERE (${scope}) AND v.review_id=?`,
      [...args, r.id],
    )
    for (let item of values(r.items)) {
      item.suggest_keep = item.last_used_at > now(-5184000)
    }

    out.push(r)
  }
  return out
}

export async function assistants(c: Context): Promise<any> {
  let owner
  let rights
  let action
  let end
  let secret
  let key
  const db = c.db
  const i = c.input
  const all = c.scope('NULL')[0] === 'TRUE'
  if (c.name === 'access.connect_assistant') {
    if (isAssistant(c.who, c.via) || c.who.key != null) {
      denied()
    }
    owner = await personnel(db, i.acts_for)
    if (owner?.merchant != null) {
      denied('Connect a shop assistant in the shop.')
    }
    if (!all && owner.id !== c.who.id) {
      denied()
    }
    rights = many(i.can)
    for (let name of values(rights)) {
      action = catalog()?.[name] ?? missing()
      if (
        values(contract('roles').assistants.never).includes(name) ||
        !can(owner, action, null, null, 0, 'mcp').ok ||
        !c.may(name)
      ) {
        denied('Choose actions that both people are allowed to use.')
      }
    }
    end = Math.min(timestamp(i.until + ' 23:59:59 UTC'), unix() + 90 * 86400)
    if (end <= unix()) {
      bad('Choose a future date up to 90 days away.')
    }
    secret = token()
    key = await c.add('assistant', {
      name: i.name,
      acts_for: owner.id,
      key_hash: digest(secret),
      key_ends: String(secret).slice(-4),
      can: encode(rights),
      names_and_phones: Math.trunc(Number(i?.names_and_phones ?? false) || 0),
      a_day: i?.a_day ?? 200,
      until_at: dateString('Y-m-d\\TH:i:s\\Z', end),
    })
    return { id: key.id, secret, until: key.until_at }
  }
  const rows = all
    ? await db.all('SELECT * FROM assistant')
    : await db.all('SELECT * FROM assistant WHERE acts_for=?', [c.who.id])
  const out: any[] = []
  for (let r of values(rows)) {
    if (i?.assistant != null && r.id !== i.assistant) {
      continue
    }
    if (c.name === 'access.stop_assistant') {
      if (!nonempty(i?.assistant) && !nonempty(i?.all)) {
        bad('Choose an assistant to stop.')
      }
      await c.update('assistant', r.id, { stopped_at: now() })
      await db.sql("UPDATE approval SET state='taken_back' WHERE asked_by_assistant=? AND state='waiting'", [r.id])
      out.push(r.id)
    } else {
      out.push(
        defaults(fields(r, ['id', 'name', 'acts_for', 'key_ends', 'names_and_phones', 'used', 'last_used_at']), {
          can: decode(r.can),
          daily_limit: r.a_day,
          until: r.until_at,
          revoked: nonempty(r.stopped_at),
        }),
      )
    }
  }
  return out
}
