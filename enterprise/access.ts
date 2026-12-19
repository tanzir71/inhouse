import { DateTime } from 'luxon'
import { bad, contract, decode, denied, missing, now, type Actor, type Auth, type Row } from './core.js'
import type { Database } from './database.js'

export const phone = (s: string) => s.trim().replace(/[\s()-]/g, '')
const formats: Record<string, (v: string) => boolean> = {
  id: (s) => !!s.trim() && s.length <= 256 && !/[\x00-\x1f]/.test(s),
  file: (s) => !!s.trim() && s.length <= 256 && !/[\x00-\x1f]/.test(s),
  phone: (s) => /^\+?\d{8,15}$/.test(phone(s)),
  date: (s) => /^\d{4}-\d\d-\d\d$/.test(s) && DateTime.fromISO(s).isValid,
  time: (s) => /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(s),
  'date-time': (s) => /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(s) && DateTime.fromISO(s).isValid,
  email: (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
}
export function validate(schema: Row, v: any, field = 'input', depth = 0): any {
  const label = field.replaceAll('_', ' ')
  const wrong = () => bad('Check the value for ' + label + '.', field)
  if (depth > 32) bad('Use a simpler input.')
  const type = schema.type
  if (schema.enum && !schema.enum.includes(v)) wrong()
  if (type === 'object' && (!v || typeof v !== 'object' || Array.isArray(v))) wrong()
  if (
    type === 'array' &&
    (!Array.isArray(v) || v.length < (schema.minItems ?? 0) || v.length > (schema.maxItems ?? 50000))
  )
    wrong()
  if ((type === 'string' && typeof v !== 'string') || (type === 'boolean' && typeof v !== 'boolean')) wrong()
  if (type === 'number' || type === 'integer') {
    if (
      !Number.isFinite(v) ||
      (type === 'integer' && !Number.isSafeInteger(v)) ||
      v < (schema.minimum ?? Number.MIN_SAFE_INTEGER) ||
      v > (schema.maximum ?? Number.MAX_SAFE_INTEGER)
    )
      wrong()
  }
  if (typeof v === 'string') {
    if (
      v.includes('\0') ||
      v.length > (schema.maxLength ?? 65535) ||
      v.length < (schema.minLength ?? 0) ||
      (schema.pattern && !new RegExp(schema.pattern, 'u').test(v)) ||
      (formats[schema.format] && !formats[schema.format](v))
    )
      wrong()
  }
  if (Array.isArray(v)) return v.map((item) => validate(schema.items ?? {}, item, field, depth + 1))
  if (!v || typeof v !== 'object') return v
  const props = schema.properties ?? {},
    out: Row = {}
  for (const [key, value] of Object.entries(v)) {
    if (
      Object.hasOwn(Object.prototype, key) ||
      key === 'prototype' ||
      key.includes('\0') ||
      (!Object.hasOwn(props, key) && schema.additionalProperties === false)
    )
      bad('Unexpected field in ' + label + '.', field)
    out[key] = validate(props[key] ?? {}, value, key, depth + 1)
  }
  for (const key of schema.required ?? [])
    if (out[key] == null || out[key] === '') bad('Enter ' + key.replaceAll('_', ' ') + '.', key)
  for (const key of Object.keys(props))
    if (!(key in out) && 'default' in props[key]) out[key] = structuredClone(props[key].default)
  return out
}
export async function personnel(db: Database, id: string): Promise<Actor> {
  const p = await db.one(
    "SELECT id,company_id AS company,name,state,phone,language FROM person WHERE id=? AND state='active' AND (left_on IS NULL OR left_on>?)",
    [id, now().slice(0, 10)],
  )
  if (!p) denied('Your access has ended. Ask the owner to review it.')
  const grants = await db.all(
    'SELECT g.id,g.role_id AS role,g.place_id AS place,g.until_at,r.scope,r.can,r.limits FROM grant_ g JOIN role r ON g.role_id=r.id WHERE g.person_id=? AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND r.off_at IS NULL ORDER BY g.given_at,g.id',
    [id, now()],
  )
  for (const g of grants) {
    if (g.until_at == null) delete g.until_at
    g.can = decode(g.can)
    g.limits = decode(g.limits, {})
  }
  const user: Actor = { ...p, id: p.id, name: p.name, role: grants[0]?.role ?? '', grants }
  const shop = await db.one(
    'SELECT m.merchant_id,m.can,m.is_owner,m.left_at,s.name,s.off_at FROM merchant_person m JOIN merchant s ON s.id=m.merchant_id WHERE m.person_id=?',
    [id],
  )
  if (shop) {
    if (shop.left_at || shop.off_at) denied()
    user.merchant = shop.merchant_id
    user.shop_name = shop.name
    user.shop_owner = !!shop.is_owner
    if (!shop.is_owner) user.person_can = decode(shop.can)
    user.rules = Object.create(null)
    for (const r of await db.all(
      'SELECT permissions FROM merchant_can WHERE merchant_id IS NULL OR merchant_id=? ORDER BY merchant_id IS NOT NULL',
      [user.merchant],
    ))
      Object.assign(user.rules, decode(r.permissions))
  }
  return user
}
export async function identity(db: Database, auth: Auth): Promise<Actor> {
  const visitor: Actor = { id: null, name: 'Visitor' }
  if (auth.link) {
    const link =
      (await db.one('SELECT * FROM link WHERE token_hash=? AND ends_at>? AND revoked_at IS NULL', [
        auth.link,
        now(),
      ])) ?? missing()
    if (link.kind === 'customer' && !(await db.value(
      `SELECT 1 FROM parcel p JOIN merchant m ON m.id=p.merchant_id
       WHERE p.id=? AND p.hidden=0 AND p.closed_at IS NULL AND p.made_at>? AND m.off_at IS NULL`,
      [link.about_id, now(-90 * 86400)],
    ))) missing()
    if (
      link.kind === 'rider' &&
      !(await db.value("SELECT 1 FROM run WHERE id=? AND state IN ('sent','out','back') AND rider_id=?", [
        link.about_id,
        link.person_id,
      ]))
    )
      missing()
    if (
      link.kind === 'visits' &&
      !(await db.value('SELECT 1 FROM route WHERE id=? AND person_id=? AND sent_at IS NOT NULL', [
        link.about_id,
        link.person_id,
      ]))
    )
      missing()
    return { ...(link.person_id ? await personnel(db, link.person_id) : visitor), link }
  }
  if (auth.bearer) {
    const key = await db.one('SELECT * FROM shop_key WHERE key_hash=? AND stopped_at IS NULL', [auth.bearer])
    if (key) {
      const user = await personnel(db, key.made_by)
      if (
        user.merchant !== key.merchant_id ||
        (key.assistant_until && (key.assistant_until <= now() || !user.shop_owner))
      )
        denied()
      return { ...user, key: { ...key, can: decode(key.can) } }
    }
    const bot = await db.one('SELECT * FROM assistant WHERE key_hash=? AND stopped_at IS NULL AND until_at>?', [
      auth.bearer,
      now(),
    ])
    if (!bot?.acts_for) denied('This key has expired or been turned off.')
    return { ...(await personnel(db, bot.acts_for)), assistant: { ...bot, can: decode(bot.can) } }
  }
  if (auth.session) {
    const s = await db.one(
      'SELECT person_id,id_hash FROM session WHERE id_hash=? AND ends_at>? AND revocation IS NULL AND (shared_device=0 OR seen_at>?)',
      [auth.session, now(), now(-1200)],
    )
    if (!s) denied('Sign in again to continue.')
    return { ...(await personnel(db, s.person_id)), session: s.id_hash }
  }
  if (auth.internal_person) return personnel(db, auth.internal_person)
  return visitor
}
export function isAssistant(who: Row, via: string) {
  return !!(who.assistant || who.key?.assistant_until || via === 'browser_tool' || via === 'mcp')
}
export function scopeAllows(who: Row, grant: Row, row: Row | null, place?: string | null) {
  switch (grant.scope) {
    case 'all':
      return true
    case 'own':
      return !place || grant.place === place
    case 'own_run':
      return !row || (row.rider_id ?? row.rider) === who.id
    case 'own_route':
      return !row || (row.assigned_to ?? row.person_id) === who.id
    case 'own_records':
      return (
        !row ||
        (who.merchant
          ? (row.merchant_id ?? row.merchant) === who.merchant
          : (row.person_id ?? row.owner_id) === who.id)
      )
    default:
      return false
  }
}
export interface Decision {
  ok: boolean
  code?: string
  waiting?: string
  limit?: boolean
}
const yes = { ok: true },
  no = { ok: false, code: 'not_allowed' },
  outside = { ok: false, code: 'not_found' }
const secondPerson: Record<string, string> = {
  'pay.approve_run': 'made_by',
  'pay.release_line': 'held_by',
  'pay.change_account': 'typed_by',
  'access.answer': 'asked_by',
  'checks.decide': 'about_id',
}
export function can(
  who: Row,
  action: Row,
  row: Row | null = null,
  place?: string | null,
  amount = 0,
  via = 'page',
): Decision {
  const rules = contract('roles'),
    name = action.name,
    right = action.needs
  if (action.places === 'anyone' && rules.links.anyone.includes(name)) return yes
  if (who.link) {
    if (!rules.links[who.link.kind]?.includes(name)) return outside
    if (row && ![row.id, row.run_id, row.route_id, row.count_id].includes(who.link.about_id)) return outside
    return yes
  }
  if (!who.id) return no
  if (row?.company_id != null && row.company_id !== who.company) return outside
  const assistant = isAssistant(who, via)
  if (
    assistant &&
    (rules.assistants.never.includes(name) ||
      ['parcels.answer_shop_request', 'access.undo', 'access.resolve_conflict', 'access.set_map'].includes(name))
  )
    return no
  if (who.assistant && !who.assistant.can.includes(name)) return no
  if (who.merchant) {
    if (row && (row.merchant_id ?? row.merchant) !== who.merchant) return outside
    if (who.rules?.[right] === false || who.rules?.[name] === false || (who.person_can && !who.person_can.includes(right))) return no
    if ((assistant || who.key) && rules.shop_keys.never.includes(right)) return no
    if (
      assistant &&
      (!rules.shop_keys.may_have.includes(right) ||
        (action.kind !== 'read' && name !== 'parcels.add_order') ||
        (name === 'parcels.add_order' && !who.shop_owner))
    )
      return no
  }
  if (
    who.key &&
    (!rules.shop_keys.may_have.includes(right) ||
      !who.key.can.includes(right) ||
      ['parcels.make_links', 'parcels.mark_paid'].includes(name))
  )
    return no
  if (row && secondPerson[name] && row[secondPerson[name]] === who.id) return no
  let allowed = false,
    scoped = false
  for (const g of who.grants ?? []) {
    if (!g.can.includes(right)) continue
    allowed = true
    if (!scopeAllows(who, g, row, row?.place_id ?? row?.hub_id ?? place)) continue
    scoped = true
    if (action.asks_a_person && amount > (g.limits?.approve_money ?? Number.MAX_SAFE_INTEGER)) continue
    if (assistant && action.asks_a_person) return { ok: true, waiting: 'A person must confirm this action.' }
    return yes
  }
  if (!allowed) return no
  if (!scoped) return outside
  return { ok: true, waiting: 'The amount is above your approval limit.', limit: true }
}
export function insist(d: Decision) {
  if (!d.ok) d.code === 'not_found' ? missing() : denied()
}

export function within(
  who: Row,
  action: Row,
  place: string,
  merchant?: string | null,
  rider?: string | null,
  person?: string | null,
): [string, any[]] {
  if (who.link) missing()
  const ors: string[] = [],
    params: string[] = []
  for (const grant of who.grants ?? []) {
    if (!grant.can.includes(action.needs)) continue
    if (grant.scope === 'all' && !who.merchant) return ['TRUE', []]
    const [col, id] =
      grant.scope === 'own'
        ? [place, grant.place]
        : grant.scope === 'own_run'
          ? [rider, who.id]
          : grant.scope === 'own_route'
            ? [person, who.id]
            : grant.scope === 'own_records'
              ? who.merchant
                ? [merchant, who.merchant]
                : [person, who.id]
              : []
    if (col && id) {
      ors.push(col + '=?')
      params.push(id)
    }
  }
  return [ors.length ? '(' + ors.join(' OR ') + ')' : 'FALSE', params]
}
