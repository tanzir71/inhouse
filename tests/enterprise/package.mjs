import { test } from 'node:test'
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { fixture, config } from './fixture.mjs'
import { privateBrowser, restrictedBrowser } from '../pages/private.mjs'
import { verifyClients } from '../pages/permission-clients.mjs'
import { capture } from '../pages/capture.mjs'

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
test(
  'Enterprise archive, HTTP server, six private tools, restricted pages, trial and mobile capture',
  { timeout: 240000 },
  async (t) => {
    const folder = resolve('release/enterprise')
    const version = JSON.parse(readFileSync('site/status.json')).version
    const archive = resolve('release', 'inhouse-' + version + '.zip')
    const build = () =>
      execFileSync(process.execPath, ['tools/build.mjs', '--release', '--check'], { windowsHide: true })
    build()
    const hash = sha(archive)
    build()
    assert.equal(sha(archive), hash)
    assert.equal(readFileSync(archive + '.sha256', 'utf8').split(' ')[0], hash)
    for (const line of readFileSync(join(folder, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
      const [expected, name] = line.split('  ')
      assert.doesNotMatch(name, /\.(?:php|sqlite)$|^server\/|schema\.sql|handover|^private\//)
      assert.equal(sha(join(folder, name)), expected, name)
    }
    const { store, dir } = await fixture(t)
    const { act } = await import('../../out/enterprise/actions.js')
    const { uid, now } = await import('../../out/enterprise/core.js')
    const { payDate } = await import('../../out/enterprise/dates.js')
    const { company } = await import('../../out/enterprise/database.js')
    const cli = (...args) =>
      JSON.parse(
        execFileSync(process.execPath, ['out/enterprise/main.js', ...args, '--json'], {
          cwd: folder,
          encoding: 'utf8',
          windowsHide: true,
        }),
      )
    assert.equal(cli('plan').setups.length, 8)
    let proc
    async function start() {
      proc = spawn(process.execPath, ['out/enterprise/main.js', 'serve'], {
        cwd: folder,
        env: { ...process.env, PORT: '0', HOST: '127.0.0.1' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      const [data] = await once(proc.stdout, 'data', { signal: AbortSignal.timeout(30000) })
      return 'http://127.0.0.1:' + Number(data.toString().trim().split(' ').at(-1)) + '/'
    }
    async function stop() {
      if (proc && proc.exitCode === null && proc.signalCode === null) {
        const exit = once(proc, 'exit')
        proc.kill()
        await exit
      }
    }
    t.after(stop)
    const setup = await start()
    assert.match(await (await fetch(setup)).text(), /Set up your workspace/)
    const body = new URLSearchParams({ ...config, code: readFileSync(join(dir, 'setup-code.txt'), 'utf8') })
    for (const tool of config.tools) body.append('tools[]', tool)
    const html = await (await fetch(setup, { method: 'POST', body })).text()
    const starter = html.match(/<code>([A-Za-z0-9_-]+)<\/code>/)?.[1]
    assert.ok(starter)
    assert.equal(existsSync(join(dir, 'setup-code.txt')), false)
    assert.equal(cli('install').changed, false)
    await stop()
    const base = await start()
    for (const file of [
      'data/',
      'private/setup-code.txt',
      '.env',
      'out/enterprise/main.js',
      'enterprise/migrations/001_operations.sql',
      'contracts/schema.sql',
      'examples/config.json',
      'package-lock.json',
    ]) {
      assert.equal((await fetch(base + file)).status, 404, file)
    }
    const post = (path, data, headers = {}) =>
      fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(data),
      })
    assert.equal((await post('api/act', { action: 'access.list_places' })).status, 403)
    const session = await (await fetch(base + 'api/context')).json()
    const forged = await post(
      'api/act',
      { action: 'access.list_places', internal_person: 'owner' },
      { 'X-Inhouse-CSRF': session.csrf },
    )
    assert.equal((await forged.json()).ok, false)
    assert.equal((await post('mcp', { jsonrpc: '2.0', method: 'initialize', id: 1 })).status, 401)
    const owner = await store.transaction((db) => db.setting('owner'))
    const invoke = async (name, input = {}) => {
      const r = await store.transaction((db) =>
        act(db, name, input, { internal_person: owner }, { confirm: true }),
      )
      assert.ok(r.ok, name + ' ' + r.say)
      return r.result
    }
    if (process.env.CHECK_CLIENTS === '1') {
      const credentials = await invoke('access.connect_app', {
        name: 'Permission tests',
        actions: ['parcels.list_orders', 'pay.approve_run'],
      })
      const home = mkdtempSync(join(tmpdir(), 'inhouse-clients-'))
      t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }))
      await verifyClients(
        base,
        folder,
        { ...credentials, person: owner },
        () => invoke('access.stop_app', { app: credentials.id }),
        [],
        home,
      )
    }
    await privateBrowser(t, base, starter, async (browser, url) => {
      const id = uid()
      await store.transaction(async (db) => {
        await db.add('person', {
          id,
          company_id: (await company(db)).id,
          name: 'Field Worker',
          phone: '+254712555416',
          state: 'active',
        })
        await db.add('grant_', {
          id: uid(),
          person_id: id,
          role_id: 'field_person',
          place_id: await db.setting('default_place'),
          given_at: now(),
        })
      })
      const { sessionFor } = await import('../../out/enterprise/sessions.js')
      const login = await store.transaction((db) => sessionFor(db, id, false))
      await restrictedBrowser(browser, url, login.session)
      const { id: shop } = await invoke('visits.add_shop', {
        name: 'Example shop',
        address: 'Example Street',
        area: 'West',
        place: { lat: -1.288, lng: 36.78, accuracy_m: 10 },
        kind: 'retail',
      })
      const { kind, number: version } = await invoke('visits.draft_steps', {
        name: 'Stock review',
        steps: [
          { id: 'display', type: 'photo', label: 'Display', must: true },
          { id: 'strips', type: 'number', label: 'Strip count', must: true },
        ],
      })
      await invoke('visits.publish', { kind, version, from: await store.transaction((db) => payDate(db)) })
      const { id: route } = await invoke('visits.change_route', {
        route: 'new',
        area: 'West',
        name: 'West route',
        person: id,
        shops: [shop],
      })
      const { link } = await invoke('visits.send_route', { route })
      await capture(browser, url, link, async () => {
        const [r] = await invoke('visits.find_photos')
        await invoke('visits.review_photo', { photo: r.id, marks: r.marks, result: 'fix_count' })
        return [
          r.counted,
          r.marks.length,
          (await invoke('visits.find_photos'))[0].counted,
          await store.transaction((db) => db.value("SELECT count(*) FROM file WHERE purpose='visit'")),
        ]
      })
    })
    await stop()
  },
)
