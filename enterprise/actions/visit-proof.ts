import { can } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, catalog, decode, denied, encode, fail, fields, missing, now } from '../core.js'
import { type Database } from '../database.js'
import { payDate, timestamp } from '../dates.js'
import { photoPrint, privateFile, usedBefore } from '../files.js'
import { column, count, defaults, nonempty, numeric, roundMoney, values } from '../records.js'
import { Rules } from '../rules.js'
import { queueNotice } from '../sessions.js'
import { knownPlace } from './field-routes.js'
import { fieldShop, fieldStaff } from './visits.js'

export function stepsView(r: Row): Row {
  return {
    id: r.kind_id + '-' + r.version,
    kind: r.kind_id,
    number: r.version,
    name: r.name,
    description: r.what_for,
    minutes: decode(r.words)?.minutes ?? 7,
    steps: decode(r.steps),
    state: r.state,
    from: r.from_on,
  }
}

export async function liveVisitSteps(
  db: Database,
  kind: string | null = null,
  version: number | null = null,
): Promise<any | null> {
  const row = await db.one(
    "SELECT s.*,k.name,k.what_for FROM visit_steps s JOIN visit_kind k ON k.id=s.kind_id WHERE (?::text IS NULL OR s.kind_id=?)\n        AND ((?::text IS NOT NULL AND s.version=?) OR (?::text IS NULL AND s.state='live' AND s.from_on<=?)) ORDER BY k.rowid ASC,s.version DESC LIMIT 1",
    [kind, kind, version, version, version, await payDate(db)],
  )
  return row ? stepsView(row) : null
}

export async function visitSteps(c: Context): Promise<Row> {
  let n
  let row
  let phoneValue
  let id
  const db = c.db
  const i = c.input
  let kind: any = i?.kind ?? null
  if (c.name === 'visits.list_steps') {
    n = i?.version ?? null
    return values(
      await db.all(
        'SELECT s.*,k.name,k.what_for FROM visit_steps s JOIN visit_kind k ON k.id=s.kind_id\n            WHERE (?::text IS NULL OR s.kind_id=?) AND (?::text IS NULL OR s.version=?) ORDER BY k.rowid,s.version',
        [kind, kind, n, n],
      ),
    ).map(stepsView)
  }
  if (c.name === 'visits.publish') {
    row =
      (await db.one("SELECT * FROM visit_steps WHERE kind_id=? AND version=? AND state='draft'", [
        kind,
        i.version,
      ])) ?? missing()
    if (i.from < (await payDate(db))) {
      bad('Choose a start date from today onwards.')
    }
    await db.sql("UPDATE visit_steps SET state='live',from_on=? WHERE kind_id=? AND version=?", [
      i.from,
      kind,
      row.version,
    ])
    await c.update('visit_kind', kind, { live_version: row.version })
    for (let p of values(await fieldStaff(c))) {
      if (i?.to_people != null && !values(i.to_people).includes(p.id)) {
        continue
      }
      phoneValue = ((await db.row('person', p.id)) ?? missing()).phone
      if (phoneValue) {
        await queueNotice(
          db,
          phoneValue,
          'Updated visit steps start on ' + i.from + '. Open your route with a connection.',
          'visits',
        )
      }
    }
    return { number: row.version, from: i.from }
  }
  const description = i?.describe ?? ''
  const steps = i?.steps ?? []
  if (!nonempty(steps)) {
    for (let text of values(String(description).split(new RegExp('[.\\n]+', '')))) {
      if (!String(text ?? '').trim()) {
        continue
      }
      steps.push({
        id: 'step-' + count(steps),
        type: new RegExp('photo', 'i').test(text)
          ? 'photo'
          : new RegExp('count', 'i').test(text)
            ? 'number'
            : 'text',
        label: String(text ?? '').trim(),
        must: true,
      })
    }
  }
  if (!nonempty(steps) || count(steps) > 40 || !Array.isArray(steps)) {
    bad('Choose one to 40 steps.')
  }
  const seen: Row = Object.create(null)
  for (let step of values(steps)) {
    id = step?.id ?? ''
    if (
      !(typeof id === 'string') ||
      !new RegExp('^[a-z][a-z0-9-]{0,39}$', 'i').test(id) ||
      seen?.[id] != null ||
      !(typeof (step?.label ?? null) === 'string') ||
      !String(step.label ?? '').trim() ||
      !values(['choice', 'text', 'number', 'photo', 'yes']).includes(step?.type ?? '') ||
      !(typeof (step?.must ?? null) === 'boolean')
    ) {
      bad('Give each step a separate name, label and type.')
    }
    seen[id] = true
  }
  if (kind) {
    ;(await db.row('visit_kind', kind)) ?? missing()
    await c.update('visit_kind', kind, defaults({ what_for: description }, fields(i, ['name'])))
  } else {
    kind = (await c.add('visit_kind', { name: i?.name ?? 'Shop visit', what_for: description })).id
  }
  const number =
    1 + Math.trunc(Number(await db.value('SELECT max(version) FROM visit_steps WHERE kind_id=?', [kind])) || 0)
  await db.add('visit_steps', {
    kind_id: kind,
    version: number,
    steps: encode(steps),
    words: encode({ minutes: i?.minutes ?? 7, shop_kind: i?.shop_kind ?? null }),
    made_by: c.who.id,
    state: 'draft',
  })
  return { kind, number }
}

export function validMarks(marks: any): any {
  if (!Array.isArray(marks) || count(marks) > 1000) {
    bad('Use up to 1,000 marks.')
  }
  for (let m of values(marks)) {
    if (!(typeof (m?.tag ?? null) === 'string') || String(m.tag ?? '').length > 140) {
      bad('Name the item you marked.')
    }
    for (let k of ['x', 'y']) {
      if (!numeric(m?.[k] ?? null) || m[k] < 0 || m[k] > 1) {
        bad('Keep marks inside the photo.')
      }
    }
  }
  return marks
}

export async function recordVisit(c: Context): Promise<Row> {
  let r
  let s
  let phoneValue
  let steps
  let p
  let coords
  let metres
  let accuracy
  let flags: Row
  let k
  let v
  let file
  let print
  let previous
  let counted
  const i = c.input
  const db = c.db
  const id = c.who.id
  const link = c.who.link ?? null
  if (c.name === 'visits.reject') {
    r = (await db.row('visit', i.visit)) ?? missing()
    s = await fieldShop(c, r.shop_id)
    c.guard(defaults(r, { place_id: s.place_id }))
    c.version(r)
    if (!String(i.why ?? '').trim() || r.state !== 'done') {
      bad('Choose a completed visit and give a reason.')
    }
    await c.update('visit', r.id, { state: 'rejected', rejected_why: i.why })
    await c.add('ticket', {
      code: 'T-' + (await db.serial('ticket', 100)),
      kind: 'Visit review',
      shop_id: s.id,
      text: i.why,
      state: 'open',
      opened_by: id,
      opened_at: now(),
      who_id: r.person_id,
      route_id: r.route_id,
    })
    phoneValue = ((await db.row('person', r.person_id)) ?? missing()).phone
    if (phoneValue) {
      await queueNotice(
        db,
        phoneValue,
        'Visit at ' + s.name + ' needs another look. ' + i.why + ' Reply to your supervisor.',
        'visits',
      )
    }
    return { id: r.id, state: 'rejected' }
  }
  s = await fieldShop(c, i.shop)
  r =
    (await db.one(
      "SELECT v.* FROM visit v JOIN route r ON v.route_id=r.id AND v.planned_on=r.scheduled\n        WHERE v.shop_id=? AND v.person_id=? AND v.state='planned' AND (?::text IS NULL OR v.route_id=?) ORDER BY v.planned_on LIMIT 1",
      [s.id, id, link?.about_id ?? null, link?.about_id ?? null],
    ))
  if (!r) {
    const prior=link && await db.one('SELECT id,state,started_at,steps_version FROM visit WHERE shop_id=? AND route_id=? AND person_id=? ORDER BY planned_on DESC LIMIT 1',[s.id,link.about_id,id])
    if (prior) fail('conflict','This visit has already changed.',{theirs:prior})
    missing()
  }
  c.guard(defaults(r, { place_id: s.place_id }))
  c.version(r)
  if (c.name === 'visits.check_in') {
    if (r.started_at) {
      fail('conflict','You already checked in here.',{theirs:fields(r,['id','state','started_at','steps_version'])})
    }
    steps = (await liveVisitSteps(db, r.kind_id, i.version??null)) ?? missing()
    if (steps.state==='draft'||!steps.from||steps.from>await payDate(db)) bad('Choose published steps.')
    p = i.place
    coords = knownPlace(p) ? fields(p, ['lat', 'lng']) : []
    metres = coords && knownPlace(s) ? Math.trunc(Number(roundMoney(Rules.distance(s, p))) || 0) : null
    accuracy = numeric(p?.accuracy_m ?? null) && p.accuracy_m >= 0 ? p.accuracy_m : 9999
    flags = { far: metres !== null && metres > 100, weak: accuracy > 50 || !coords }
    flags.marked = flags.far || flags.weak
    await c.update(
      'visit',
      r.id,
      defaults(
        {
          started_at: i.at,
          metres_away: metres,
          accuracy_m: accuracy,
          open_state: i.open,
          steps_version: steps.number,
          location_note: p?.why ?? null,
          state: i.open === 'open' ? 'planned' : 'missed',
          missed_why: i.open === 'open' ? null : String(i.open).replaceAll('_', ' '),
        },
        coords,
      ),
    )
    return defaults({ metres, flags }, { id: r.id, number: steps.number })
  }
  if (r.started_at && (r.started_at!==i.started || r.steps_version!==i.version))
    fail('conflict','This visit started with different steps or a different time.',{theirs:fields(r,['id','state','started_at','steps_version'])})
  if (
    !r.started_at ||
    r.started_at !== i.started ||
    timestamp(i.ended) < timestamp(i.started) ||
    r.kind_id !== i.kind ||
    r.steps_version !== i.version
  ) {
    bad('Use the time and steps from check-in.')
  }
  steps = (await liveVisitSteps(db, r.kind_id, r.steps_version)) ?? missing()
  const photos = i?.photos ?? []
  const defaultsValue = await db.setting('first_rules', [])
  if (!!nonempty(defaultsValue?.photo_required) && !nonempty(photos)) {
    bad('Take a service photo before finishing.')
  }
  if (count(photos) > 40) {
    bad('Limit a visit to 40 photos.')
  }
  const allowed: any[] = []
  for (let step of values(steps.steps)) {
    k = step.id
    v = i?.answers?.[k] ?? null
    if (step.type === 'photo') {
      allowed.push(k)
    }
    if (
      step.must &&
      (step.type === 'photo' ? !values(column(photos, 'step')).includes(k) : v == null || v === '')
    ) {
      bad('Finish ' + step.label + ' first.')
    }
    if (step.type === 'number' && v != null && (!Number.isSafeInteger(v) || v < 0)) {
      bad('Check the counts.')
    }
  }
  for (let p of values(photos)) {
    if (
      !values(allowed).includes(p?.step ?? null) ||
      (p?.live ?? false) !== true ||
      !(typeof (p?.file ?? null) === 'string')
    ) {
      bad('Take a photo here.')
    }
    file = await privateFile(db, c.who, p.file, 'visit')
    print = await photoPrint(file.path)
    previous = await usedBefore(db, print)
    counted = p?.counted ?? 0
    if (!Number.isSafeInteger(counted) || counted < 0) {
      bad('Enter the count first.')
    }
    await c.add('photo', {
      visit_id: r.id,
      file_id: file.id,
      taken_at: i.ended,
      live: 1,
      print,
      used_before: previous,
      counted,
      marks: encode(validMarks(p?.marks ?? [])),
      tag: p.step,
    })
  }
  await c.update('visit', r.id, { state: 'done', ended_at: i.ended, sent_at: now(), answers: encode(i.answers) })
  if (
    (defaultsValue?.callback_every ?? 0) > 0 &&
    (await db.serial('completed_visits')) % defaultsValue.callback_every === 0
  ) {
    await c.add('ticket', {
      code: 'T-' + (await db.serial('ticket', 100)),
      kind: 'Call back',
      shop_id: s.id,
      text: 'Call to confirm the visit.',
      state: 'open',
      opened_by: id,
      opened_at: now(),
      who_id: await db.setting('owner'),
      route_id: r.route_id,
    })
  }
  return { id: r.id, state: 'done' }
}

export async function canReadVisitFile(db: Database, who: Row, id: string): Promise<boolean> {
  const row = await db.one(
    'SELECT v.person_id,s.place_id FROM photo p JOIN visit v ON v.id=p.visit_id JOIN shop s ON v.shop_id=s.id WHERE p.file_id=?',
    [id],
  )
  return nonempty(row) && can(who, catalog()['visits.find_photos'], row).ok
}

export async function visitPhotos(c: Context): Promise<Row> {
  let scope
  let args
  let rows
  let r
  let phoneValue
  const i = c.input
  const db = c.db
  if (c.who.link != null) {
    denied('A supervisor reviews the photo.')
  }
  ;[scope, args] = c.scope('s.place_id', null, null, 'v.person_id')
  const select = `SELECT p.*,v.planned_on AS day,v.person_id,s.name,s.area,s.id AS shop,s.place_id FROM photo p JOIN visit v ON p.visit_id=v.id JOIN shop s ON s.id=v.shop_id WHERE (${scope})`
  if (c.name === 'visits.find_photos') {
    rows = []
    each0: for (let r of values(await db.all(select + ' ORDER BY p.rowid DESC', args))) {
      if (
        (i?.from != null && i.from > r.day) ||
        (i?.to != null && i.to < r.day) ||
        (!!nonempty(i?.odd) && !r.used_before)
      ) {
        continue
      }
      for (let k of ['shop', 'tag', 'area']) {
        if (i?.[k] != null && i[k] !== r[k]) {
          continue each0
        }
      }
      rows.push(
        defaults(fields(r, ['id', 'shop', 'day', 'name', 'area', 'state', 'suggested', 'counted', 'version']), {
          visit: r.visit_id,
          file: r.file_id,
          marks: decode(r.marks),
          reason: r.used_before ? 'Used before' : 'Review count',
        }),
      )
    }
    return rows
  }
  r = (await db.one(select + ' AND p.id=?', [...args, i.photo])) ?? missing()
  c.guard(r)
  c.version(r)
  if (r.state !== 'new') {
    bad('This photo has already been reviewed.')
  }
  const marks = validMarks(i?.marks ?? decode(r.marks))
  const state =
    i.result === 'fix_count'
      ? 'fixed'
      : i.result === 'new_photo'
        ? 'asked_again'
        : i.result === 'accept'
          ? 'accepted'
          : bad('Choose a valid option.')
  const products = values(marks).filter((m: any) => !values(['Rival strips', 'Our rack']).includes(m.tag))
  await c.update('photo', r.id, {
    marks: encode(marks),
    counted: state === 'fixed' ? count(products) : r.counted,
    state,
    note: i?.note ?? null,
    reviewed_by: c.who.id,
  })
  if (state === 'asked_again') {
    phoneValue = ((await db.row('person', r.person_id)) ?? missing()).phone
    if (phoneValue) {
      await queueNotice(db, phoneValue, 'Take a new photo at ' + r.name + '. ' + (i?.note ?? ''), 'visits')
    }
  }
  return { id: r.id, state }
}
