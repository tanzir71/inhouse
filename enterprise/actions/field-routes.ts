import { sequential } from '../records.js'
import { type Row, now, bad, missing, denied, catalog, fields } from '../core.js'
import { can, personnel, within } from '../access.js'
import { Context } from '../actions.js'
import { payDate, dateString, timestamp, unix } from '../dates.js'
import { queueNotice, makeLink } from '../sessions.js'
import {
  nonempty,
  column,
  count,
  values,
  defaults,
  entries,
  numeric,
  first,
  last,
  roundMoney,
} from '../records.js'
import { Rules } from '../rules.js'
import { access, people } from './access.js'
import { counts } from './counts.js'
import { many, shop } from './parcels.js'
import { liveVisitSteps } from './visit-proof.js'
import { visits, fieldPlace, fieldStaff, fieldShop } from './visits.js'

export function knownPlace(p: Row): boolean {
  return (
    p?.lat != null &&
    p?.lng != null &&
    numeric(p.lat) &&
    numeric(p.lng) &&
    Math.abs(Number(p.lat)) <= 90 &&
    Math.abs(Number(p.lng)) <= 180
  )
}

export function fieldRouteStats(stops: any): any {
  let lastValue = null
  let metres = 0
  let minutes = 0
  for (let s of values(stops)) {
    if (lastValue && knownPlace(s) && knownPlace(lastValue)) {
      metres += Rules.distance(lastValue, s) * 1.35
    }
    lastValue = s
    minutes += s?.minutes ?? 7
  }
  const km = roundMoney(metres / 1000, 1)
  minutes += Math.trunc(Number(roundMoney(metres / 100)) || 0)
  const hours = roundMoney(minutes / 60, 1)
  return defaults({ km, minutes, hours }, { too_long: minutes > 480 })
}

export async function fieldRoutes(c: Context): Promise<Row> {
  let scope
  let args
  let stops
  let v
  let stats
  let countsValue
  const db = c.db
  const i = c.input
  const link = c.who.link ?? null
  if (link) {
    scope = 'r.id=? AND r.person_id=? AND r.sent_at IS NOT NULL'
    args = [link.about_id, c.who.id]
  } else {
    ;[scope, args] = c.scope('r.place_id', null, null, 'r.person_id')
  }
  const list = await db.all(
    `SELECT r.*,p.name AS person FROM route r LEFT JOIN person p ON p.id=r.person_id WHERE ${scope} ORDER BY r.name`,
    args,
  )
  const routes: any[] = []
  for (let r of values(list)) {
    if (i?.area != null && i.area !== r.area) {
      continue
    }
    stops = await db.all(
      "SELECT s.id,s.name,s.address,s.lat,s.lng,s.area,s.phone,s.owner,s.owes,v.id AS visit,coalesce(v.state,'planned') AS state,\n            v.started_at AS started,v.steps_version,v.kind_id AS kind,v.rejected_why AS why\n            FROM route_stop x JOIN shop s ON x.shop_id=s.id LEFT JOIN visit v ON x.shop_id=v.shop_id AND x.route_id=v.route_id AND x.day=v.planned_on\n            WHERE x.route_id=? AND x.day=? AND s.closed_at IS NULL ORDER BY x.n",
      [r.id, r.scheduled],
    )
    for (let s of values(stops)) {
      v = await liveVisitSteps(db, s.kind, s.started ? s.steps_version : null)
      s.kind = v?.kind ?? null
      s.step_version = v?.number ?? null
      s.minutes = v?.minutes ?? 7
      if (link) {
        s.steps = v?.steps ?? []
      }
      delete s.steps_version
    }

    stats = fieldRouteStats(stops)
    if (!!nonempty(i?.too_long) && !stats.too_long) {
      continue
    }
    countsValue = await db.all(
      'SELECT day,count(*) AS n FROM route_stop WHERE route_id=? GROUP BY day ORDER BY day',
      [r.id],
    )
    routes.push(
      defaults(defaults(fields(r, ['id', 'name', 'person', 'person_id', 'kind', 'version', 'area']), stats), {
        day: r.scheduled,
        state: r.sent_at ? 'sent' : 'draft',
        counts: column(countsValue, 'n'),
        stops,
      }),
    )
  }
  if (link && !routes) {
    missing()
  }
  return { routes, people: link ? [] : await fieldStaff(c) }
}

export async function saveFieldRoute(
  c: Context,
  r: Row | null,
  name: string,
  area: string,
  person: string,
  day: string,
  shops: any,
  kind: string = 'normal',
): Promise<any> {
  let id
  let next
  const db = c.db
  const place = r?.place_id ?? shops?.[0]?.place_id ?? (await fieldPlace(c))
  const staff = column(await fieldStaff(c), null, 'id')
  if (!(staff?.[person] != null)) {
    bad('Choose a person with access to visits.')
  }
  const worker = await personnel(db, person)
  if (!can(worker, catalog()['visits.save_visit'], { place_id: place, person_id: person }).ok) {
    denied('This person cannot visit these shops.')
  }
  if (!String(name ?? '').trim() || !String(area ?? '').trim() || count(shops) > 200) {
    bad('Choose the area, route name and up to 200 shops.')
  }
  for (let shopValue of values(shops)) {
    if (shopValue.place_id !== place) {
      bad('Keep a route within one place.')
    }
  }
  const attributes: Row = {
    name,
    kind,
    person_id: person,
    area,
    place_id: place,
    scheduled: day,
    sent_at: null,
  }
  if (r) {
    id = r.id
    c.guard(r)
    c.version(r)
    if (
      await db.value('SELECT 1 FROM visit WHERE route_id=? AND planned_on=? AND started_at IS NOT NULL', [
        id,
        r.scheduled,
      ])
    ) {
      bad('This route has started. Add a new one.')
    }
    await db.sql("UPDATE link SET revoked_at=? WHERE kind='visits' AND about_id=? AND revoked_at IS NULL", [
      now(),
      id,
    ])
    await db.sql(
      "DELETE FROM visit WHERE route_id=? AND planned_on=? AND state='planned' AND started_at IS NULL",
      [id, r.scheduled],
    )
    await db.sql('DELETE FROM route_stop WHERE route_id=? AND day=?', [id, day])
    next = await c.update('route', id, attributes)
  } else {
    next = await c.add('route', attributes)
  }
  for (let [n, s] of values(shops).entries()) {
    await db.add('route_stop', { route_id: next.id, shop_id: s.id, day, n: n + 1 })
  }
  return defaults(
    defaults(fields(next, ['id', 'name', 'version', 'person_id', 'area']), {
      person: staff[person].name,
      state: 'draft',
      day,
      stops: shops,
    }),
    fieldRouteStats(shops),
  )
}

export async function editVisitRoute(c: Context): Promise<any> {
  let n
  let offset
  const db = c.db
  const i = c.input
  const r = i.route === 'new' ? null : ((await db.row('route', i.route)) ?? missing())
  if (r) {
    c.guard(r)
  }
  let day: any = r?.scheduled ?? (await payDate(db))
  if (i?.day != null) {
    n = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(i.day)
    offset = (n + 8 - Math.trunc(Number(dateString('N', timestamp(await payDate(db)))) || 0)) % 7
    day = await payDate(db, offset)
  }
  const ids =
    i?.shops ??
    column(
      await db.all('SELECT shop_id FROM route_stop WHERE route_id=? AND day=? ORDER BY n', [i.route, day]),
      'shop_id',
    )
  const shops = await sequential(values(many(ids, 200)), async (id: any) => await fieldShop(c, id))
  return await saveFieldRoute(
    c,
    r,
    i?.name ?? r?.name ?? '',
    i?.area ?? r?.area ?? '',
    i?.person ?? r?.person_id ?? '',
    day,
    shops,
    r?.kind ?? 'normal',
  )
}

export async function sendVisitRoute(c: Context): Promise<Row> {
  const db = c.db
  const id = c.input.route
  const r = (await db.row('route', id)) ?? missing()
  c.guard(r)
  c.version(r)
  if (r.sent_at || r.scheduled < (await payDate(db))) {
    bad('Choose a current unsent route.')
  }
  const person = await personnel(db, r.person_id)
  if (!can(person, catalog()['visits.save_visit'], r).ok) {
    denied('Choose a person who can visit shops.')
  }
  const checklist = await liveVisitSteps(db)
  if (!checklist) {
    bad('Publish a set of visit steps first.')
  }
  const shops = await db.all('SELECT shop_id FROM route_stop WHERE route_id=? AND day=? ORDER BY n', [
    id,
    r.scheduled,
  ])
  if (!nonempty(shops)) {
    bad('Add shops to the route.')
  }
  for (let s of values(shops)) {
    await fieldShop(c, s.shop_id)
    await c.add('visit', {
      shop_id: s.shop_id,
      planned_on: r.scheduled,
      person_id: r.person_id,
      route_id: id,
      kind_id: checklist.kind,
      state: 'planned',
    })
  }
  await c.update('route', id, { sent_at: now() })
  const link = await makeLink(
    db,
    'visits',
    id,
    r.person_id,
    Math.max(86400, timestamp(r.scheduled + ' +2 days') - unix()),
  )
  const url = await db.setting('public_url')
  if (url && person.phone) {
    await queueNotice(
      db,
      person.phone,
      'Your stops for ' + r.scheduled + ' are ready. ' + String(url).replace(/\/+$/, '') + '/#/v/' + link,
      'visits',
    )
  }
  return { id, person: person.name, link }
}

export async function catchUpRoute(c: Context): Promise<Row> {
  let s
  let existing
  let best
  let travel
  let cost
  let stops
  let name
  let area
  const db = c.db
  const i = c.input
  const day = i.day
  if (day < (await payDate(db))) {
    bad('Choose today or a later date.')
  }
  const shops: any[] = []
  for (let id of values(many(i.shops))) {
    s = await fieldShop(c, id)
    s.misses = await db.value(
      "SELECT count(*) FROM visit WHERE shop_id=? AND state IN ('missed','rejected','planned') AND planned_on>coalesce((SELECT max(planned_on) FROM visit WHERE shop_id=? AND state='done'),'')",
      [id, id],
    )
    shops.push(s)
  }
  shops.sort((a: any, b: any) => Number(b.misses) - Number(a.misses))
  const peopleValue: Row = Object.create(null)
  const left: any[] = []
  const routes: any[] = []
  const hours =
    i?.finish_by != null
      ? Math.max(
          0,
          Math.min(
            480,
            Math.trunc(Number(String(i.finish_by).slice(0, 0 + 2)) || 0) * 60 +
              Math.trunc(Number(String(i.finish_by).slice(3, 3 + 2)) || 0) -
              480,
          ),
        )
      : 480
  for (let p of values(await fieldStaff(c))) {
    if (!!nonempty(i?.people) && !values(i.people).includes(p.id)) {
      continue
    }
    if (
      await db.value("SELECT 1 FROM leave WHERE person_id=? AND state='yes' AND ? BETWEEN from_on AND to_on", [
        p.id,
        day,
      ])
    ) {
      continue
    }
    existing = await db.all(
      'SELECT s.lat,s.lng FROM route_stop rs JOIN shop s ON s.id=rs.shop_id JOIN route r ON rs.route_id=r.id WHERE r.person_id=? AND rs.day=? ORDER BY rs.n',
      [p.id, day],
    )
    p.room = hours - fieldRouteStats(existing).minutes
    p.current = existing ? last(existing) : p
    p.stops = []
    peopleValue[p.id] = p
  }
  for (let shopValue of values(shops)) {
    best = null
    travel = Number.MAX_SAFE_INTEGER
    for (let [id, p] of entries(peopleValue)) {
      if (count(p.stops) >= 16 || (p.place_id && p.place_id !== shopValue.place_id)) {
        continue
      }
      cost =
        7 + (knownPlace(p.current) && knownPlace(shopValue) ? Rules.distance(p.current, shopValue) * 0.0135 : 5)
      if (cost <= p.room && cost < travel) {
        best = id
        travel = cost
      }
    }
    if (!best) {
      left.push(shopValue)
      continue
    }
    peopleValue[best].room -= travel
    peopleValue[best].current = shopValue
    ;(peopleValue[best].stops ??= []).push(shopValue)
  }
  for (let p of values(peopleValue)) {
    stops = p.stops
    if (!nonempty(stops)) {
      continue
    }
    name = p.name + ' · Catch-up'
    area = stops[0].area
    routes.push(
      i.dry_run
        ? defaults(
            defaults({ name, area, stops, day }, { person: p.name, person_id: p.id }),
            fieldRouteStats(stops),
          )
        : await saveFieldRoute(c, null, name, area, p.id, day, stops, 'catch_up'),
    )
  }
  return { routes, left }
}

export async function balanceRoutes(c: Context): Promise<Row> {
  let stop
  let best
  let least
  let m
  let r
  let shops
  const db = c.db
  const i = c.input
  const limitValue = i.most_hours * 60
  const moves: any[] = []
  const changed: Row = Object.create(null)
  const routes = values(values((await fieldRoutes(c)).routes).filter((r: any) => r.state === 'draft'))
  for (let [index, route] of values(routes).entries()) {
    while (routes[index].minutes > limitValue && count(routes[index].stops) > 1) {
      stop = last(routes[index].stops)
      best = null
      least = Number.MAX_SAFE_INTEGER
      for (let [n, p] of values(routes).entries()) {
        if (index === n || p.day !== route.day || p.minutes >= limitValue) {
          continue
        }
        m = fieldRouteStats([...p.stops, stop]).minutes
        if (m <= limitValue && m < least) {
          best = n
          least = m
        }
      }
      if (best == null) {
        break
      }
      routes[index].stops.pop()
      ;(routes[best].stops ??= []).push(stop)
      routes[index].minutes = fieldRouteStats(routes[index].stops).minutes
      routes[best].minutes = least
      moves.push({ shop: stop.name, from: route.name, to: routes[best].name })
      changed[index] = changed[best] = true
    }
  }
  if (!i.dry_run) {
    for (let n of values(Object.keys(changed))) {
      r = routes[n]
      shops = await sequential(values(r.stops), async (s: any) => await fieldShop(c, s.id))
      await saveFieldRoute(c, await db.row('route', r.id), r.name, r.area, r.person_id, r.day, shops, r.kind)
    }
  }
  return { moves }
}
