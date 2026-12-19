import { setTimeout as delay } from 'node:timers/promises'
import { sheetData } from '../../app/tools/checks/rules.js'
import assert from 'node:assert/strict'
import { act } from '../../out/enterprise/actions.js'
import { can, personnel } from '../../out/enterprise/access.js'
import { catalog, contract, digest, now, uid } from '../../out/enterprise/core.js'
import { company } from '../../out/enterprise/database.js'
import { sessionFor } from '../../out/enterprise/sessions.js'
import { saveUpload } from '../../out/enterprise/files.js'
import { runBoundedQuery } from '../../out/enterprise/query.js'

async function staff(db, role) {
  const id = uid(),
    grant = uid(),
    place = await db.setting('default_place')
  await db.add('person', { id, company_id: (await company(db)).id, name: 'Sample ' + role, state: 'active' })
  await db.add('grant_', { id: grant, person_id: id, role_id: role, place_id: place, given_at: now() })
  return { id, grant, place }
}

export async function installedRoles(db) {
  const policy = contract('roles')
  for (const role of policy.roles) {
    const { id, grant, place } = await staff(db, role.id)
    const member = await personnel(db, id)
    assert.equal(member.role, role.id)
    await db.update('grant_', grant, { until_at: now(-1) })
    const expired = await personnel(db, id)
    for (const action of Object.values(catalog())) {
      const open = policy.links.anyone.includes(action.name)
      const label = role.id + ' ' + action.name
      assert.equal(can(member, action, null, place).ok, open || role.can.includes(action.needs), label)
      assert.equal(can(expired, action, null, place).ok, open, 'Expired ' + label)
    }
  }
}

export async function departures({ store, other, owner }) {
  const { id, auth } = await store.transaction(async (db) => {
    const { id } = await staff(db, 'field_person')
    const auth = { session: digest((await sessionFor(db, id, false)).session) }
    const shared = digest((await sessionFor(db, id, true)).session)
    await db.update('session', shared, { seen_at: now(-1201) }, 'id_hash')
    assert.equal((await act(db, 'visits.list_routes', {}, auth)).ok, true)
    assert.equal((await act(db, 'visits.list_routes', {}, { session: shared })).code, 'not_allowed')
    return { id, auth }
  })
  const input = { action: 'pay.list_runs', why: 'Cover a shift', until: now(300) }
  const request = (db) => act(db, 'access.ask', input, auth, { confirm: true })
  const pending = await store.transaction(request)
  assert.equal(pending.ok, true, pending.say)
  let waiting
  await store.transaction(async (db) => {
    const result = await act(
      db,
      'access.remove_person',
      { person: id, last_day: now().slice(0, 10), work_goes_to: owner },
      { internal_person: owner },
      { confirm: true },
    )
    assert.equal(result.ok, true, result.say)
    // Hold the departure open until the second writer is waiting on this
    // transaction. A sleep alone can accidentally exercise sequential writes.
    const blocker = await db.value('SELECT pg_backend_pid()')
    const started = Promise.withResolvers()
    waiting = other.transaction(async (queued) => {
      started.resolve(await queued.value('SELECT pg_backend_pid()'))
      return request(queued)
    })
    const pid = await Promise.race([started.promise, waiting])
    const deadline = Date.now() + 10000
    while (!(await db.value('SELECT ?::integer=ANY(pg_blocking_pids(?))', [blocker, pid]))) {
      assert.ok(Date.now() < deadline, 'The queued request did not wait for revocation')
      await delay(20)
    }
  })
  assert.equal((await waiting).code, 'not_allowed')
  await other.transaction(async (db) => {
    assert.equal((await act(db, 'visits.list_routes', {}, auth)).code, 'not_allowed')
    assert.deepEqual(await db.all('SELECT id,state FROM approval WHERE asked_by=?', [id]), [
      { id: pending.result.request, state: 'taken_back' },
    ])
  })
}

export async function fileColumns(db, owner) {
  const rows = [
    ['private', 'day', 'subject', 'ignored', 'ref', 'amount', 'status'],
    ['secret one', '2026-01-01', 'Shop A', 'secret two', 'Trip 1', '123.45', 'done'],
    ['secret three', '2026-01-01', 'Shop A', 'secret four', 'Trip 2', '0.55', 'done'],
  ]
  const browser = sheetData(rows)
  assert.equal(browser.hidden, 2)
  const auth = { internal_person: owner }
  const file = new File([rows.map((r) => r.join(',')).join('\n')], 'evidence.csv')
  const saved = await saveUpload(db, auth, file, 'checks')
  assert.equal(saved.ok, true, saved.say)
  const reply = await act(db, 'checks.add_file', { file: saved.result.id, name: 'Trips' }, auth, {
    confirm: true,
  })
  assert.equal(reply.ok, true, reply.say)
  const details = await act(db, 'checks.list_files', {}, auth)
  const source = details.result.find((s) => s.id === reply.result.id)
  assert.deepEqual(source.columns, browser.columns)
  assert.equal(source.hidden, browser.hidden)
  assert.equal(source.count, browser.rows.length)
  const spec = {
    look_at: 'file',
    last_days: 1,
    steps: [
      { field: 'status', op: 'eq', value: 'done' },
      { group: 'subject', order: 'times', minimum: 1, source: source.id },
    ],
  }
  const report = await runBoundedQuery(db, spec, '2026-01-01', '2026-01-01')
  assert.doesNotMatch(JSON.stringify([browser, reply, source, report]), /secret|ignored|private/)
  assert.equal(report.matches.length, 1)
  const [{ subject, times, amount, evidence }] = report.matches
  assert.deepEqual([subject, times, amount], ['Shop A', 2, 12400])
  const project = (records) => records.map((r) => browser.columns.map((k) => r[k])).sort()
  assert.deepEqual(project(evidence), project(browser.rows))
}
