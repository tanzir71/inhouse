import { can, identity, insist, isAssistant, validate, within } from './access.js'
import { access } from './actions/access.js'
import { grantRequest } from './actions/approvals.js'
import { checks } from './actions/checks.js'
import { parcels } from './actions/parcels.js'
import { pay } from './actions/pay.js'
import { plan } from './actions/plan.js'
import { orderQuote, shopProposal } from './actions/shop-batches.js'
import { visits } from './actions/visits.js'
import { journal, undo } from './audit.js'
import {
  type Action,
  type Actor,
  type Answer,
  type Auth,
  type Change,
  type Options,
  type Row,
  ActionError,
  bad,
  canonical,
  catalog,
  contract,
  decode,
  denied,
  digest,
  encode,
  equal,
  fail,
  fields,
  missing,
  now,
  uid,
} from './core.js'
import { type Database, identifier } from './database.js'
import { resolveNames } from './mcp.js'

export class Context {
  changes: Record<string, Change> = {}
  says: string | null = null
  waiting: string | null = null
  place: string | null = null
  checked: Row | null = null
  amount = 0
  private thresholds: Row = {}
  private guarded = new Map<string, string>()
  private created = new Set<string>()
  private versions = new Map<string, number>()
  approvalScope() {
    return digest(encode([...this.guarded].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))
  }
  private constructor(
    readonly db: Database,
    readonly who: Actor,
    readonly name: string,
    public input: Row,
    readonly options: Options,
    readonly approver: Actor | null,
    readonly action: Action,
    readonly via = options.via ?? 'page',
  ) {}
  static async create(
    db: Database,
    who: Actor,
    name: string,
    input: Row,
    options: Options = {},
    approver: Actor | null = null,
  ) {
    const action = catalog()[name] ?? denied('There is no rule for that action.')
    const c = new Context(db, who, name, validate(action.input, input), options, approver, action)
    if (isAssistant(who, c.via)) {
      insist(can(who, action, null, null, 0, c.via))
      c.input = await resolveNames(c, c.input)
    }
    const place = c.input.hub ?? c.input.place
    if (typeof place === 'string') c.place = place
    c.thresholds = { ...contract('roles').two_people_over, ...(await db.setting('two_people_over', {})) }
    c.guard()
    if (action.asks_a_person && !approver && !options.confirm) c.waiting ??= 'Review and confirm this action.'
    if (!approver && name === 'parcels.add_order' && who.merchant && isAssistant(who, c.via))
      c.waiting = 'Review the orders in Connect your shop.'
    if (name === 'access.answer' && isAssistant(who, c.via)) denied('A person must answer this request.')
    if (name === 'access.answer' && !options.confirm) bad('Confirm the decision before submitting it.')
    return c
  }
  may(name: string, row: Row | null = null) {
    return !!catalog()[name] && can(this.who, catalog()[name], row, null, 0, this.via).ok
  }
  guard(row: Row | null = null, amount = 0, place: string | null = null) {
    place ??= this.place
    const d = can(this.who, this.action, row, place, amount, this.via)
    insist(d)
    this.amount = Math.max(this.amount, amount)
    if (row) {
      // Bind batch approvals to every existing versioned record, including
      // records beyond the first. A preview can also create temporary IDs.
      if (row.id && row.version != null && !this.created.has(row.id) && !this.guarded.has(row.id)) {
        this.versions.set(row.id, row.version)
        this.guarded.set(row.id, encode([row.version, row.hub_id ?? row.place_id ?? place, amount]))
      }
      this.checked ??= row
      this.place ??= row.hub_id ?? row.place_id ?? null
    }
    if (this.approver) {
      const allowed = can(this.approver, this.action, row, place, amount)
      insist(allowed)
      if (allowed.waiting) fail('over_limit', allowed.waiting)
      return
    }
    if (d.waiting) this.waiting = d.waiting
    if (amount > (this.thresholds[this.name] ?? Number.MAX_SAFE_INTEGER))
      this.waiting = 'Someone else must also approve this.'
  }
  version(record: Row, visible?: Row | null) {
    const expected = this.input.seen_version ?? this.options.seen_version
    if (expected != null && record.version !== expected)
      fail('conflict', 'This changed while you were working. Choose which lines to keep.', {
        theirs: visible ?? fields(record, ['id', 'code', 'version', 'name', 'state']),
        yours: this.input.changes ?? this.input,
        by: record.changed_by ?? null,
        version: record.version,
      })
  }
  scope(place: string, merchant?: string | null, rider?: string | null, person?: string | null) {
    return within(this.who, this.action, place, merchant, rider, person)
  }
  async add(table: string, values: Row, pk = 'id') {
    if (this.action.kind === 'read') denied()
    const id = String(values[pk] ?? uid())
    const after = await this.db.add(table, { ...values, [pk]: id })
    this.created.add(id)
    this.changes[table + ':' + id] = { table, pk, id, before: null, after }
    return after
  }
  async update(table: string, id: string, values: Row, pk = 'id') {
    if (this.action.kind === 'read') denied()
    const previous = (await this.db.lockedRow(table, id, pk)) ?? missing()
    const key = table + ':' + id
    if (previous.version != null) {
      if (
        !this.changes[key] &&
        this.versions.has(id) &&
        previous.version !== this.versions.get(id)
      )
        fail('conflict', 'This changed while you were working. Reload before saving.')
      values = { ...values, version: previous.version + 1 }
    }
    if ('changed_by' in previous) values.changed_by = this.who.id
    if ('changed_at' in previous) values.changed_at = now()
    await this.db.update(table, id, values, pk)
    const after = (await this.db.row(table, id, pk)) ?? missing()
    const before = this.changes[key] ? this.changes[key].before : previous
    this.changes[key] = { table, pk, id: String(id), before, after }
    return after
  }
  shopId(requested?: string | null) {
    if (this.who.merchant && requested && this.who.merchant !== requested) missing()
    return this.who.merchant ?? requested ?? missing()
  }
}
// Lock before reading state for operations that decide a change from several
// rows. The transaction also owns the resulting writes and the journal entry.
// Always sort keys so overlapping batches acquire the same locks in order.
async function lockWork(c: Context) {
  const { name, input: i, who, db } = c
  const locks = new Set<string>()
  function claim(kind: string, value: unknown) {
    if (typeof value === 'string' && value.length <= 256) locks.add(kind + ':' + value)
  }
  if (name.startsWith('pay.') || ['checks.hold_pay','parcels.settle_gap','parcels.close_cash',
      'parcels.mark_paid','parcels.return_parcel','access.remove_person'].includes(name))
    locks.add('settlement')
  if (name === 'access.resolve_conflict') claim('edit conflict', i.conflict)
  if (name === 'access.schedule_backups') locks.add('nightly backup')
  if (name === 'access.draft_role') claim('role draft', i.role)
  if (name === 'parcels.set_courier_page') locks.add('courier page')
  if (['parcels.return_parcel','parcels.change_order','plan.answer_order'].includes(name))
    locks.add('inventory')
  if (
    [
      'access.change_person',
      'access.remove_person',
      'access.review',
      'access.invite',
      'access.change_role',
    ].includes(name)
  )
    locks.add('staff grants')
  if (['access.answer', 'access.take_back'].includes(name)) claim('approval', i.request)
  if (name.startsWith('plan.')) {
    if (
      [
        'plan.set_stock',
        'plan.settle_count',
        'plan.receive',
        'plan.move_stock',
        'plan.take_in',
        'plan.write_off',
        'plan.accept_orders',
        'plan.import_shop_orders',
      ].includes(name)
    )
      locks.add('inventory')
    claim('count', i.count ?? who.link?.about_id)
    claim('purchase', i.order)
    claim('line', i.line)
  }
  if (name.startsWith('parcels.')) {
    claim('parcel', i.parcel)
    claim('gap', i.gap)
    claim('problem', i.problem)
    claim('bag', i.bag)
    claim('pickup', i.pickup)
    claim('run', i.run)
    if (who.link) claim(who.link.kind, who.link.about_id)
    if (['parcels.record_try','parcels.count_cash','parcels.close_cash'].includes(name))
      claim('cash run', who.link?.about_id ?? i.run)
    if (['parcels.plan_run', 'parcels.undo_plan', 'parcels.assign_rider', 'parcels.send_runs'].includes(name))
      locks.add('dispatch')
    if (['parcels.set_shop_news','parcels.set_shop_sheet','parcels.set_shop_page'].includes(name))
      claim('shop settings', who.merchant ?? i.merchant)
    if (name === 'parcels.add_order') claim('intake', who.merchant ?? i.orders?.[0]?.merchant)
    for (const key of ['parcels', 'bags', 'runs']) {
      if (Array.isArray(i[key]) && i[key].length <= 500) for (const value of i[key]) claim(key.slice(0, -1), value)
    }
  }
  if (name.startsWith('visits.')) {
    claim('shop', i.shop)
    claim('route', i.route ?? who.link?.about_id)
    claim('photo', i.photo)
  }
  if (name.startsWith('checks.')) {
    claim('case', i.case ?? who.link?.about_id)
    claim('rule', i.rule)
  }
  if (locks.size)
    await db.sql('SELECT pg_advisory_xact_lock(hashtextextended(item, 0)) FROM unnest(?::text[]) AS items(item)', [
      [...locks].sort(),
    ])
}
export async function dispatch(c: Context): Promise<any> {
  if (c.action.kind !== 'read') await lockWork(c)
  if (c.name === 'access.answer') return answer(c)
  if (c.name === 'access.undo') return undo(c)
  const handlers: Record<string, (c: Context) => Promise<any>> = { parcels, access, pay, plan, visits, checks }
  return (handlers[c.name.split('.')[0]] ?? denied())(c)
}
async function approval(c: Context): Promise<Answer> {
  const { db, who } = c
  if (c.name === 'parcels.add_order' && who.merchant && isAssistant(who, c.via))
    return (await shopProposal(c)) as Answer
  if (!who.id || who.link || who.key) denied()
  const id = uid(),
    context = {
      merchant: who.merchant ?? null,
      via: c.via,
      version: c.checked?.version ?? null,
      record: c.checked?.id ?? null,
      scope: c.approvalScope(),
    }
  await db.add('approval', {
    id,
    action: c.name,
    input: db.seal(encode(c.input)),
    context: encode(context),
    why: c.options.why ?? '',
    amount: c.amount,
    place_id: c.place,
    asked_by: who.id,
    asked_by_assistant: who.assistant?.id ?? null,
    asked_at: now(),
    needs_from: c.action.needs,
    second_needed: 1,
    ends_at: now(isAssistant(who, c.via) ? 900 : 259200),
  })
  return { ok: false, code: 'waiting', say: c.waiting!, request: id, link: '#/access/approvals?request=' + id }
}
async function answer(c: Context) {
  const { db, input } = c
  const req = (await db.lockedRow('approval', input.request)) ?? missing()
  c.guard(req)
  if (req.state !== 'waiting' || req.ends_at <= now())
    fail('too_late', 'That request was already answered or expired.')
  if (req.asked_by === c.who.id) denied('Ask a different person to decide.')
  if (c.who.merchant) denied()
  const meta = decode(req.context)
  let result = null
  const permission = can(c.who, catalog()[req.action] ?? missing(), null, req.place_id, req.amount ?? 0)
  insist(permission)
  if (permission.waiting) denied()
  if (input.yes) {
    if (meta.kind === 'grant') result = await grantRequest(c, req, meta)
    else {
      if (['access.answer', 'access.undo'].includes(req.action)) denied()
      if (!meta.scope) fail('conflict', 'This request predates the current approval rules. Make another request.')
      const auth = req.asked_by_assistant
        ? { bearer: ((await db.row('assistant', req.asked_by_assistant)) ?? missing()).key_hash }
        : { internal_person: req.asked_by }
      const requester = await identity(db, auth)
      if (requester.id !== req.asked_by || (requester.merchant ?? null) !== (meta.merchant ?? null)) denied()
      const task = await Context.create(
        db,
        requester,
        req.action,
        decode(db.open(req.input)),
        { confirm: true, seen_version: meta.version, via: meta.via },
        c.who,
      )
      result = await dispatch(task)
      if (
        meta.scope !== task.approvalScope() ||
        task.place !== req.place_id ||
        (task.checked?.id ?? null) !== meta.record ||
        task.amount !== req.amount ||
        (task.checked?.version ?? null) !== meta.version
      )
        fail('conflict', 'The original request has changed. Make another request.')
      await journal(
        db,
        c.who,
        task.name,
        { ok: true },
        { why: 'Approved request ' + req.id },
        task.changes,
        task.says,
      )
    }
  }
  const state = input.yes ? 'yes' : 'no'
  await c.update('approval', req.id, {
    state,
    answered_by: c.who.id,
    answered_at: now(),
    note: input.note ?? null,
  })
  return { decision: state, result }
}
export async function chargeLimit(db: Database, who: Row) {
  const today = now().slice(0, 10)
  for (const [name, table] of Object.entries({ key: 'shop_key', assistant: 'assistant' }))
    if (who[name]) {
      const result = await db.sql(
        'UPDATE ' +
          identifier(table) +
          ' SET last_day=?,used=CASE WHEN last_day=? THEN used+1 ELSE 1 END,last_used_at=? WHERE id=? AND stopped_at IS NULL AND (last_day IS DISTINCT FROM ? OR used<a_day)',
        [today, today, now(), who[name].id, today],
      )
      if (!result.rowCount) fail('over_limit', 'This key has reached its daily limit.')
    }
}
class Waiting extends Error {}
const changesAccess = new Set([
  'access.invite', 'access.change_person', 'access.remove_person', 'access.review',
  'access.answer', 'access.undo', 'access.change_role', 'access.set_limits',
  'access.stop_assistant', 'access.stop_app', 'parcels.stop_shop_key', 'parcels.set_shop_sheet',
  'parcels.set_shop_person', 'parcels.remove_shop_person', 'parcels.set_merchant_can',
])

export async function act(
  db: Database,
  name: string,
  input: Row,
  auth: Auth = {},
  options: Options = {},
): Promise<Answer> {
  const dry = options.dry_run === true
  return db.atomic(async () => {
    let who: Actor = { id: null, name: 'Visitor' },
      c: Context | undefined,
      key = '',
      fingerprint = '',
      reply: Answer
    try {
      const publicAction = contract('roles').links.anyone.includes(name)
      if (!publicAction && catalog()[name]?.kind !== 'read') await db.accessLock(changesAccess.has(name))
      who = await identity(db, auth)
      if (publicAction) {
        who = { id: null, name: 'Visitor' }
        options = { ...options, once: undefined }
      }
      c = await Context.create(db, who, name, input, options)
      const once = options.once
      if (once != null && !dry && c.action.kind !== 'read') {
        if (typeof once !== 'string' || !once || Buffer.byteLength(once) > 256)
          bad('Choose a request key up to 256 characters.')
        key = db.hash('once', encode([who.id, auth.link ?? null, auth.bearer ?? null, once]))
        // A replay can expose saved results. Refuse it if the actor's effective
        // scope, merchant membership or delegated permissions changed.
        const scope = [
          who.merchant,
          who.shop_owner,
          who.person_can,
          who.rules,
          who.grants,
          who.key?.can,
          who.assistant?.can,
          who.assistant?.names_and_phones,
        ]
        // A browser assistant acting for a signed-in person cannot reuse a
        // page receipt. Keep existing human and offline receipts compatible.
        if (c.via === 'browser_tool') scope.push('browser_tool')
        fingerprint = digest(encode(canonical([name, c.input, scope])))
        await db.lock('once:' + key)
        const old = await db.row('once', key, 'key')
        if (old) {
          if (!equal(old.fingerprint, fingerprint)) bad('This request key was used for different data.')
          return decode(db.open(old.answer)) as Answer
        }
      }
      if (!dry && !options.charged) await chargeLimit(db, who)
      const task = c
      try {
        reply = await db.atomic(async () => {
          const result = await dispatch(task)
          if (dry) {
            const changes = Object.values(task.changes).map(({ table, id }) => ({ table, id }))
            if (result && typeof result === 'object') {
              delete result.secret
              delete result.token
              delete result.link
            }
            return { ok: true, result: { preview: result, changes, waiting: task.waiting } }
          }
          if (task.waiting) {
            if (name === 'parcels.add_order') task.options.quote = orderQuote(result)
            throw new Waiting()
          }
          return { ok: true, result }
        }, dry)
      } catch (e) {
        if (!(e instanceof Waiting)) throw e
        task.changes = {}
        reply = await approval(task)
      }
    } catch (e: any) {
      if (e instanceof ActionError) reply = e.answer
      else if (e instanceof RangeError)
        reply = { ok: false, code: 'bad_input', say: 'Check the amounts, dates and rates.' }
      else if (e.code === '23505')
        reply = { ok: false, code: 'conflict', say: 'Another record already uses this value.' }
      else if (e.code === '23514' || e.code === '23503' || e.code === '22P02')
        reply = { ok: false, code: 'bad_input', say: 'Check the record and its details.' }
      else throw e
      if (
        !dry &&
        reply.code === 'conflict' &&
        who.link &&
        ['parcels.record_try', 'visits.check_in','visits.save_visit', 'plan.save_count'].includes(name)
      ) {
        const review = uid(),
          data = {
            saved: reply.theirs ?? { note: reply.say },
            phone: input,
            version: options.seen_version ?? null,
          }
        await db.add('edit_conflict', {
          id: review,
          action: name,
          who: who.id ?? 'Link',
          payload: db.seal(encode(data)),
          at: now(),
        })
        reply = { ok: false, code: 'conflict', review, say: 'Both versions saved for review in the Log.' }
      }
      if (c) c.changes = {}
    }
    if (dry) return reply
    reply = await journal(db, who, name, reply, { ...options, place: c?.place }, c?.changes, c?.says)
    if (
      key &&
      (reply.ok || reply.review || reply.code === 'waiting') &&
      !who.link?.proof &&
      !['parcels.open_with_code', 'parcels.make_links', 'pay.payout_file'].includes(name)
    ) {
      const saved = structuredClone(reply)
      if (saved.result && typeof saved.result === 'object') delete saved.result.secret
      await db.add('once', {
        key,
        action: name,
        person_id: who.id,
        at: now(),
        answer: db.seal(encode(saved)),
        fingerprint,
      })
    }
    return reply
  }, dry)
}
