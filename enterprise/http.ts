import { existsSync } from 'node:fs'
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { extname, join } from 'node:path'
import { identity, isAssistant } from './access.js'
import { act } from './actions.js'
import { publicShop } from './actions/merchants.js'
import { appDecision } from './actions/apps.js'
import {
  ActionError,
  type Answer,
  type Auth,
  bad,
  catalog,
  contract,
  decode,
  denied,
  digest,
  encode,
  equal,
  fields,
  missing,
  now,
  type Options,
  type Row,
  storage,
  token,
  uid,
} from './core.js'
import { company, type Database, type Store } from './database.js'
import { privateFile, saveUpload, storedBytes } from './files.js'
import { install, prepareStorage, setupChoices } from './install.js'
import { assistantResult, assistantTools, rpc } from './mcp.js'
import { passkey, passkeyEnabled } from './passkeys.js'
import { csrf, loginBegin, loginFinish, verifyCsrf } from './sessions.js'

const types: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
}
const publicContracts = ['actions', 'roles', 'rules', 'areas'].map((n) => 'contracts/' + n + '.json')
function headers(res: ServerResponse, tiles = '') {
  const origin = tiles.match(/^https:\/\/[a-zA-Z0-9.-]+(?=\/)/)?.[0] ?? ''
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob: data: ${origin}; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'`,
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cache-Control', 'private, no-store')
}
function authFor(req: IncomingMessage): Auth {
  const h = req.headers
  if (h.authorization) {
    const m = /^Bearer ([A-Za-z0-9._-]{20,256})$/.exec(h.authorization) ?? denied()
    return { bearer: digest(m[1]) }
  }
  if (h['x-inhouse-link']) return { link: digest(String(h['x-inhouse-link'])) }
  const session = h.cookie?.match(/(?:^|;\s*)inhouse=([a-zA-Z0-9_-]+)(?:;|$)/)?.[1]
  return session ? { session: digest(session) } : {}
}
async function payload(req: IncomingMessage, limit = 12582912) {
  if (Number(req.headers['content-length']) > limit) bad('The request is too large.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const b of req) {
    if ((size += b.length) > limit) bad('The request is too large.')
    chunks.push(b)
  }
  return Buffer.concat(chunks)
}
async function pageContext(db: Database, auth: Auth, shop: string | null) {
  let user: Row | null = null
  if (auth.session) {
    try {
      const who = await identity(db, auth)
      user = fields(who, ['id', 'name', 'company', 'role', 'merchant', 'shop_name', 'language'])
      user.allowed = Object.keys(assistantTools(who))
    } catch (e) {
      if (!(e instanceof ActionError)) throw e
    }
  }
  const firm = await company(db)
  if (firm.courier && (!user || user.merchant)) firm.courier=fields(firm.courier,['name','colour','phone','logo'])
  if (user) firm.tiles = await db.setting('map_tiles')
  const result: Row = { ok: true, firms: [firm], user, csrf: csrf(db, auth.session ?? '') }
  if (shop) {
    const page = await db.one('SELECT address,name,line,colour,languages,show,phone,hours,logo_file FROM merchant_page WHERE address=? AND merchant_id IN (SELECT id FROM merchant WHERE off_at IS NULL)', [
      shop,
    ])
    if (page) result.shop = publicShop(page)
  }
  return result
}
async function action(db: Database, auth: Auth, body: Row, address: string) {
  const { action: name, input = {} } = body
  if (
    typeof name !== 'string' ||
    !/^[a-z]+\.[a-z_]{1,80}$/.test(name) ||
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  )
    bad('Choose an action and its named inputs.')
  for (const key of ['confirm', 'dry_run'])
    if (body[key] !== undefined && typeof body[key] !== 'boolean') bad('Use true or false for ' + key + '.')
  if (body.seen_version != null && (!Number.isSafeInteger(body.seen_version) || body.seen_version < 0))
    bad('Check the version of this record.')
  if (body.why != null && (typeof body.why !== 'string' || body.why.length > 2000)) bad('Use a short reason.')
  const options: Options = {
    ...fields(body, ['once', 'dry_run', 'why', 'confirm', 'seen_version']),
    via: body.via === 'browser_tool' ? 'browser_tool' : 'page',
    address,
  }
  if (auth.session)
    await db.sql(
      'UPDATE session SET seen_at=? WHERE id_hash=(SELECT id_hash FROM session WHERE id_hash=? AND seen_at<? AND ends_at>? AND revocation IS NULL AND (shared_device=0 OR seen_at>?) FOR UPDATE SKIP LOCKED)',
      [now(), auth.session, now(-30), now(), now(-1200)],
    )
  if (auth.bearer && isAssistant(await identity(db, auth), 'page')) denied('Use POST /mcp with an assistant key.')
  if (options.via === 'browser_tool' && !auth.session) denied()
  const answer = await act(db, name, input, auth, options)
  if (options.via === 'browser_tool') return assistantResult(db, answer, { id: null, name: 'Browser assistant' })
  if (auth.link || contract('roles').links.anyone.includes(name)) {
    delete answer.log
    delete answer.undo_until
  }
  return answer
}

const setupPath = join(storage, 'setup-code.txt')
async function setupPage(result?: Row) {
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Set up your workspace</title>
 <style>body{font:15px/1.5 system-ui,sans-serif;max-width:620px;padding:40px 20px;margin:auto;color:#1c1f23}h1{font-size:25px}h2{font-size:18px;margin-top:26px}label{display:block;margin:14px 0}input,select,button,code{font:inherit;padding:9px;border:1px solid #d9dddf;border-radius:5px}input:not([type=checkbox]){width:100%;box-sizing:border-box}button{background:#17191c;color:white}code{display:block;background:#f7f8f8}</style></head><body>`
  if (result)
    return (
      head +
      `<h1>Your workspace is installed</h1>${result.starter_password ? '<p>Save this starter password now. It will only appear once. Choose a new password at sign-in.</p><code>' + result.starter_password + '</code>' : ''}<p><a href="./#/sign-in">Sign in as the owner</a> and run the system check before adding real information.</p></body></html>`
    )
  const choices = Object.values(await setupChoices())
    .map((p) => `<option value="${p.id}">${p.name}</option>`)
    .join('')
  const tools = ['parcels', 'pay', 'visits', 'plan', 'checks', 'access']
    .map(
      (t) =>
        `<label><input type="checkbox" name="tools[]" value="${t}" ${['parcels', 'access'].includes(t) ? 'checked' : ''}> ${t[0].toUpperCase() + t.slice(1)}</label>`,
    )
    .join('')
  return (
    head +
    `<h1>Set up your workspace</h1><h2>1. Check this host</h2><p>Read setup-code.txt in the private data folder. Keep it private. Setup locks after installation.</p>
 <form method="post"><label>Setup code<input type="password" autocomplete="off" required name="code"></label><h2>2. Name the business and owner</h2>
 <label>Company<input name="company" required></label><label>Owner<input name="owner" required></label><label>Owner phone with country code<input name="phone" type="tel" required></label>
 <label>Country<input name="country" value="Kenya" required></label><label>Currency<input name="currency" value="KES" required></label><label>Time zone<input name="zone" value="Africa/Nairobi" required></label><label>First workplace<input name="place" required></label>
 <h2>3. Choose tools and install</h2><label>Starting setup<select name="setup"><option value="">Choose individual tools below</option>${choices}</select></label>
 <p>Each preset chooses the tools, terms and starting rules. Use the boxes below for a custom selection.</p>${tools}<button type="submit">Install workspace</button></form></body></html>`
  )
}
async function assets() {
  const paths = new Map<string, string>()
  for (const file of await readdir('app', { recursive: true, withFileTypes: true })) {
    const path = join(file.parentPath, file.name).replaceAll('\\', '/').slice(4)
    if (file.isFile() && !path.startsWith('demo/') && path !== 'precache.js' && types[extname(path)])
      paths.set(path, 'app/' + path)
  }
  for (const file of publicContracts) paths.set(file, file)
  const list = [...paths.keys()].filter((f) => f !== 'sw.js').sort()
  const version = digest(
    (await Promise.all(list.map(async (name) => name + digest(await readFile(paths.get(name)!))))).join('\n'),
  ).slice(0, 20)
  const precache = 'self.assetRevision=' + encode(version) + ';\nself.assets=' + encode(list) + ';\n'
  const example = existsSync('examples/config.json') ? 'examples' : 'docs/demo'
  return async (path: string) => {
    const trial = path.startsWith('trial/')
    if (trial) path = path.slice(6)
    path ||= 'index.html'
    if (
      trial &&
      /^(?:config\.json|precache\.js|data\/(?:photos\/)?[A-Za-z0-9_-]+\.(?:json|jpg|svg))$/.test(path)
    ) {
      const data = await readFile(join(example, path)).catch(() => missing())
      return path === 'config.json' ? encode({ ...decode(data.toString()), trial: true }) : data
    }
    if (path === 'precache.js') return precache
    return readFile(paths.get(path) ?? missing())
  }
}
export async function httpServer(store: Store) {
  await prepareStorage()
  const asset = await assets()
  const origin = process.env.INHOUSE_ORIGIN
  if (origin && (!origin.startsWith('https://') || new URL(origin).origin !== origin))
    throw Error('Set INHOUSE_ORIGIN to the external HTTPS origin.')
  if (!origin && process.env.NODE_ENV === 'production') throw Error('Set INHOUSE_ORIGIN for production.')
  let installed = !!(await store.transaction((db) => db.value('SELECT 1 FROM company')))
  if (!installed)
    await writeFile(setupPath, token(24), { mode: 0o600, flag: 'wx' }).catch((e) => {
      if (e.code !== 'EEXIST') throw e
    })
  return createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
    headers(res)
    const requestId = uid()
    res.setHeader('X-Request-Id', requestId)
    const started = performance.now()
    let operation = 'other'
    res.once('finish', () => {
      const ms = Math.round(performance.now() - started)
      if (ms >= 2000) console.warn(JSON.stringify({
        event: 'slow_request', operation, requestId, ms, status: res.statusCode,
        connections: store.pool.totalCount, waiting: store.pool.waitingCount,
      }))
    })
    const reply = (body: any, status = 200, mime = 'application/json; charset=utf-8') => {
      res.statusCode = status
      const data = body === null ? '' : Buffer.isBuffer(body) || typeof body === 'string' ? body : encode(body)
      res.setHeader('Content-Type', mime)
      res.setHeader('Content-Length', Buffer.byteLength(data))
      res.end(req.method === 'HEAD' ? undefined : data)
    }
    try {
      const h = req.headers,
        method = req.method,
        host = h.host ?? '',
        url = new URL(req.url ?? '/', 'http://localhost'),
        path = url.pathname.slice(1)
      // Log fixed routes and catalog names only. Paths, links and inputs can carry private data.
      if (['healthz', 'api/context', 'api/upload', 'api/send', 'api/sign-in', 'api/sign-out', 'api/can', 'api/act', 'mcp'].includes(path))
        operation = path
      else if (path.startsWith('api/file/')) operation = 'api/file'
      else if (path.startsWith('api/passkey/')) operation = 'api/passkey'
      else if (method === 'GET' || method === 'HEAD') operation = 'page'
      if (path === 'healthz' && method === 'GET')
        return reply({ ok: (await store.transaction((db) => db.value('SELECT 1'))) === 1 })
      if (origin ? host !== new URL(origin).host : !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))
        denied('Open this installation over HTTPS.')
      if (h.origin && method === 'POST' && h.origin !== (origin ?? 'http://' + host)) denied()
      const forwarded = String(h['x-real-ip'] ?? '')
      const address = origin && isIP(forwarded) ? forwarded : (req.socket.remoteAddress ?? '')
      if (!installed) installed = !!(await store.transaction((db) => db.value('SELECT 1 FROM company')))
      if (!installed) {
        if (!['', 'install'].includes(path)) missing()
        if (method === 'GET' || method === 'HEAD') return reply(await setupPage(), 200, types['.html'])
        if (method !== 'POST' || !h['content-type']?.startsWith('application/x-www-form-urlencoded')) denied()
        const data = new URLSearchParams((await payload(req, 32768)).toString())
        const code = (await readFile(setupPath, 'utf8')).trim()
        if (!code || !equal(code, (data.get('code') ?? '').trim()))
          denied('Use the setup code in the private data folder.')
        const result = await store.transaction((db) =>
          install(db, { ...Object.fromEntries(data), tools: data.getAll('tools[]'), url: origin }),
        )
        installed = true
        await unlink(setupPath).catch(() => {})
        return reply(await setupPage(result), 200, types['.html'])
      }
      const auth = authFor(req)
      if (auth.bearer && !['mcp', 'api/can', 'api/act'].includes(path)) denied()
      if (method !== 'POST' && path === 'mcp') {
        res.setHeader('Allow', 'POST')
        return reply({ code: 'not_allowed' }, 405)
      }
      if (method === 'GET' || method === 'HEAD') {
        if (path === 'api/context')
          return reply(await store.transaction((db) => pageContext(db, auth, url.searchParams.get('shop'))))
        if (path === 'config.json')
          return reply(
            await store.transaction(async (db) => ({
              demo: false,
              tools: (await company(db)).tools,
              labels: (await db.setting('setup', {})).labels ?? {},
              passkeys: await passkeyEnabled(db),
              check_model: !!process.env.INHOUSE_CHECK_MODEL,
            })),
          )
        const mark = /^api\/mark\/([0-9A-Z]{26})$/.exec(path)
        if (mark) {
          // Only re-encoded marks attached to a published page are public.
          const data = await store.transaction(async db => {
            const asset = await db.row('file',mark[1])
            if (!asset || !/^[A-Za-z0-9_-]{40,50}$/.test(asset.path)) missing()
            const published = asset.purpose === 'brand'
              ? await db.value('SELECT 1 FROM merchant_page WHERE logo_file=? AND merchant_id=? AND merchant_id IN (SELECT id FROM merchant WHERE off_at IS NULL)',[asset.id,asset.merchant_id])
              : asset.purpose === 'courier' && (await db.setting('courier_page',{})).logo === path
            if (!published || !['image/jpeg','image/webp'].includes(asset.kind)) missing()
            return asset
          })
          return reply(await storedBytes(data), 200, data.kind)
        }
        const file = /^api\/file\/([0-9A-Z]{26})$/.exec(path)
        if (file) {
          const row = await store.transaction(async (db) => privateFile(db, await identity(db, auth), file[1]))
          if (row.kind === 'text/csv') res.setHeader('Content-Disposition', 'attachment; filename="records.csv"')
          return reply(await storedBytes(row), 200, row.kind)
        }
        const shop = /^([a-z][a-z0-9-]{2,29})(\/agent\.json)?$/.exec(path)
        if (
          shop &&
          (await store.transaction((db) => db.value('SELECT 1 FROM merchant_page WHERE address=? AND merchant_id IN (SELECT id FROM merchant WHERE off_at IS NULL)', [shop[1]])))
        ) {
          if (shop[2])
            return reply({
              actions: Object.values(catalog()).filter(
                (a) => contract('roles').shop_keys.may_have.includes(a.needs) && a.name !== 'parcels.make_links',
              ),
              endpoint: '../api/act',
              authentication: 'Bearer',
            })
          res.setHeader('Location', '/#/t?shop=' + shop[1])
          return reply(null, 302)
        }
        const data = await asset(path)
        if (!path || path === 'index.html')
          headers(res, await store.transaction(async (db) => (await db.setting('map_tiles'))?.url))
        if (path === 'track.js') res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
        return reply(data, 200, types[extname(path) || '.html'])
      }
      if (method !== 'POST') return reply({ ok: false, code: 'not_allowed', say: 'Use POST.' }, 405)
      const small = path.startsWith('api/passkey/') || ['api/send','api/sign-in','api/sign-out','api/can'].includes(path)
      const bytes = await payload(req, small ? 65536 : 12582912)
      let body: Row = {},
        form: FormData | undefined
      const content = h['content-type'] ?? ''
      if (path === 'api/upload' && content.startsWith('multipart/form-data'))
        form = await new Response(bytes, { headers: { 'Content-Type': content } })
          .formData()
          .catch(() => bad('Check the file.'))
      else {
        if (!content.toLowerCase().startsWith('application/json')) bad('Send a JSON request.')
        try {
          body = JSON.parse(bytes.toString())
        } catch {
          if (path === 'mcp')
            return reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON.' } }, 400)
          bad('Check the request format.')
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) bad('Send named fields.')
      }
      if (path === 'api/act' && typeof body.action === 'string' && Object.hasOwn(catalog(), body.action))
        operation = body.action
      if (path === 'mcp') {
        const [status, result] = await store.transaction((db) => rpc(db, auth, body, h))
        if (status === 401) res.setHeader('WWW-Authenticate', 'Bearer realm="Inhouse"')
        return reply(result, status)
      }
      const answer: Answer = await store.transaction(async (db) => {
        if (!auth.bearer) verifyCsrf(db, String(h['x-inhouse-csrf'] ?? ''), auth.session ?? '')
        if (path === 'api/can') return appDecision(db, auth, body)
        if (path === 'api/upload') {
          const file = form?.get('file')
          if (!(file instanceof File)) bad('Choose a file.')
          return saveUpload(db, auth, file, String(form?.get('purpose')))
        }
        if (path === 'api/send') return loginBegin(db, String(body.phone ?? ''), address)
        if (path === 'api/sign-in') return loginFinish(db, body, address, h['user-agent'])
        if (path === 'api/sign-out') {
          if (auth.session) await db.update('session', auth.session, { revocation: now() }, 'id_hash')
          return { ok: true, session: '' }
        }
        if (path.startsWith('api/passkey/'))
          return passkey(db, auth, body, path.slice(12), address, h.origin, h['user-agent'])
        if (path === 'api/act') return action(db, auth, body, address)
        missing()
      })
      if (answer.session !== undefined) {
        res.setHeader(
          'Set-Cookie',
          `inhouse=${answer.session}; Path=/; HttpOnly; SameSite=Lax${origin ? '; Secure' : ''}${answer.session ? '' : '; Max-Age=0'}`,
        )
        delete answer.session
      }
      reply(answer)
    } catch (e: any) {
      if (e instanceof ActionError)
        return reply(e.answer, e.answer.code === 'not_found' ? 404 : e.answer.code === 'not_allowed' ? 403 : 400)
      const code = typeof e.code === 'string' && /^[A-Z0-9_]{2,32}$/.test(e.code) ? e.code : 'UNEXPECTED'
      console.error(JSON.stringify({ event: 'request_failed', operation, requestId, code, waiting: store.pool.waitingCount }))
      if (['POOL_BUSY','55P03','57014','40001','40P01','53300'].includes(code)) {
        res.setHeader('Retry-After', '3')
        return reply({ ok: false, code: 'busy', requestId, say: 'The server is busy. Try the same request again shortly.' }, 503)
      }
      reply(
        {
          ok: false,
          code: 'failed',
          requestId,
          say: 'The server could not finish that request. Check the private server log.',
        },
        500,
      )
    }
  })
}
