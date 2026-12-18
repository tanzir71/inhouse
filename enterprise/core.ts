import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Relational rows and the variable fields in each action input are contract-defined.
export type Row = Record<string, any>
export interface Action extends Row {
  name: string
  title: string
  kind: 'read' | 'change' | 'needs_yes'
  needs: string
  places: string
  asks_a_person: boolean
  input: Row
  undo?: string | null
}
export type Channel = 'page' | 'link' | 'cli' | 'mcp' | 'browser_tool' | 'system'
export interface Options extends Row {
  via?: Channel
  once?: string
  dry_run?: boolean
  confirm?: boolean
  why?: string
  address?: string
  seen_version?: number
}
export interface Auth {
  session?: string
  link?: string
  bearer?: string
  internal_person?: string
}
export interface Actor extends Row {
  id: string | null
  name: string
  grants?: Row[]
  company?: string
  merchant?: string
  link?: Row
  assistant?: Row
  key?: Row
}
export interface Answer extends Row {
  ok: boolean
  code?: string
  say?: string
  result?: any
}
export type Change = { table: string; pk: string; id: string; before: Row | null; after: Row }

export class ActionError extends Error {
  constructor(public readonly answer: Answer) {
    super(answer.say ?? 'Request failed')
  }
}
export function fail(code: string, say: string, details: Row = {}): never {
  throw new ActionError({ ...details, ok: false, code, say })
}
export function bad(say: string, field?: string): never {
  return fail('bad_input', say, field ? { field } : {})
}
export function missing(): never {
  return fail('not_found', 'That record could not be found.')
}
export function denied(say = 'Your role does not allow this action.'): never {
  return fail('not_allowed', say, { ask: 'access.ask' })
}
export const encode = (obj: unknown) => JSON.stringify(obj)
export const decode = (s?: string | null, fallback: any = []) => (s == null || s === '' ? fallback : JSON.parse(s))
export const fields = (row: Row, keys: string[]): Row =>
  Object.fromEntries(keys.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]))
export const now = (offset = 0) => new Date(Date.now() + offset * 1000).toISOString().replace(/\.\d+Z$/, 'Z')
export const token = (bytes = 32) => randomBytes(bytes).toString('base64url')
export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export const equal = (a: string, b: string) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
export function uid() {
  const bytes = randomBytes(16)
  bytes.writeUIntBE(Date.now(), 0, 6)
  let id = '',
    bits = 2,
    v = 0
  for (const byte of bytes) {
    v = (v << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      id += '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[(v >>> bits) & 31]
    }
  }
  return id
}
export function canonical(v: any): any {
  if (Array.isArray(v)) return v.map(canonical)
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, canonical(v[k])]),
  )
}
const contracts = new Map<string, Row>()
export function contract(name: string): Row {
  if (!/^(?:setups\/)?[a-z0-9_-]+$/.test(name)) bad('Unknown contract.')
  if (!contracts.has(name)) contracts.set(name, decode(readFileSync(resolve('contracts', name + '.json'), 'utf8')))
  return contracts.get(name)!
}
const directory: Record<string, Action> = Object.assign(
  Object.create(null),
  Object.fromEntries(contract('actions').actions.map((a: Action) => [a.name, a])),
)
export const catalog = () => directory
export const storage = resolve(process.env.INHOUSE_DATA ?? 'private')
export class Keys {
  private readonly encryption: Buffer
  private readonly mac: Buffer
  constructor(secret: string) {
    const key = Buffer.from(secret, 'base64url')
    if (key.length !== 32 || key.toString('base64url') !== secret)
      throw Error('Set INHOUSE_MASTER_KEY to 32 random bytes encoded as base64url.')
    const derive = (name: string) => Buffer.from(hkdfSync('sha256', key, 'inhouse.1', name, 32))
    this.encryption = derive('encryption')
    this.mac = derive('authentication')
  }
  hash(scope: string, text: string) {
    return createHmac('sha256', this.mac)
      .update(scope + '\0' + text)
      .digest('hex')
  }
  seal(text: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.encryption, iv)
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
  }
  open(text: string) {
    if (!text.startsWith('v1.')) throw Error('Unrecognized ciphertext')
    const b = Buffer.from(text.slice(3), 'base64url')
    const cipher = createDecipheriv('aes-256-gcm', this.encryption, b.subarray(0, 12))
    cipher.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]).toString('utf8')
  }
}
