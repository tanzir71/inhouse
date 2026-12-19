import { can, isAssistant, personnel, phone, scopeAllows, validate } from '../access.js'
import { Context } from '../actions.js'
import {
  type Row,
  bad,
  catalog,
  contract,
  decode,
  denied,
  encode,
  fail,
  fields,
  missing,
  now,
  uid,
} from '../core.js'
import { type Database, company } from '../database.js'
import { dateString } from '../dates.js'
import { backupList } from '../backup.js'
import { backup, restoreBackup, systemCheck } from '../operations.js'
import { column, count, defaults, entries, nonempty, sequential, unique, values } from '../records.js'
import { queueNotice, revoke } from '../sessions.js'
import { assistants, requests, reviews } from './approvals.js'
import { appKeys } from './apps.js'
import { knownPlace } from './field-routes.js'
import { roleChecks } from './role-guard.js'

export async function access(c: Context): Promise<any> {
  const i = c.input
  const db = c.db
  if (c.action.places === 'all' && !['access.ask', 'access.list_actions'].includes(c.name)
      && c.scope('NULL')[0] !== 'TRUE') denied('This action requires company-wide access.')
  switch (String(c.name).slice(7)) {
    case 'list_apps':
    case 'connect_app':
    case 'stop_app':
      return await appKeys(c)
    case 'list_limits':
      return defaults(await db.setting('two_people_over', []), contract('roles').two_people_over)
    case 'set_map':
      return await setMap(c)
    case 'resolve_conflict':
      return await resolveConflict(c)
    case 'log':
      return await listLog(c)
    case 'list_actions':
      return values(
        values(catalog()).filter((a: any) => !(i?.tool != null) || String(a.name).startsWith(i.tool + '.')),
      )
    case 'list_roles':
    case 'draft_role':
    case 'change_role':
    case 'set_limits':
      return await roles(c)
    case 'list_people':
    case 'who_can':
    case 'explain':
    case 'invite':
    case 'change_person':
    case 'remove_person':
      return await people(c)
    case 'list_places':
    case 'change_place':
      return await places(c)
    case 'ask':
    case 'take_back':
    case 'list_approvals':
      return await requests(c)
    case 'start_review':
    case 'list_reviews':
    case 'review':
      return await reviews(c)
    case 'connect_assistant':
    case 'stop_assistant':
    case 'list_assistants':
      return await assistants(c)
    case 'system_check':
      return await systemCheck(db, i?.part ?? null)
    case 'list_backups':
      return backupList(db)
    case 'schedule_backups': {
      const previous = await db.setting('nightly_backup',{})
      await db.set('nightly_backup',{by:c.who.id,enabled:i.enabled,last:previous.last})
      return {enabled:i.enabled}
    }
    case 'backup':
      return !!nonempty(c.options.dry_run) || c.waiting
        ? { preview: 'Create a private backup' }
        : await backup(db, true, i.note?.trim())
    case 'restore':
      return !!nonempty(c.options.dry_run) || c.waiting
        ? { preview: 'Restore into a separate private folder' }
        : await restoreBackup(c)
    default:
      return denied()
  }
}

export async function setMap(c: Context): Promise<Row> {
  if (!values(column(c.who.grants ?? [], 'role')).includes('owner') || isAssistant(c.who, c.via)) {
    denied()
  }
  const url = String(c.input.url ?? '').trim()
  const credit = String(c.input.credit ?? '').trim()
  if (url) {
    if (!new RegExp('^https://[a-zA-Z0-9.-]+/[a-zA-Z0-9_./{}-]+$', '').test(url) || !credit) {
      bad('Enter the HTTPS tile address and map credit.')
    }
    for (let key of ['{x}', '{y}', '{z}']) {
      if (!String(url).includes(key)) {
        bad('Include {x}, {y} and {z} in the tile address.')
      }
    }
  }
  await c.db.set('map_tiles', url ? { url, credit } : null)
  return { configured: nonempty(url) }
}

export async function listLog(c: Context): Promise<Row> {
  let scope
  let args
  const i = c.input
  const db = c.db
  ;[scope, args] = c.scope('l.place_id', null, null, 'l.person_id')
  const where: any[] = [`(${scope})`]
  for (let [key, test] of entries({
    who: 'l.person_id=?',
    action: 'l.action=?',
    from: 'l.at>=?',
    to: 'l.at<=?',
    parcel: 'l.about_code=?',
  })) {
    if (i?.[key] != null) {
      where.push(test)
      args.push(i[key])
    }
  }
  const conditions = values(where).join(' AND ')
  const total = Math.trunc(Number(await db.value(`SELECT count(*) FROM log l WHERE ${conditions}`, args)) || 0)
  const rows = await db.all(
    `SELECT l.n AS id,l.says,l.at,l.action,l.result,l.why,l.via,l.undo_until,l.undone_by,l.person_id AS person,h.name AS place,
        coalesce(a.name || ', for ','') || coalesce(p.name,'Visitor') AS author
        FROM log l LEFT JOIN place h ON l.place_id=h.id LEFT JOIN person p ON p.id=l.person_id LEFT JOIN assistant a ON a.id=l.assistant_id
        WHERE ${conditions} ORDER BY l.n DESC LIMIT 50 OFFSET ?`,
    [...args, ((i?.page ?? 1) - 1) * 50],
  )
  const conflicts: any[] = []
  if (!isAssistant(c.who, c.via) && values(column(c.who.grants ?? [], 'role')).includes('owner')) {
    for (let r of values(await db.all('SELECT * FROM edit_conflict WHERE done_at IS NULL ORDER BY at LIMIT 50'))) {
      conflicts.push(defaults(fields(r, ['id', 'at', 'action', 'who']), decode(db.open(r.payload))))
    }
  }
  return { total, rows, conflicts }
}

export async function resolveConflict(c: Context): Promise<Row> {
  if (isAssistant(c.who, c.via) || !values(column(c.who.grants ?? [], 'role')).includes('owner')) {
    denied()
  }
  const r = (await c.db.lockedRow('edit_conflict', c.input.conflict)) ?? missing()
  if (r.done_at) {
    fail('too_late', 'This conflict was already reviewed.')
  }
  const decision = String(c.input.why ?? '').trim()
  if (!decision) {
    bad('Record how you resolved the difference.')
  }
  await c.update('edit_conflict', r.id, { done_at: now(), done_by: c.who.id, decision })
  c.says = 'Resolved a phone conflict for ' + r.action + '. ' + decision
  return { resolved: r.id }
}

export async function protectOwner(db: Database, person: string): Promise<void> {
  const owners = await db.all(
    "SELECT DISTINCT p.id FROM person p JOIN grant_ g ON p.id=g.person_id WHERE g.role_id='owner' AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND p.state='active'",
    [now()],
  )
  if (count(owners) === 1 && owners[0].id === person) {
    denied('Keep at least one active owner.')
  }
}

export async function allowedRole(c: Context, role: string, placesValue: Row): Promise<any> {
  let r
  let ok
  r = (await c.db.row('role', role)) ?? missing()
  if (!r.version || r.off_at || r.scope === 'own_records') {
    bad('Choose an active staff role. Invite shop people from their shop page.')
  }
  if (!nonempty(placesValue) && r.scope !== 'all') {
    bad('Choose a place for this role.')
  }
  const owner = values(column(c.who.grants ?? [], 'role')).includes('owner')
  if (!owner) {
    if (r.scope === 'all' || role === 'owner') {
      denied('Ask an owner to assign access across all places.')
    }
    for (let permission of values(decode(r.can))) {
      for (let place of values(nonempty(placesValue) ? placesValue : [null])) {
        ok = false
        for (let grant of values(c.who.grants)) {
          if (!grant.until_at && ['all','own'].includes(grant.scope) &&
              values(grant.can).includes(permission) && scopeAllows(c.who, grant, null, place)) {
            ok = true
          }
        }
        if (!ok) {
          denied('Only give permissions you hold at these places.')
        }
      }
    }
  }
  for (let id of values(placesValue)) {
    if (
      !(typeof id === 'string') ||
      !(await c.db.value('SELECT 1 FROM place WHERE id=? AND closed_at IS NULL AND company_id=?', [
        id,
        c.who.company,
      ]))
    ) {
      missing()
    }
    c.guard(null, 0, id)
  }
  return r
}

export async function addGrants(
  c: Context,
  person: string,
  role: string,
  placesValue: Row,
  until: string | null = null,
): Promise<void> {
  let r
  const db = c.db
  r = await allowedRole(c, role, placesValue)
  if (until && until < dateString('Y-m-d')) {
    bad('Choose a future end date.')
  }
  for (let id of values(unique(nonempty(placesValue) ? placesValue : [null]))) {
    await c.add('grant_', {
      person_id: person,
      place_id: id,
      role_id: role,
      given_at: now(),
      given_by: c.who.id,
      until_at: until ? until + 'T23:59:59Z' : null,
    })
  }
  if (role === 'rider' && nonempty(placesValue)) {
    if (await db.row('rider', person, 'person_id')) {
      await c.update('rider', person, { hub_id: placesValue[0], paused_at: null }, 'person_id')
    } else {
      await c.add(
        'rider',
        {
          person_id: person,
          hub_id: placesValue[0],
          vehicle: 'Motorbike',
          per_parcel: 12000,
          per_km: 800,
          cash_limit: decode(r.limits)?.cash_in_hand ?? 6000000,
        },
        'person_id',
      )
    }
  } else if (await db.row('rider', person, 'person_id')) {
    await c.update('rider', person, { paused_at: now() }, 'person_id')
  }
}

export async function staffScope(c: Context, id: string): Promise<any> {
  const p =
    (await c.db.one('SELECT id,name,phone,state,version,company_id FROM person WHERE company_id=? AND id=?', [
      c.who.company,
      id,
    ])) ?? missing()
  if (await c.db.row('merchant_person', id, 'person_id')) {
    missing()
  }
  const grants = await c.db.all(
    'SELECT g.*,r.scope FROM grant_ g JOIN role r ON r.id=g.role_id WHERE person_id=? AND ended_at IS NULL',
    [id],
  )
  for (let grant of values(grants)) {
    if (!grant.place_id && c.scope('NULL')[0] !== 'TRUE') {
      missing()
    }
    c.guard(p, 0, grant.place_id)
  }
  if (!nonempty(grants) && c.scope('NULL')[0] !== 'TRUE') {
    missing()
  }
  return p
}

export async function people(c: Context): Promise<any> {
  let added
  let phoneValue
  let email
  let p
  let a
  let answer
  let id
  let role
  let locations
  let to
  let scope
  let args
  let decision
  const i = c.input
  const db = c.db
  if (c.name === 'access.invite') {
    if (!i.people || count(i.people) > 500) {
      bad('Invite one to 500 people.')
    }
    await allowedRole(c, i.role, i.places)
    added = []
    for (let row of values(i.people)) {
      if (
        !(row != null && typeof row === 'object') ||
        !(typeof (row?.name ?? null) === 'string') ||
        String(row.name ?? '').trim() === ''
      ) {
        bad('Enter each person’s name.')
      }
      phoneValue = phone(validate({ type: 'string', format: 'phone' }, row?.phone ?? null, 'phone'))
      if (await db.value('SELECT 1 FROM person WHERE phone=?', [phoneValue])) {
        bad('One of these numbers is already on file.')
      }
      email = row?.email != null ? validate({ type: 'string', format: 'email' }, row.email, 'email') : null
      p = await c.add('person', {
        company_id: c.who.company,
        name: row.name,
        phone: phoneValue,
        email,
        state: 'invited',
      })
      await addGrants(c, p.id, i.role, i.places, i?.until ?? null)
      await queueNotice(
        db,
        phoneValue,
        'You have been invited to ' + (await company(db)).name + '. Use this phone number to sign in.',
        'invitation',
        email,
      )
      added.push({ id: p.id, name: p.name })
    }
    return { invited: added }
  }
  if (c.name === 'access.explain') {
    p = await staffScope(c, i.person)
    if (p.state !== 'active') {
      return { ok: false, reason: 'This person is not active.' }
    }
    a = catalog()?.[i.action] ?? missing()
    answer = can(await personnel(db, p.id), a, null, i?.place ?? null)
    return defaults(answer, {
      reason: answer.ok ? 'An active grant covers this action.' : 'No active grant covers this action here.',
    })
  }
  if (values(['access.change_person', 'access.remove_person']).includes(c.name)) {
    p = await staffScope(c, i.person)
    id = p.id
    c.version(p)
    await protectOwner(db, id)
    if (id === c.who.id || id === c.approver?.id) {
      denied('Ask a different person to change your access.')
    }
    if (c.name === 'access.change_person') {
      role =
        i?.role ??
        (await db.value('SELECT role_id FROM grant_ WHERE person_id=? AND ended_at IS NULL LIMIT 1', [id]))
      locations =
        i?.places ??
        column(
          await db.all(
            'SELECT place_id FROM grant_ WHERE person_id=? AND ended_at IS NULL AND place_id IS NOT NULL',
            [id],
          ),
          'place_id',
        )
      if (!role) {
        bad('Choose a role.')
      }
      await db.sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL', [now(), id])
      await addGrants(c, id, role, locations, i?.until ?? null)
      await c.update('person', id, [])
      await revoke(db, id)
      return { id, role, places: locations }
    }
    if (p.state === 'left') bad('This person has already left.')
    to = await staffScope(c, i.work_goes_to)
    if (to.id === id || to.state !== 'active') {
      bad('Choose someone active to take the work.')
    }
    await c.update('person', id, { state: 'left', left_on: i.last_day })
    await db.sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL', [now(), id])
    await revoke(db, id)
    await db.sql('UPDATE passkey SET revoked_at=? WHERE person_id=? AND revoked_at IS NULL', [now(), id])
    await db.sql("UPDATE ticket SET who_id=? WHERE who_id=? AND state<>'done'", [to.id, id])
    await db.sql('UPDATE route SET person_id=?,version=version+1 WHERE person_id=?', [to.id, id])
    await db.sql("UPDATE visit SET person_id=? WHERE person_id=? AND state='planned'", [to.id, id])
    await db.sql("UPDATE case_ SET owner_id=? WHERE owner_id=? AND state<>'decided'", [to.id, id])
    await db.sql("UPDATE run SET rider_id=?,version=version+1 WHERE rider_id=? AND state IN ('draft','planned')", [
      to.id,
      id,
    ])
    await db.sql("UPDATE pickup SET rider_id=?,version=version+1 WHERE rider_id=? AND state IN ('asked','planned')", [to.id,id])
    await db.sql('UPDATE rider SET paused_at=? WHERE person_id=?', [now(),id])
    await db.set('last_pay_' + id, { by: to.id, last_day: i.last_day, state: 'needs_count' })
    return { removed: id, work_goes_to: to.id }
  }
  ;[scope, args] = c.scope('g.place_id', null, null, 'p.id')
  const where: any[] = [
    `(${scope})`,
    'p.company_id=?',
    'NOT EXISTS(SELECT 1 FROM merchant_person mp WHERE mp.person_id=p.id)',
  ]
  args.push(c.who.company)
  for (let [key, col] of entries({ place: 'g.place_id', role: 'g.role_id' })) {
    if (i?.[key] != null) {
      where.push(`${col}=?`)
      args.push(i[key])
    }
  }
  if (i?.text != null) {
    where.push("strpos(lower(p.name||' '||coalesce(p.phone,'')),lower(?))>0")
    args.push(i.text)
  }
  const rows = await db.all(
    'SELECT DISTINCT p.id,p.name,p.phone,p.state,p.version,p.joined_on,p.left_on,p.language FROM person p LEFT JOIN grant_ g ON g.person_id=p.id AND g.ended_at IS NULL WHERE ' +
      values(where).join(' AND ') +
      ' ORDER BY p.name',
    args,
  )
  const result: any[] = []
  for (let p of values(rows)) {
    if (c.name === 'access.who_can') {
      if (p.state !== 'active') {
        continue
      }
      decision = can(await personnel(db, p.id), catalog()?.[i.action] ?? missing(), null, i?.place ?? null)
      if (decision.ok) {
        result.push(fields(p, ['id', 'name']))
      }
      continue
    }
    p.grants = []
    for (let g of values(
      await db.all('SELECT id,role_id,place_id,until_at FROM grant_ WHERE person_id=? AND ended_at IS NULL', [
        p.id,
      ]),
    )) {
      if (!can(c.who, c.action, null, g.place_id).ok) {
        continue
      }
      ;(p.grants ??= []).push({
        id: g.id,
        role: g.role_id,
        places: values(values([g.place_id]).filter(nonempty)),
        until: g.until_at,
      })
    }
    p.active = p.state === 'active'
    if (c.who.assistant != null && !c.who.assistant.names_and_phones) {
      p.name = 'Hidden'
      delete p.phone
    }
    result.push(p)
  }
  return result
}

export async function places(c: Context): Promise<any> {
  let where
  let args
  const db = c.db
  const i = c.input
  if (c.name === 'access.list_places') {
    ;[where, args] = c.scope('id')
    return await db.all(
      `SELECT id,name,area,kind,lat,lng,manager_id,version FROM place WHERE (${where}) AND company_id=? AND closed_at IS NULL AND strpos(lower(name),lower(?))>0 ORDER BY name`,
      [...args, c.who.company, i?.text ?? ''],
    )
  }
  let data: any = fields(i, ['kind', 'name'])
  if (!String(i.name ?? '').trim()) {
    bad('Give this place a name.')
  }
  if (i?.area != null) {
    data.area = encode(i.area)
    if (i?.area?.lat != null && i?.area?.lng != null) {
      if (!knownPlace(i.area)) {
        bad('Check the latitude and longitude.')
      }
      data = defaults(data, fields(i.area, ['lat', 'lng']))
    }
  }
  if (i?.closed != null) {
    data.closed_at = i.closed ? now() : null
  }
  if (!(i?.place != null)) {
    return await c.add('place', defaults(data, { company_id: c.who.company }))
  }
  const row = (await db.row('place', i.place)) ?? missing()
  c.guard(row, 0, row.id)
  c.version(row)
  if (!!nonempty(i?.closed) && row.id === (await db.setting('default_place'))) {
    bad('Choose another primary workplace first.')
  }
  return await c.update('place', row.id, data)
}

export async function roles(c: Context): Promise<any> {
  let rows
  let canValue
  let role
  let limits
  let checksValue
  let version
  let r
  const db = c.db
  const i = c.input
  if (c.name === 'access.list_roles') {
    rows =
      i?.role != null
        ? [(await db.row('role', i.role)) ?? missing()]
        : await db.all('SELECT * FROM role WHERE off_at IS NULL ORDER BY name')
    return await sequential(values(rows), async (r: any) =>
      defaults(fields(r, ['id', 'name', 'version']), {
        where: r.scope,
        can: decode(r.can),
        limits: decode(r.limits),
        draft: (await db.value('SELECT max(version) FROM role_version WHERE role_id=? AND version>?', [
          r.id,
          r.version,
        ]))
          ? await db.value('SELECT max(version) FROM role_version WHERE role_id=? AND version>?', [
              r.id,
              r.version,
            ])
          : null,
      }),
    )
  }
  if (c.name === 'access.set_limits') {
    for (let [action, value] of entries(i.limits)) {
      if (!nonempty(catalog()?.[action]?.asks_a_person) || !Number.isSafeInteger(value) || value < 0) {
        bad('Choose an action and a whole limit.')
      }
    }
    if (!(await db.row('setting', 'two_people_over', 'name'))) {
      await db.set('two_people_over', contract('roles').two_people_over)
    }
    await c.update('setting', 'two_people_over', { value: encode(i.limits) }, 'name')
    return i.limits
  }
  const id = i?.role ?? uid()
  if (id === 'owner') {
    denied('The owner role must retain control of the workspace.')
  }
  if (c.name === 'access.draft_role') {
    canValue = Object.keys(Object.fromEntries(Object.entries(i.can).filter(([, enabled]) => enabled === true)))
    if (nonempty(values(canValue).filter((item) => !values(column(catalog(), 'needs')).includes(item)))) {
      bad('Choose permissions from the action list.')
    }
    role = await db.row('role', id)
    limits = i?.limits ?? decode(role?.limits ?? '{}')
    checksValue = roleChecks(id, role?.scope ?? 'own', canValue, limits)
    if (values(column(checksValue, 'ok')).includes(false)) {
      return { role: id, version: 0, checks: checksValue, can: canValue }
    }
    if (!role) {
      if (!nonempty(i?.name)) {
        bad('Name the role.')
      }
      role = await c.add('role', { id, name: i.name, can: '[]', scope: 'own', version: 0 })
    }
    version =
      Math.max(
        Math.trunc(Number(role.version) || 0),
        Math.trunc(Number(await db.value('SELECT max(version) FROM role_version WHERE role_id=?', [id])) || 0),
      ) + 1
    await db.add('role_version', {
      role_id: id,
      version,
      can: encode(canValue),
      limits: encode(i?.limits ?? decode(role.limits)),
      saved_by: c.who.id,
      saved_at: now(),
    })
    return { role: id, version, can: canValue, checks: checksValue }
  }
  r = (await db.row('role', id)) ?? missing()
  c.version(r)
  const draft =
    (await db.one('SELECT * FROM role_version WHERE role_id=? AND version=? AND version>?', [
      id,
      i.version,
      r.version,
    ])) ?? missing()
  if (
    draft.version !==
    Math.trunc(Number(await db.value('SELECT max(version) FROM role_version WHERE role_id=?', [id])) || 0)
  ) {
    fail('conflict', 'A later draft exists.')
  }
  checksValue = roleChecks(id, r.scope, decode(draft.can), decode(draft.limits))
  if (values(column(checksValue, 'ok')).includes(false)) {
    bad('Resolve all permission issues before saving.')
  }
  const saved = await c.update('role', id, fields(draft, ['can', 'limits']))
  if (saved.version !== draft.version) {
    await db.update('role', id, { version: draft.version })
    c.changes['role:' + id].after.version = draft.version
  }
  return { role: id, version: draft.version }
}
