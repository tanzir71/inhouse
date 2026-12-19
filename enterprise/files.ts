import { parse } from 'csv-parse/sync'
import { isUtf8 } from 'node:buffer'
import { Resolver } from 'node:dns/promises'
import { constants } from 'node:fs'
import { lstat, open, unlink, writeFile } from 'node:fs/promises'
import { request } from 'node:https'
import { basename, join } from 'node:path'
import sharp from 'sharp'
import { can, identity, insist } from './access.js'
import type { Context } from './actions.js'
import { canReadVisitFile } from './actions/visit-proof.js'
import { journal } from './audit.js'
import {
  type Auth,
  bad,
  catalog,
  decode,
  denied,
  digest,
  encode,
  missing,
  now,
  type Row,
  storage,
  token,
  uid,
} from './core.js'
import type { Database } from './database.js'

const permissions: Record<string, string> = {
  orders: 'parcels.read_file',
  statement: 'pay.match',
  checks: 'checks.add_file',
  answer: 'checks.answer',
  delivery: 'parcels.record_try',
  visit: 'visits.save_visit',
  brand: 'parcels.set_shop_page',
  courier: 'parcels.set_courier_page',
  scan: 'parcels.scan',
  count: 'plan.save_count',
  receipt: 'plan.receive',
  slip: 'parcels.bank_cash',
}
export const fileName = /^[A-Za-z0-9_-]{40,50}$/
export async function saveUpload(db: Database, auth: Auth, file: File, purpose: string) {
  if (!Object.hasOwn(permissions, purpose)) denied()
  await db.accessLock()
  const who = await identity(db, auth)
  insist(can(who, catalog()[permissions[purpose]]))
  if (who.key || who.assistant) denied()
  if (!file || file.size < 1 || file.size > 10485760) bad('Choose a file up to 10 MB.')
  let bytes: Buffer = Buffer.from(await file.arrayBuffer()),
    kind = 'text/csv'
  if (['statement', 'orders', 'checks'].includes(purpose)) {
    if (!isUtf8(bytes) || bytes.includes(0)) bad('Use a UTF-8 spreadsheet export.')
  } else {
    const picture = sharp(bytes, { limitInputPixels: 16000000, failOn: 'warning' })
    const m = await picture.metadata().catch(() => bad('Use a JPEG, PNG or WebP photo.'))
    if (
      !['png', 'jpeg', 'webp'].includes(m.format) ||
      m.width > 12000 ||
      m.height > 12000 ||
      m.width * m.height > 16000000
    )
      bad('Choose a photo of up to 16 megapixels.')
    if (purpose === 'brand' || purpose === 'courier') {
      bytes = await picture.autoOrient().resize(256, 256, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90 }).toBuffer().catch(() => bad('Choose a readable logo.'))
      kind = 'image/webp'
    } else {
    bytes = await picture
      .autoOrient()
      .jpeg({ quality: 87 })
      .toBuffer()
      .catch(() => bad('The image could not be opened.'))
    kind = 'image/jpeg'
    }
  }
  if (bytes.length > 32 * 1024 * 1024) bad('Choose a smaller image.')
  const id = uid(),
    path = token(),
    dest = join(storage, 'files', path)
  await writeFile(dest, bytes, { flag: 'wx', mode: 0o600 })
  try {
    await db.add('file', {
      id,
      kind,
      name: basename(file.name).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 150),
      bytes: bytes.length,
      sha256: digest(bytes),
      path,
      added_by: who.id,
      added_at: now(),
      purpose,
      link_hash: who.link?.token_hash ?? null,
      merchant_id: who.merchant ?? null,
    })
    await journal(db, who, 'system.upload', { ok: true }, {}, [], 'Saved a file')
  } catch (e) {
    await unlink(dest)
    throw e
  }
  return { ok: true, result: { id, kind } }
}
export async function privateFile(db: Database, who: Row, id: string, purpose?: string | null) {
  const row = (await db.row('file', id)) ?? missing()
  if (!Object.hasOwn(permissions, row.purpose) || (purpose && row.purpose !== purpose)) missing()
  const link = who.link
  let owner =
    !!who.id && row.added_by === who.id && (who.merchant ?? null) === row.merchant_id && !row.link_hash && !link
  if (owner && !can(who, catalog()[permissions[row.purpose]]).ok) owner = false
  if (link?.kind === 'customer') {
    owner = !!link.proof && row.purpose === 'delivery' && !!(await db.value(
      `SELECT 1 FROM parcel p JOIN try t ON t.parcel_id=p.id
        WHERE p.id=? AND p.hidden=0 AND p.closed_at IS NULL AND p.made_at>?
          AND p.status='delivered' AND t.result='delivered' AND t.photo_id=?
          AND t.rowid=(SELECT max(a.rowid) FROM try a WHERE a.parcel_id=p.id)`,
      [link.about_id, now(-90 * 86400), id],
    ))
  } else if (link) owner = !!link.token_hash && row.link_hash === link.token_hash
  // Sharing for review never grants permission to attach someone else's upload.
  if (!purpose && !owner && !link && !who.merchant) {
    if (row.purpose === 'visit') owner = await canReadVisitFile(db, who, id)
    if (row.purpose === 'receipt') {
      const order = await db.one('SELECT id,place_id FROM buy_order WHERE photo_id=?', [id])
      owner = !!order && can(who, catalog()['plan.list_orders'], order).ok
    }
    if (row.purpose === 'answer') {
      const r = await db.one('SELECT id,place_id,owner_id FROM case_ WHERE photo_id=?', [id])
      owner = !!r && can(who, catalog()['checks.get_case'], r).ok
    }
  }
  if (!owner || who.assistant || who.key || !fileName.test(row.path)) missing()
  row.path = join(storage, 'files', row.path)
  if (!(await lstat(row.path).catch(() => null))?.isFile()) missing()
  return row
}
export function csvRows(data: Buffer | string): string[][] {
  let cells = 0,
    lines = 0
  try {
    return parse(data, {
      bom: true,
      relax_column_count: true,
      max_record_size: 10485760,
      on_record: (row: string[]) => {
        if (row.length > 512 || ++lines > 50001 || (cells += row.length) > 1500000) bad('Use a smaller sheet.')
        return row.map((v) => v.trim())
      },
    })
  } catch {
    bad('Check the CSV format and use up to 50,000 rows and 512 columns.')
  }
}
export async function storedBytes(row: Row) {
  const name = basename(row.path)
  if (!fileName.test(name) || !Number.isSafeInteger(row.bytes) || row.bytes < 1 || row.bytes > 33554432)
    missing()
  const path = join(storage, 'files', name)
  const entry = await lstat(path).catch(() => missing())
  if (!entry.isFile() || entry.size !== row.bytes) missing()
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => missing())
  try {
    const opened = await file.stat()
    if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino || opened.size !== row.bytes)
      missing()
    const bytes = await file.readFile()
    if (bytes.length !== row.bytes || digest(bytes) !== row.sha256) missing()
    return bytes
  } finally {
    await file.close()
  }
}
export async function sheetRows(row: Row) {
  return csvRows(await storedBytes(row))
}
export async function photoPrint(row: Row) {
  const pixels = await sharp(await storedBytes(row)).resize(9, 8, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const print = Buffer.alloc(8)
  let prev = 0
  for (let i = 0; i < 72; i++) {
    const light = pixels[i * 3] * 299 + pixels[i * 3 + 1] * 587 + pixels[i * 3 + 2] * 114
    if (i % 9 && prev > light) print[Math.floor(i / 9)] |= 1 << (8 - (i % 9))
    prev = light
  }
  return print.toString('hex')
}
export async function usedBefore(db: Database, print: string) {
  const row = await db.one(
    "SELECT id FROM photo WHERE print ~ '^[0-9a-fA-F]{16}$' AND bit_count(('x'||print)::bit(64) # ('x'||?::text)::bit(64))<=6 ORDER BY rowid DESC LIMIT 1",
    [print],
  )
  return row?.id ?? null
}
export async function externalAddress(url: string) {
  if (!URL.canParse(url) || /[\\#\x00-\x20]/.test(url) || url.length > 2000)
    bad('Use an HTTPS address on a public site.')
  const u = new URL(url),
    host = u.hostname
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    !/^([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(host) ||
    /\.(?:localhost|internal|local|lan|home|test|invalid)$/.test(host)
  )
    bad('Use an HTTPS address on a public site.')
  const resolver = new Resolver({ timeout: 2000, tries: 2 })
  const addresses = await resolver.resolve4(host).catch(() => bad('This site could not be reached. Check the address.'))
  if (!addresses.length) bad('This site could not be reached. Check the address.')
  for (const ip of addresses) {
    const [a, b, c] = ip.split('.').map(Number)
    if (
      [0, 10, 127].includes(a) ||
      a >= 224 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && [0, 88, 168].includes(b)) ||
      (a === 198 && ([18, 19].includes(b) || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    )
      bad('Use a public address outside this network.')
  }
  return [host, addresses[0]]
}
export async function transfer(
  url: string,
  body: string | null = null,
  headers: string[] = [],
  maxBytes = 10485760,
) {
  const [host, address] = await externalAddress(url)
  const extra: Record<string, string> = {}
  for (const header of headers) {
    const n = header.indexOf(':')
    if (n < 1 || !/^(authorization|x-inhouse-signature|x-inhouse-event|content-type)$/i.test(header.slice(0, n)))
      bad('Invalid destination header.')
    extra[header.slice(0, n)] = header.slice(n + 1).trim()
  }
  // Pin this connection to the checked address while validating TLS for the original host.
  return new Promise<{ status: number; body: string; mime: string }>((resolve, reject) => {
    const req = request(
      url,
      {
        agent: false,
        family: 4,
        servername: host,
        lookup: (_name, _opt, done) => done(null, address, 4),
        method: body === null ? 'GET' : 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json', ...extra },
      },
      (res) => {
        const status = res.statusCode ?? 0,
          chunks: Buffer[] = []
        let size = 0
        res.on('error', reject)
        res.on('data', (chunk: Buffer) => {
          if ((size += chunk.length) > maxBytes) res.destroy(new Error('Response too large'))
          else chunks.push(chunk)
        })
        res.on('end', () => {
          const bytes = Buffer.concat(chunks)
          if (!isUtf8(bytes) || (status >= 300 && status < 400)) reject(new Error('Unexpected response'))
          else resolve({ status, body: bytes.toString('utf8'), mime: res.headers['content-type'] ?? '' })
        })
      },
    )
    req.on('error', reject)
    req.end(body ?? undefined)
  }).catch(() => bad('The address did not respond directly. Check it and try again.'))
}
export async function parcelNews(c: Context, parcel: Row, event: string) {
  const body = encode({ parcel: parcel.code, state: event, at: now() })
  for (const dest of await c.db.all('SELECT * FROM shop_news WHERE merchant_id=? AND is_on=1', [
    parcel.merchant_id,
  ])) {
    if (decode(dest.events).includes(event))
      await c.db.add('shop_news_sent', {
        id: uid(),
        shop_news_id: dest.id,
        event,
        parcel_id: parcel.id,
        body,
        next_at: now(),
      })
  }
}
