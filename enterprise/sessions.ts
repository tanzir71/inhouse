import { randomInt, scrypt } from 'node:crypto'
import { personnel, phone } from './access.js'
import { journal } from './audit.js'
import { type Answer, denied, digest, encode, equal, now, type Row, token, uid } from './core.js'
import type { Database } from './database.js'
import { unix } from './dates.js'

export const code = () => String(randomInt(1_000_000)).padStart(6, '0')
export async function limit(
  db: Database,
  scope: string,
  value: string,
  allowed: number,
  seconds: number,
  units = 1,
) {
  const key = db.hash(scope, value)
  await db.lock('throttle:' + key)
  const used = await db.value(
    'SELECT coalesce(sum(units),0) FROM throttle WHERE scope=? AND who_hash=? AND at>?',
    [scope, key, now(-seconds)],
  )
  if (used + units > allowed) return false
  await db.add('throttle', { scope, who_hash: key, at: now(), units })
  return true
}
export async function queueNotice(
  db: Database,
  phone: string,
  message: string,
  kind: string,
  email?: string | null,
  messageId?: string | null,
  at?: string | null,
  purchase?: string | null,
  challenge?: { login: number } | { tracking: string },
) {
  await db.add('delivery_queue', {
    id: uid(),
    recipient: db.seal(encode({ phone, email, challenge })),
    body: db.seal(message),
    kind,
    created_at: now(),
    next_at: at ?? now(),
    message_id: messageId,
    buy_order_id: purchase,
  })
}
export async function passwordHash(value: string, salt = token(18)) {
  const hash = await new Promise<Buffer>((resolve, reject) =>
    scrypt(value, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
  return salt + '.' + hash.toString('base64url')
}
async function verified(value: unknown, stored: string | null) {
  if (typeof value !== 'string' || value.length > 72 || !stored) return false
  return equal(stored, await passwordHash(value, stored.split('.')[0]))
}
export async function loginBegin(db: Database, number: string, address: string) {
  await db.accessLock()
  number = phone(number)
  const reply = { ok: true, say: 'If this phone is on file, a code is on its way.' }
  if (!(await limit(db, 'login-address', address, 12, 3600)) || !(await limit(db, 'login-phone', number, 3, 3600)))
    return reply
  if (!/^\+?\d{8,15}$/.test(number)) return reply
  const p = await db.one("SELECT * FROM person WHERE phone=? AND state IN ('active','invited') FOR UPDATE", [number])
  if (!p) return reply
  const pin = code()
  await db.sql('UPDATE login_code SET used_at=? WHERE phone=? AND used_at IS NULL', [now(), number])
  const challenge = await db.add('login_code', {
    phone: number,
    code_hash: db.hash('login-' + number, pin),
    made_at: now(),
    ends_at: now(300),
  })
  await queueNotice(db, number, 'Your sign-in code is ' + pin + '. It lasts five minutes.', 'code', p.email, null, null, null, { login: challenge.rowid })
  return reply
}
export async function sessionFor(db: Database, id: string, shared: boolean, device = '') {
  const session = token()
  await db.add('session', {
    id_hash: digest(session),
    person_id: id,
    device: device.slice(0, 250),
    shared_device: +shared,
    made_at: now(),
    seen_at: now(),
    ends_at: now(43200),
  })
  return { ok: true, session }
}
export async function loginFinish(db: Database, input: Row, address: string, device = ''): Promise<Answer> {
  await db.accessLock()
  const number = phone(String(input.phone ?? ''))
  const refused = { ok: false, code: 'not_allowed', say: 'Check your details or ask for a fresh code.' }
  if (
    !(await limit(db, 'sign-in-attempts', address, 30, 3600)) ||
    !(await limit(db, 'sign-in-phone', number, 15, 3600))
  )
    return refused
  const p = await db.one("SELECT * FROM person WHERE phone=? AND state IN ('active','invited') FOR UPDATE", [
    number,
  ])
  if (!p) return refused
  if (input.starter) {
    if (p.id !== (await db.setting('owner')) || !(await verified(input.starter, p.starter_hash))) return refused
    const replacement = input.replacement
    if (
      typeof replacement !== 'string' ||
      replacement.length < 14 ||
      replacement.length > 72 ||
      input.starter === replacement
    )
      return { ok: false, code: 'bad_input', say: 'Choose a different password, 14 to 72 characters long.' }
    await db.set('owner_password', await passwordHash(replacement))
    await db.sql('UPDATE session SET revocation=? WHERE person_id=? AND revocation IS NULL', [now(), p.id])
    await db.sql('UPDATE login_code SET used_at=? WHERE phone=? AND used_at IS NULL', [now(), number])
  } else if (input.password) {
    if (
      p.id !== (await db.setting('owner')) ||
      !(await verified(input.password, await db.setting('owner_password')))
    )
      return refused
  } else {
    const row = await db.one(
      'SELECT * FROM login_code WHERE phone=? AND used_at IS NULL AND ends_at>? ORDER BY rowid DESC LIMIT 1 FOR UPDATE',
      [number, now()],
    )
    if (!row || row.tries >= 5) return refused
    await db.sql('UPDATE login_code SET tries=tries+1 WHERE rowid=?', [row.rowid])
    if (!equal(row.code_hash, db.hash('login-' + number, String(input.code ?? '')))) return refused
    await db.sql('UPDATE login_code SET used_at=? WHERE rowid=?', [now(), row.rowid])
  }
  if (p.starter_hash || p.state === 'invited')
    await db.update('person', p.id, { state: 'active', starter_hash: null })
  await personnel(db, p.id)
  await journal(db, p, 'system.sign_in', { ok: true }, {}, [], 'Signed in')
  return sessionFor(db, p.id, !!input.shared, device)
}
export function csrf(db: Database, binding: string) {
  const body = unix() + '.' + token(18)
  return body + '.' + db.hash('page', body + '|' + binding)
}
export function verifyCsrf(db: Database, value: string, binding: string) {
  const [t, nonce, mac, extra] = value.split('.')
  if (
    extra != null ||
    !mac ||
    !/^\d+$/.test(t) ||
    Number(t) < unix() - 43200 ||
    !equal(mac, db.hash('page', t + '.' + nonce + '|' + binding))
  )
    denied('Open the page again before sending.')
}
export async function makeLink(
  db: Database,
  kind: string,
  record: string,
  person: string | null,
  duration: number,
  proof = false,
) {
  const value = token(24)
  await db.add('link', {
    token_hash: digest(value),
    kind,
    about_id: record,
    person_id: person,
    ends_at: now(duration),
    proof: +proof,
  })
  return value
}
export async function revoke(db: Database, person: string) {
  await db.sql("UPDATE approval SET state='taken_back' WHERE asked_by=? AND state='waiting'", [person])
  for (const [table, field, owner] of [
    ['session', 'revocation', 'person_id'],
    ['link', 'revoked_at', 'person_id'],
    ['assistant', 'stopped_at', 'acts_for'],
    ['app_key', 'stopped_at', 'made_by'],
    ['shop_key', 'stopped_at', 'made_by'],
  ]) {
    await db.sql(`UPDATE ${table} SET ${field}=? WHERE ${owner}=? AND ${field} IS NULL`, [now(), person])
  }
  await db.sql(
    'UPDATE login_code SET used_at=? WHERE phone=(SELECT phone FROM person WHERE id=?) AND used_at IS NULL',
    [now(), person],
  )
}
