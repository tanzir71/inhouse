import { Context } from '../actions.js'
import { type Row, bad, decode, denied, encode, fields, missing, now } from '../core.js'
import { payDate, timestamp } from '../dates.js'
import { privateFile } from '../files.js'
import { column, defaults, nonempty, roundMoney, values } from '../records.js'
import { Rules } from '../rules.js'
import {
  balanceRoutes,
  catchUpRoute,
  editVisitRoute,
  fieldRoutes,
  knownPlace,
  sendVisitRoute,
} from './field-routes.js'
import { recordVisit, visitPhotos, visitSteps } from './visit-proof.js'

export async function visits(c: Context): Promise<any> {
  switch (c.name) {
    case 'visits.coverage':
    case 'visits.list_missed':
    case 'visits.team_today':
      return await visitSummary(c)
    case 'visits.list_routes':
      return await fieldRoutes(c)
    case 'visits.send_route':
      return await sendVisitRoute(c)
    case 'visits.change_route':
      return await editVisitRoute(c)
    case 'visits.plan_route':
      return await catchUpRoute(c)
    case 'visits.even_out':
      return await balanceRoutes(c)
    case 'visits.list_shops':
    case 'visits.add_shop':
    case 'visits.join_shops':
      return await fieldShops(c)
    case 'visits.list_steps':
    case 'visits.draft_steps':
    case 'visits.publish':
      return await visitSteps(c)
    case 'visits.list_leave':
    case 'visits.ask_leave':
    case 'visits.approve_leave':
      return await fieldLeave(c)
    case 'visits.list_tickets':
    case 'visits.change_ticket':
      return await fieldTickets(c)
    case 'visits.check_in':
    case 'visits.save_visit':
    case 'visits.reject':
      return await recordVisit(c)
    case 'visits.find_photos':
    case 'visits.review_photo':
      return await visitPhotos(c)
    default:
      return denied()
  }
}

export async function fieldPlace(c: Context): Promise<string> {
  let place: any = await c.db.setting('default_place')
  for (let g of values(c.who.grants)) {
    if (!values(g.can).includes(c.action.needs)) {
      continue
    }
    if (g.scope !== 'all' && g.place) {
      place = g.place
    }
    break
  }
  c.guard(null, 0, place)
  return place
}

export async function fieldStaff(c: Context): Promise<any> {
  let where
  let args
  ;[where, args] = c.scope('g.place_id', null, null, 'p.id')
  const peopleValue = await c.db.all(
    `SELECT DISTINCT p.id,p.name,g.place_id,h.lat,h.lng FROM person p JOIN grant_ g ON g.person_id=p.id
        LEFT JOIN place h ON h.id=g.place_id JOIN role r ON r.id=g.role_id WHERE (${where}) AND p.state='active'
        AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND r.off_at IS NULL AND r.can ILIKE '%visits.visits.add%' ORDER BY p.name`,
    [...args, now()],
  )
  const out: Row = Object.create(null)
  for (let row of values(peopleValue)) {
    out[row.id] = row
  }
  return values(out)
}

export async function fieldShop(c: Context, id: string): Promise<any> {
  let link
  const shopValue = (await c.db.one('SELECT * FROM shop WHERE id=? AND closed_at IS NULL', [id])) ?? missing()
  if (c.who.link != null) {
    link = c.who.link
    if (
      link.kind !== 'visits' ||
      !(await c.db.value(
        'SELECT 1 FROM route_stop s JOIN route r ON s.route_id=r.id WHERE s.route_id=? AND s.shop_id=? AND s.day=r.scheduled AND r.person_id=?',
        [link.about_id, id, c.who.id],
      ))
    ) {
      missing()
    }
  } else {
    c.guard(null, 0, shopValue.place_id)
  }
  return shopValue
}

export async function fieldShops(c: Context): Promise<any> {
  let scope
  let args
  let conditions
  let dupe
  let where
  let total
  let rows
  let place
  let coords
  const i = c.input
  const db = c.db
  if (c.name === 'visits.list_shops') {
    ;[scope, args] = c.scope('s.place_id')
    conditions = ['s.closed_at IS NULL', `(${scope})`]
    if (!!nonempty(i?.text)) {
      conditions.push(
        "(s.name||' '||s.address||' '||coalesce(s.owner,'')||' '||coalesce(s.phone,'')||' '||s.code||' '||s.id) ILIKE ?",
      )
      args.push('%' + i.text + '%')
    }
    if (i?.area != null) {
      conditions.push('s.area=?')
      args.push(i.area)
    }
    if (i?.not_seen_days != null) {
      conditions.push(
        "NOT EXISTS (SELECT 1 FROM visit v WHERE v.shop_id=s.id AND v.state='done' AND v.planned_on>=?)",
      )
      args.push(await payDate(db, -i.not_seen_days))
    }
    dupe =
      "EXISTS(SELECT 1 FROM shop b WHERE b.place_id=s.place_id AND b.id<>s.id AND b.closed_at IS NULL AND (lower(b.name)=lower(s.name) OR b.phone=s.phone AND b.phone<>''))"
    if (!!nonempty(i?.doubles)) {
      conditions.push(dupe)
    }
    where = values(conditions).join(' AND ')
    total = await db.value(`SELECT count(*) FROM shop s WHERE ${where}`, args)
    rows = await db.all(
      `SELECT s.*,${dupe} AS similar,(SELECT max(v.planned_on) FROM visit v WHERE v.shop_id=s.id AND v.state='done') AS last
            FROM shop s WHERE ${where} ORDER BY s.name,s.id LIMIT 100 OFFSET ?`,
      [...args, (i.page - 1) * 100],
    )
    return { rows, total }
  }
  if (c.name === 'visits.add_shop') {
    const current = i.shop ? (await db.row('shop',i.shop) ?? missing()) : null
    if (current) {
      c.guard(current)
      c.version(current)
      if (current.closed_at) missing()
    }
    place = current?.place_id ?? await fieldPlace(c)
    if (!String(i.name ?? '').trim() || !String(i.address ?? '').trim()) {
      bad('Give the shop a name and an address.')
    }
    if (
      !nonempty(c.options.confirm) &&
      (await db.value(
        'SELECT 1 FROM shop WHERE closed_at IS NULL AND place_id=? AND id<>? AND (lower(name)=lower(?) OR phone=?)',
        [place, current?.id ?? '', i.name, i?.phone ?? null],
      ))
    ) {
      bad('A shop with this name or number already exists. Check the address and confirm.')
    }
    coords = i?.place ?? []
    if (i.place && !knownPlace(coords)) {
      bad('Check the latitude and longitude.')
    }
    if (current) return await c.update('shop', current.id, {
      ...fields(i, ['name','owner','phone','address','area','kind']),
      ...(i.place ? fields(coords,['lat','lng']) : {}),
    })
    return await c.add(
      'shop',
      defaults(
        defaults(
          { place_id: place, code: 'S-' + (await db.serial('shop', 100)) },
          fields(i, ['name', 'address', 'area', 'phone', 'owner', 'kind']),
        ),
        fields(coords, ['lat', 'lng']),
      ),
    )
  }
  const keep = await fieldShop(c, i.keep)
  const other = await fieldShop(c, i.join)
  if (keep.id === other.id || keep.place_id !== other.place_id) {
    bad('Choose two separate shops in the same place.')
  }
  for (let table of ['visit', 'shop_order', 'ticket']) {
    for (let r of values(await db.all(`SELECT id FROM ${table} WHERE shop_id=?`, [other.id]))) {
      if (
        table === 'visit' &&
        (await db.value(
          "SELECT 1 FROM visit a JOIN visit b ON a.planned_on=b.planned_on AND a.route_id=b.route_id WHERE a.id=? AND b.shop_id=? AND b.state IN ('done','planned')",
          [r.id, keep.id],
        ))
      ) {
        bad('Resolve overlapping visits on the same route before joining.')
      }
      await c.update(table, r.id, { shop_id: keep.id })
    }
  }
  await db.sql('UPDATE route_stop SET shop_id=? WHERE shop_id=?', [keep.id, other.id])
  await c.update('shop', other.id, { closed_at: now(), joined_into: keep.id })
  return await c.update('shop', keep.id, { owes: keep.owes + other.owes })
}

export async function visitSummary(c: Context): Promise<any> {
  let scope
  let args
  let done
  let id
  let r
  const db = c.db
  const i = c.input
  ;[scope, args] = c.scope('s.place_id', null, null, 'v.person_id')
  const team = c.name === 'visits.team_today'
  const miss = c.name === 'visits.list_missed'
  const from = team ? (i?.day ?? (await payDate(db))) : (i?.from ?? (await payDate(db, -6)))
  const to = team ? from : (i?.to ?? (await payDate(db)))
  const visitsValue = await db.all(
    `SELECT v.id,v.state,v.kind_id,v.planned_on AS day,v.started_at,v.ended_at,v.person_id,v.person_id AS person,v.route_id AS route,
        s.id AS shop,s.name AS shop_name,s.area,s.address,s.lat,s.lng,s.best_time,p.name AS person_name,r.name AS route_name,
        coalesce(v.rejected_why,v.missed_why,v.location_note,'') AS why,
        EXISTS(SELECT 1 FROM photo ph WHERE ph.visit_id=v.id AND ph.state='new') AS flagged
        FROM visit v JOIN shop s ON v.shop_id=s.id JOIN person p ON v.person_id=p.id LEFT JOIN route r ON v.route_id=r.id
        WHERE (${scope}) AND v.planned_on BETWEEN ? AND ? AND (?::text IS NULL OR v.kind_id=?) ORDER BY v.planned_on,v.rowid`,
    [...args, from, to, i?.kind ?? null, i?.kind ?? null],
  )
  const out: Row = Object.create(null)
  const by = i?.by ?? 'area'
  if (team) {
    for (let p of values(await fieldStaff(c))) {
      out[p.id] = defaults(p, { visits: [], route: '', last: '' })
    }
  }
  for (let v of values(visitsValue)) {
    v.minutes = v.ended_at
      ? Math.trunc(Number(roundMoney((timestamp(v.ended_at) - timestamp(v.started_at)) / 60)) || 0)
      : 0
    done = v.state === 'done'
    if (miss) {
      if (done || (i?.area != null && i.area !== v.area) || (i?.route != null && i.route !== v.route)) {
        continue
      }
      v.misses = Math.trunc(
        Number(
          await db.value(
            "SELECT count(*) FROM visit WHERE shop_id=? AND state<>'done' AND planned_on>coalesce((SELECT max(planned_on) FROM visit WHERE shop_id=? AND state='done'),'')",
            [v.shop, v.shop],
          ),
        ) || 0,
      )
      if (v.misses >= i.times_in_a_row) {
        out[v.shop] = v
      }
    } else if (team) {
      id = v.person_id
      out[id] ??= { id, name: v.person_name, visits: [], last: '' }
      ;(out[id].visits ??= []).push(v)
      out[id].route = v.route_name
      if (v.started_at) {
        out[id].last = [out[id].last, String(v.started_at).slice(11, 11 + 5) + ' · ' + v.area].sort().at(-1)
      }
    } else {
      id = v?.[by] ?? 'unassigned'
      out[id] ??= {
        id,
        name: v?.[by + '_name'] ?? id,
        planned: 0,
        visited: 0,
        flagged: 0,
        order: 0,
        minutes: 0,
        on_time: 0,
      }
      out[id].planned++
      if (done) {
        out[id].visited++
        out[id].minutes += v.minutes
        out[id].flagged += v.flagged
        if (String(v.started_at).slice(0, 0 + 10) === v.day) {
          out[id].on_time++
        }
        out[id].order += Math.trunc(
          Number(
            await db.value(
              "SELECT sum(total) FROM shop_order WHERE shop_id=? AND day=? AND state IN ('accepted','changed','confirmed','on_the_way','delivered')",
              [v.shop, v.day],
            ),
          ) || 0,
        )
      }
    }
  }
  if (!team && !miss) {
    for (let r of values(out)) {
      Object.assign(r, defaults(r, Rules.coverage(r)))
      r.minutes = Math.trunc(Number(roundMoney(r.minutes / Math.max(1, r.visited))) || 0)
      r.on_time = Math.trunc(Number(roundMoney((100 * r.on_time) / Math.max(1, r.visited))) || 0)
    }
  }
  if (miss) {
    return values(out).sort((a: any, b: any) => Number(b.misses) - Number(a.misses))
  }
  return values(out)
}

export async function fieldLeave(c: Context): Promise<any> {
  let place
  let where
  let args
  let rows
  let r
  const i = c.input
  const db = c.db
  if (c.name === 'visits.ask_leave') {
    if (i.to < i.from) {
      bad('Check the last day of leave.')
    }
    place =
      c.who.link != null
        ? ((await db.row('route', c.who.link.about_id)) ?? missing()).place_id
        : await fieldPlace(c)
    return await c.add('leave', {
      person_id: c.who.id,
      place_id: place,
      from_on: i.from,
      to_on: i.to,
      kind: i.kind,
      note: i?.note ?? '',
      state: 'asked',
    })
  }
  if (c.name === 'visits.list_leave') {
    ;[where, args] = c.scope('l.place_id', null, null, 'l.person_id')
    rows = await db.all(
      `SELECT p.name,l.id,l.person_id,l.from_on AS "from",l.to_on AS "to",l.kind,l.note,l.state,l.cover_id AS cover
            FROM leave l JOIN person p ON p.id=l.person_id WHERE (${where}) AND l.to_on>=? AND l.from_on<=? ORDER BY l.from_on`,
      [...args, i?.from ?? '', i?.to ?? '9999-12-31'],
    )
    return { rows, people: await fieldStaff(c) }
  }
  r = (await db.row('leave', i.request)) ?? missing()
  c.guard(r)
  if (r.state !== 'asked' || values([c.who.id, c.approver?.id ?? null]).includes(r.person_id)) {
    bad('Another person must decide an open request.')
  }
  if (
    i?.cover != null &&
    (i.cover === r.person_id || !values(column(await fieldStaff(c), 'id')).includes(i.cover))
  ) {
    bad('Choose someone else on the team.')
  }
  return await c.update('leave', r.id, {
    state: i.yes ? 'yes' : 'no',
    cover_id: i?.cover ?? null,
    answered_by: c.approver?.id ?? c.who.id,
  })
}

export async function fieldTickets(c: Context): Promise<any> {
  let where
  let args
  let rows
  let out
  let r
  let s
  let replies
  const db = c.db
  const i = c.input
  if (c.name === 'visits.list_tickets') {
    ;[where, args] = c.scope('s.place_id', null, null, 't.opened_by')
    rows = await db.all(
      `SELECT t.id,t.code,t.kind,t.text,t.state,t.replies,t.shop_id AS shop,s.name AS label,p.name AS found,t.who_id AS who
            FROM ticket t JOIN shop s ON s.id=t.shop_id JOIN person p ON p.id=t.opened_by WHERE ${where} ORDER BY t.rowid DESC`,
      args,
    )
    out = []
    each0: for (let r of values(rows)) {
      for (let k of ['state', 'kind', 'who']) {
        if (i?.[k] != null && r[k] !== i[k]) {
          continue each0
        }
      }
      r.replies = decode(r.replies)
      out.push(r)
    }
    return out
  }
  if (i?.photo != null) {
    await privateFile(db, c.who, i.photo, 'visit')
  }
  if (i?.ticket != null) {
    r = (await db.row('ticket', i.ticket)) ?? missing()
    s = await fieldShop(c, r.shop_id)
    c.guard(defaults(r, { place_id: s.place_id, person_id: r.opened_by }))
    c.version(r)
    replies = decode(r.replies)
    if (!!nonempty(i?.text)) {
      replies.push({ by: c.who.name, text: i.text, at: now() })
    }
    return await c.update('ticket', r.id, {
      replies: encode(replies),
      who_id: i?.who ?? r.who_id,
      state: i?.state ?? r.state,
    })
  }
  if (!nonempty(i?.shop) || !nonempty(String(i?.text ?? '').trim())) {
    bad('Choose a shop and say what needs fixing.')
  }
  s = await fieldShop(c, i.shop)
  if (!(c.who.link != null)) {
    c.guard({ place_id: s.place_id, person_id: c.who.id })
  }
  return await c.add('ticket', {
    code: 'T-' + (await db.serial('ticket', 100)),
    kind: i?.kind ?? 'Other',
    text: i.text,
    state: 'open',
    shop_id: s.id,
    opened_by: c.who.id,
    opened_at: now(),
    who_id: i?.who ?? null,
    photo_id: i?.photo ?? null,
    route_id: c.who.link?.about_id ?? null,
  })
}
