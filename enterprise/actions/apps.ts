import { can, isAssistant, personnel, validate } from '../access.js'
import { Context } from '../actions.js'
import { journal } from '../audit.js'
import {
  type Row,
  bad,
  catalog,
  contract,
  decode,
  denied,
  digest,
  encode,
  fields,
  missing,
  now,
  token,
} from '../core.js'
import { type Database } from '../database.js'
import { count, defaults, unique, values } from '../records.js'

export async function appKeys(c: Context): Promise<Row> {
  let out
  let row
  let action
  let key
  const db = c.db
  const i = c.input
  if (isAssistant(c.who, c.via) || c.who.key != null) {
    denied()
  }
  if (c.name === 'access.list_apps') {
    out = []
    for (let key of values(
      await db.all('SELECT id,name,made_by,made_at,stopped_at,actions FROM app_key ORDER BY made_at DESC'),
    )) {
      out.push({ ...key, ...{ actions: decode(key.actions) } })
    }
    return out
  }
  if (c.name === 'access.stop_app') {
    row = (await db.row('app_key', i.app)) ?? missing()
    await c.update('app_key', row.id, { stopped_at: now() })
    return { stopped: row.id }
  }
  if (!String(i.name ?? '').trim() || !i.actions || count(i.actions) > 500) {
    bad('Give the app a name and choose actions.')
  }
  for (let name of values(i.actions)) {
    action = catalog()?.[name] ?? missing()
    if (values(['link', 'anyone']).includes(action.places) || !c.may(name)) {
      denied('Choose actions you can use at work.')
    }
  }
  const secret = token()
  key = await c.add('app_key', {
    name: String(i.name ?? '').trim(),
    key_hash: digest(secret),
    actions: encode(unique(i.actions)),
    made_at: now(),
    made_by: c.who.id,
  })
  return { id: key.id, secret }
}

export async function appDecision(db: Database, auth: Row, input: any): Promise<any> {
  let key
  let action
  let a
  let by
  let who
  let place
  let record
  let amount
  let limitValue
  let required: Record<string, string>
  let ok
  let decision
  let logOnly
  let out
  const hash = auth?.bearer ?? denied()
  return await db.atomic(async () => {
    key = (await db.one('SELECT * FROM app_key WHERE key_hash=? AND stopped_at IS NULL', [hash])) ?? denied()
    action = input?.action ?? ''
    if (!(typeof action === 'string') || !values(decode(key.actions)).includes(action)) {
      denied()
    }
    a = catalog()?.[action] ?? denied()
    by = await personnel(db, key.made_by)
    if (!can(by, catalog()['access.connect_app']).ok || !can(by, a).ok) {
      denied()
    }
    who = await personnel(db, validate({ type: 'string', format: 'id' }, input?.person ?? null, 'person'))
    place = input?.place != null ? validate({ type: 'string', format: 'id' }, input.place, 'place') : null
    if (place && !(await db.value('SELECT 1 FROM place WHERE id=? AND closed_at IS NULL', [place]))) {
      missing()
    }
    record = fields(input?.record ?? [], [
      'id',
      'owner_id',
      'person_id',
      'rider_id',
      'merchant_id',
      'made_by',
      'held_by',
      'asked_by',
      'typed_by',
      'about_id',
      'assigned_to',
    ])
    for (let id of values(record)) {
      validate({ type: 'string', format: 'id' }, id, 'record')
    }
    amount = validate({ type: 'integer', minimum: 0 }, input?.amount ?? 0, 'amount')
    limitValue = defaults(await db.setting('two_people_over', []), contract('roles').two_people_over)
    required = {
      'pay.approve_run': 'made_by',
      'pay.release_line': 'held_by',
      'pay.change_account': 'typed_by',
      'access.answer': 'asked_by',
      'checks.decide': 'about_id',
    }
    ok = false
    for (let grant of values(who.grants)) {
      if (grant.scope === 'own' && !place) {
        continue
      }
      decision = can({ ...who, ...{ grants: [grant] } }, a, record, place, amount)
      if (decision.ok && !(decision?.waiting != null)) {
        ok = true
        break
      }
    }
    if (
      (required?.[action] != null && !(record?.[required[action]] != null)) ||
      amount > (limitValue?.[action] ?? Number.MAX_SAFE_INTEGER)
    ) {
      ok = false
    }
    logOnly = (input?.log_only ?? false) === true
    out = { ok: true, allowed: ok, log_only: logOnly }
    await journal(
      db,
      who,
      'access.app_decision',
      { ok, code: 'not_allowed' },
      { via: 'system', place },
      [],
      key.name + ' · ' + action + ' · ' + (ok ? 'allowed' : 'denied') + (logOnly ? ' · log only' : ''),
    )
    return out
  })
}
