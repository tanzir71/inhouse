import { answerDeadline } from '../../app/rules/shop.js'
import { type Row, decode, now, uid, bad, missing, fail, fields } from '../core.js'
import { type Database, company } from '../database.js'
import { phone } from '../access.js'
import { Context } from '../actions.js'
import { localDate, dateString, timestamp, unix } from '../dates.js'
import { privateFile } from '../files.js'
import { limit, code, queueNotice, makeLink } from '../sessions.js'
import { nonempty, column, count, values, defaults, entries, first, roundMoney } from '../records.js'
import { Rules } from '../rules.js'
import { cash } from './cash.js'
import {
  parcels,
  many,
  hub,
  PARCEL_FROM,
  PARCEL_SELECT,
  parcelScope,
  parcel,
  parcelView,
  moveParcel,
} from './parcels.js'
import { plan } from './plan.js'

export async function heldCash(db: Database, rider: string): Promise<number> {
  return Math.trunc(
    Number(
      await db.value(
        "SELECT coalesce(sum(CASE WHEN p.paid_first=0 AND (s.done_at IS NULL OR EXISTS(SELECT 1 FROM try a WHERE a.stop_id=s.id AND a.result='delivered' AND a.paid_by='cash')) THEN p.cash ELSE 0 END),0)\n        FROM stop s JOIN run r ON s.run_id=r.id JOIN parcel p ON p.id=s.parcel_id WHERE r.rider_id=? AND r.state IN ('sent','out','back')",
        [rider],
      ),
    ) || 0,
  )
}

export function runScope(c: Context): any {
  let link
  if (c.who.link != null) {
    link = c.who.link
    if (link.kind !== 'rider') {
      missing()
    }
    return ['(r.id=? AND r.rider_id=?)', [link.about_id, c.who.id]]
  }
  return c.scope('r.hub_id', null, 'r.rider_id')
}

export async function runRow(c: Context, codeValue: string): Promise<any> {
  let scope
  let args
  ;[scope, args] = runScope(c)
  const r =
    (await c.db.one(
      `SELECT r.*,p.name AS rider_name FROM run r LEFT JOIN person p ON r.rider_id=p.id WHERE (${scope}) AND r.code=?`,
      [...args, codeValue],
    )) ?? missing()
  c.guard(r)
  return r
}

export async function runStops(c: Context, run: Row): Promise<any> {
  c.guard(run)
  return await c.db.all(PARCEL_SELECT + PARCEL_FROM + ' WHERE r.id=? AND p.closed_at IS NULL ORDER BY s.n', [
    run.id,
  ])
}

export async function runView(c: Context, run: Row): Promise<any> {
  let stop
  const stops = await runStops(c, run)
  const rider = (await c.db.row('rider', run.rider_id, 'person_id')) ?? {vehicle:'Needs rider',cash_limit:0}
  let cashValue = 0
  let done = 0
  const view: any[] = []
  for (let p of values(stops)) {
    cashValue += p.paid_first ? 0 : p.cash
    if (p.tried_at) {
      ++done
    }
    stop = parcelView(c, p, c.who.link != null)
    if (c.who.link != null) {
      stop = fields(stop, [
        'id',
        'address',
        'area',
        'recipient',
        'phone',
        'lat',
        'lng',
        'contents',
        'note',
        'instructions',
        'answer',
        'cash',
        'paid',
        'weight_g',
        'merchant_name',
        'status',
        'result',
        'paid_by',
        'tried_run',
        'version',
        'stop',
        'landmark',
        'time',
        'tries',
      ])
    }
    view.push(stop)
  }
  return defaults(fields(run, ['day', 'state', 'version', 'rider_name', 'back_by', 'km', 'minutes']), {
    id: run.code,
    hub: run.hub_id,
    rider: run.rider_id,
    plan: run.plan_id,
    stops: view,
    cash: cashValue,
    done,
    vehicle: rider.vehicle,
    limit: rider.cash_limit,
    holding: await heldCash(c.db, run.rider_id),
  })
}

export async function listRuns(c: Context): Promise<Row> {
  let scope
  let args
  let where
  let attributes
  ;[scope, args] = runScope(c)
  const filters: any[] = [`(${scope})`]
  for (let [key, col] of entries({ hub: 'hub_id', state: 'state', day: 'day', run: 'code' })) {
    if (c.input[key] != null && (key !== 'state' || c.name === 'parcels.list_runs')) {
      filters.push(`r.${col}=?`)
      args.push(c.input[key])
    }
  }
  if (!(c.input.state != null) || c.name !== 'parcels.list_runs') {
    filters.push("r.state<>'closed'")
  }
  const sql =
    'SELECT r.*,p.name AS rider_name FROM run r JOIN person p ON p.id=r.rider_id WHERE ' +
    values(filters).join(' AND ') +
    ' ORDER BY r.day DESC,r.code'
  const runs: any[] = []
  let left: any[] = []
  for (let r of values(await c.db.all(sql, args))) {
    runs.push(await runView(c, r))
  }
  if (c.who.link != null && !nonempty(runs)) {
    missing()
  }
  if (!(c.who.link != null)) {
    ;[where, attributes] = parcelScope(c)
    left = await c.db.all(
      "SELECT p.code AS id,p.area,CASE WHEN p.paid_first=1 THEN 0 ELSE p.cash END AS cash,CASE WHEN EXISTS(SELECT 1 FROM problem b WHERE b.parcel_id=p.id AND b.answered_at IS NULL) THEN 'Waiting for an answer' ELSE 'Waiting for a run' END AS no_run " +
        PARCEL_FROM +
        ` WHERE (${where}) AND p.status='at_hub' AND r.id IS NULL AND p.closed_at IS NULL
          AND (?::text IS NULL OR p.hub_id=?) AND (?::text IS NULL OR p.want_day IS NULL OR p.want_day<=?)`,
      [...attributes,c.input.hub??null,c.input.hub??null,c.input.day??null,c.input.day??null],
    )
  }
  return { runs, left }
}

export async function planRun(c: Context): Promise<any> {
  let run
  let eta
  const i = c.input
  const db = c.db
  const hubValue = await hub(c, i.hub)
  const id = hubValue.id
  const zone = (await company(db)).zone
  const current = localDate('now', zone).toFormat('yyyy-MM-dd')
  const today=i.day??current
  if(today<current)bad('Choose today or a later day.')
  const start = localDate(today + ' ' + i.leaves_at, zone)
  const end = localDate(today + ' ' + (i?.back_by ?? '21:00'), zone)
  const minutes = Math.trunc((end.toUnixInteger() - start.toUnixInteger()) / 60)
  if (minutes <= 0) {
    bad('Choose a return time after the start.')
  }
  const riders = await db.all(
    "SELECT d.* FROM rider d JOIN person p ON d.person_id=p.id WHERE p.state='active' AND d.hub_id=? AND d.paused_at IS NULL\n        AND NOT EXISTS(SELECT 1 FROM run r WHERE r.rider_id=d.person_id AND r.state IN ('sent','out','back')) ORDER BY d.person_id",
    [id],
  )
  for (let rider of values(riders)) {
    rider.cash_held = await heldCash(db, rider.person_id)
  }

  const rows = await db.all(
    "SELECT p.* FROM parcel p WHERE p.status='at_hub' AND p.hub_id=? AND p.closed_at IS NULL AND (p.want_day IS NULL OR p.want_day<=?)\n        AND NOT EXISTS(SELECT 1 FROM problem b WHERE b.parcel_id=p.id AND b.answered_at IS NULL)\n        AND NOT EXISTS(SELECT 1 FROM stop s JOIN run r ON r.id=s.run_id WHERE s.parcel_id=p.id AND (r.state IN ('sent','out','back') OR (r.state IN ('planned','draft') AND r.day<>?)))\n        ORDER BY CASE WHEN p.want_slot IS NOT NULL THEN 0 WHEN p.tries>0 THEN 1 ELSE 2 END,p.made_at,p.code",
    [id, today, today],
  )
  const summary = Rules.plan_runs(hubValue, rows, riders, i.max_parcels, minutes)
  const planValue = uid()
  if (!i.dry_run) {
    if (!summary.runs.length) {
      bad('No parcel fits. Add an available rider or change the times.')
    }
    for (let old of values(
      await db.all("SELECT * FROM run WHERE hub_id=? AND day=? AND state IN ('planned','draft')", [id,today]),
    )) {
      await c.update('run', old.id, { state: 'closed', closed_at: now() })
    }
  }
  for (let item of values(summary.runs)) {
    if (!i.dry_run) {
      run = await c.add('run', {
        code: 'R-' + (await db.serial('run', 100)),
        hub_id: id,
        rider_id: item.rider,
        day: today,
        leaves_at: dateString('Y-m-d\\TH:i:s\\Z', start.toUnixInteger()),
        back_by: end.toFormat('HH:mm'),
        km: item.km,
        minutes: item.minutes,
        plan_id: planValue,
        state: 'planned',
      })
      item.id = run.code
      for (let [j, p] of values(item.stops).entries()) {
        eta = start.toUnixInteger() + Math.trunc(Number(((j + 1) * item.minutes * 60) / count(item.stops)) || 0)
        await c.add('stop', {
          run_id: run.id,
          parcel_id: p.id,
          n: j + 1,
          eta: dateString('Y-m-d\\TH:i:s\\Z', eta),
        })
      }
    }
    item.stops = column(item.stops, 'code')
  }

  c.says = 'Planned ' + count(summary.runs) + ' runs from ' + hubValue.name
  return defaults(summary, { plan: planValue })
}

export async function undoPlan(c: Context): Promise<Row> {
  let current
  const db = c.db
  const sets = await db.all('SELECT * FROM run WHERE plan_id=?', [c.input.plan])
  if (!sets) {
    missing()
  }
  const log =
    (await db.one(
      "SELECT l.* FROM log l JOIN action_scope s ON s.log_id=l.id WHERE l.action='parcels.plan_run' AND s.table_name='run' AND s.record_id=? ORDER BY n DESC LIMIT 1",
      [sets[0].id],
    )) ?? missing()
  if (log.undone_by || log.undo_until <= now()) {
    fail('too_late', 'The plan cannot be undone now.')
  }
  const before = decode(db.open(log.before))
  const after = decode(db.open(log.after))
  for (let [index, saved] of values(before).entries()) {
    if (saved.table !== 'run') {
      continue
    }
    current = (await db.row('run', saved.id)) ?? missing()
    c.guard(current)
    if (current.version !== after[index].version) {
      fail('conflict', 'One of the runs has changed. Plan again.')
    }
    if (saved.before) {
      await c.update('run', saved.id, fields(saved.before, ['state', 'closed_at']))
    } else {
      await c.update('run', saved.id, { state: 'closed', closed_at: now() })
    }
  }
  await db.lock('journal')
  await db.update('log', log.id, {
    undone_by: String(1 + Math.trunc(Number(await db.value('SELECT max(n) FROM log')) || 0)),
  })
  return { undone: log.n }
}

export async function checkRider(db: Database, run: Row, amount: number): Promise<any> {
  let d
  d =
    (await db.one(
      "SELECT d.*,p.name,p.phone FROM rider d JOIN person p ON p.id=d.person_id WHERE d.person_id=? AND d.hub_id=? AND d.paused_at IS NULL AND p.state='active'",
      [run.rider_id, run.hub_id],
    )) ?? missing()
  if ((await heldCash(db, d.person_id)) + amount > d.cash_limit) {
    bad('This rider would be over the cash limit.')
  }
  return d
}

export async function assignRider(c: Context): Promise<Row> {
  let dest
  let p
  let view
  let n
  let old
  const i = c.input
  const db = c.db
  const run = await runRow(c, i.run)
  c.version(run)
  if (!values(['draft', 'planned']).includes(run.state)) {
    bad('This run has already left.')
  }
  if (!!nonempty(i?.stop)) {
    dest = i?.to_run != null ? await runRow(c, i.to_run) : run
    p = await parcel(c, i.stop)
    if (dest.state !== 'planned' || p.hub_id !== dest.hub_id || p.status !== 'at_hub') {
      bad('Choose a planned run at the same hub.')
    }
    await readyForDay(db,p,dest.day)
    if (p.run_id === dest.id) {
      return { id: dest.code }
    }
    view = await runView(c, dest)
    if (count(view.stops) >= 20) {
      bad('Choose a run with space.')
    }
    await checkRider(db, dest, view.cash + (p.paid_first ? 0 : p.cash))
    n = 1 + Math.trunc(Number(await db.value('SELECT max(n) FROM stop WHERE run_id=?', [dest.id])) || 0)
    if (p.run_id) {
      old = await runRow(c, p.run_code)
      if (old.state !== 'planned') {
        bad('The old run has already been sent.')
      }
      await c.update('stop', p.stop_id, { run_id: dest.id, n, eta: null })
      await c.update('run', old.id, [])
    } else {
      await c.add('stop', { run_id: dest.id, parcel_id: p.id, n })
    }
    await c.update('run', dest.id, [])
    return { id: dest.code }
  }
  const next = i?.rider ?? bad('Choose a rider.')
  await checkRider(db, defaults({ rider_id: next }, run), (await runView(c, run)).cash)
  await c.update('run', run.id, { rider_id: next })
  return { id: run.code, rider: next }
}

async function readyForDay(db:Database, p:Row, day:string) {
  if (p.want_day && p.want_day>day) bad('This parcel is due on '+p.want_day+'. Choose a later run.')
  if (await db.value('SELECT 1 FROM problem WHERE parcel_id=? AND answered_at IS NULL',[p.id]))
    bad('Resolve the open problem for '+p.code+' first.')
}

export async function sendRuns(c: Context): Promise<any> {
  let r
  let stops
  let d
  let tokenValue
  let url
  const db = c.db
  const out: any[] = []
  for (let codeValue of values(many(c.input.runs))) {
    r = await runRow(c, codeValue)
    stops = await runStops(c, r)
    if (!nonempty(stops) || r.state !== 'planned') {
      bad('Choose a planned run with at least one stop.')
    }
    if (r.day>localDate('now',(await company(db)).zone).toISODate()!) bad('Send this plan on the delivery day so the link stays valid.')
    if (!await db.row('rider',r.rider_id,'person_id')) bad('Assign an active rider at this hub before sending.')
    d = await checkRider(
      db,
      r,
      values(values(stops).map((p: any) => (p.paid_first ? 0 : p.cash))).reduce(
        (sum: number, item) => sum + Number(item),
        0,
      ),
    )
    tokenValue = await makeLink(db, 'rider', r.id, r.rider_id, 43200)
    for (let p of values(stops)) {
      c.guard(p)
      await readyForDay(db,p,r.day)
      if (p.status !== 'at_hub') {
        bad(p.code + ' is no longer at this hub.')
      }
      await moveParcel(c, p, 'on_run', 'rider', d.person_id, [], 'Sent on ' + codeValue)
    }
    await c.update('run', r.id, { state: 'sent', sent_at: now() })
    if ((url = await db.setting('public_url'))) {
      await queueNotice(
        db,
        d.phone,
        'Your run ' + codeValue + ' is ready. ' + String(url).replace(/\/+$/, '') + '/#/r/' + tokenValue,
        'run',
      )
    }
    out.push({ id: codeValue, rider: d.name, link: tokenValue })
  }
  c.says = 'Sent ' + count(out) + ' runs'
  return out
}

export async function recordTry(c: Context): Promise<Row> {
  const db = c.db
  const i = c.input
  const p = await parcel(c, i.parcel)
  c.version(p, fields(p, ['version', 'status', 'code']))
  if (!p.run_id || p.tried_at || p.status !== 'on_run') {
    fail('conflict', 'This stop has already changed. Open the run again.')
  }
  // Phone links identify a run by id. Desk actions use its display code.
  // Lock the same database row before deciding whether the last stop is done.
  await db.lockedRow('run', p.run_id)
  const r = await runRow(c, p.run_code)
  if (!values(['sent', 'out']).includes(r.state)) {
    bad('The hub must send this run first.')
  }
  const geo = i?.place ?? bad('Save the place where you tried.')
  if (Math.abs(geo.lat) > 90 || Math.abs(geo.lng) > 180 || geo.accuracy_m < 0) {
    bad('Check the location for this stop.')
  }
  const done = i.result === 'delivered'
  if (!done && !nonempty(i?.reason) && !nonempty(i?.photo)) {
    bad('Choose a reason or add a photo.')
  }
  if (!!nonempty(i?.photo)) {
    await privateFile(db, c.who, i.photo, 'delivery')
  }
  if (
    done &&
    !p.paid_first &&
    p.cash > 0 &&
    (!values(['cash', 'mobile', 'card']).includes(i?.paid_by ?? '') || (i?.amount ?? 0) !== p.cash)
  ) {
    bad('The payment must match the amount due.')
  }
  const away =
    p?.lat != null && p?.lng != null ? Math.trunc(Number(roundMoney(Rules.distance(p, geo))) || 0) : null
  const counted = away == null || away <= 300
  const tries = p.tries + Math.trunc(Number(counted) || 0)
  const at = dateString('Y-m-d\\TH:i:s\\Z', timestamp(i.at))
  if (timestamp(at) > unix() + 300) {
    bad('The attempt time is in the future.')
  }
  await c.add(
    'try',
    defaults(
      {
        parcel_id: p.id,
        stop_id: p.stop_id,
        n: tries,
        at,
        result: i.result,
        reason: i?.reason ?? null,
        paid_by: done ? (p.paid_first ? 'prepaid' : (i?.paid_by ?? 'none')) : 'none',
        amount: done && !p.paid_first ? p.cash : 0,
        photo_id: i?.photo ?? null,
        metres_away: away,
        by: c.who.id,
        sent_at: now(),
        counted: Math.trunc(Number(counted) || 0),
      },
      fields(geo, ['lat', 'lng', 'accuracy_m']),
    ),
  )
  const next = await moveParcel(
    c,
    p,
    i.result,
    done ? 'customer' : 'rider',
    done ? null : r.rider_id,
    { tries, done_at: done ? at : null },
    i?.reason ?? 'Delivered',
  )
  await c.update('stop', p.stop_id, { done_at: at })
  if (!done) {
    await c.add('problem', {
      parcel_id: p.id,
      why:
        (i?.reason ?? null) === 'nobody_home'
          ? 'nobody_home'
          : (i?.reason ?? null) === 'wrong_address'
            ? 'cant_reach'
            : 'asked',
      found: String(i?.reason ?? 'Could not deliver').replaceAll('_', ' '),
      opened_at: now(),
      answer_by: answerDeadline(now(),await db.value('SELECT time_zone FROM company LIMIT 1')),
    })
  }
  const back = !(await db.value('SELECT 1 FROM stop WHERE run_id=? AND done_at IS NULL', [r.id]))
  await c.update('run', r.id, { state: back ? 'back' : 'out', returned_at: back ? now() : null })
  return { id: p.code, status: next.status, version: next.version, tries, marked: !counted, complete: back }
}

export async function dispatchRuns(c: Context): Promise<any> {
  switch (c.name) {
    case 'parcels.list_runs':
      return await listRuns(c)
    case 'parcels.plan_run':
      return await planRun(c)
    case 'parcels.undo_plan':
      return await undoPlan(c)
    case 'parcels.assign_rider':
      return await assignRider(c)
    case 'parcels.send_runs':
      return await sendRuns(c)
    case 'parcels.record_try':
      return await recordTry(c)
  }
}
