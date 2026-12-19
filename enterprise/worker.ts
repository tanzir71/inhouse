import { createHmac } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createTransport } from 'nodemailer'
import { act } from './actions.js'
import { escalateCases, scheduledChecks } from './actions/checks.js'
import { mapOrder } from './actions/parcels.js'
import { quarterlyReview } from './actions/role-guard.js'
import { journal } from './audit.js'
import { ActionError, bad, decode, digest, encode, now, type Row, storage, uid } from './core.js'
import { payDate } from './dates.js'
import type { Database, Store } from './database.js'
import { csvRows, transfer } from './files.js'
import { queueNotice } from './sessions.js'

const env = process.env
export function senderConfigured() {
  return env.INHOUSE_SENDER === 'http'
    ? !!env.INHOUSE_SENDER_URL
    : env.INHOUSE_SENDER === 'email' && !!env.SMTP_URL && !!env.INHOUSE_FROM
}
async function deliver(to: Row, text: string, id: string) {
  switch (env.INHOUSE_SENDER ?? 'show') {
    case 'show':
      if (env.NODE_ENV === 'production') return false
      await appendFile(
        join(storage, 'outgoing', 'setup-messages.txt'),
        now() + ' · ' + to.phone.slice(-3) + ' · ' + text + '\n',
        { mode: 0o600 },
      )
      return true
    case 'http': {
      if (!env.INHOUSE_SENDER_URL) return false
      const headers = ['X-Inhouse-Event: ' + id]
      if (env.INHOUSE_SENDER_TOKEN) headers.push('Authorization: Bearer ' + env.INHOUSE_SENDER_TOKEN)
      const r = await transfer(env.INHOUSE_SENDER_URL, encode({ phone: to.phone, text }), headers, 65536)
      return r.status >= 200 && r.status < 300
    }
    case 'email': {
      if (!to.email || !env.SMTP_URL || !env.INHOUSE_FROM) return false
      const transport = createTransport({
        url: env.SMTP_URL, connectionTimeout: 10000, greetingTimeout: 10000,
        socketTimeout: 30000, disableFileAccess: true, disableUrlAccess: true,
      })
      const r = await transport.sendMail({
        from: env.INHOUSE_FROM,
        to: to.email,
        subject: 'Inhouse',
        text,
        messageId: '<' + id + '@inhouse.local>',
      })
      return !!r.accepted.length
    }
    default:
      return false
  }
}
// Recheck the challenge or recipient at dequeue time. A more recent code,
// a change of contact, or a revoked link can invalidate a queued message.
async function stillCurrent(db: Database, job: Row, to: Row, text: string) {
  if (job.kind === 'code') {
    if (job.created_at <= now(-300)) return false
    if (to.challenge?.login) return !!await db.value(
      `SELECT 1 FROM login_code WHERE rowid=? AND phone=? AND used_at IS NULL AND ends_at>? AND tries<5`,
      [to.challenge.login, to.phone, now()])
    if (to.challenge?.tracking) return !!await db.value(
      `SELECT 1 FROM track_code t JOIN parcel p ON p.id=t.parcel_id
       WHERE t.id=? AND t.used_at IS NULL AND t.ends_at>? AND t.tries<5
         AND p.phone=? AND p.hidden=0 AND p.closed_at IS NULL`, [to.challenge.tracking, now(), to.phone])
    return false
  }
  if (job.message_id && !await db.value(
    `SELECT 1 FROM message m JOIN parcel p ON m.parcel_id=p.id
       WHERE m.id=? AND p.phone=? AND p.hidden=0 AND p.closed_at IS NULL AND m.state='waiting'`,
    [job.message_id, to.phone])) return false
  const link = text.match(/\/#\/(?:r|v|o|c|q|t)\/([A-Za-z0-9_-]{32,})/)?.[1]
  if (link && !await db.value(
    'SELECT 1 FROM link WHERE token_hash=? AND revoked_at IS NULL AND ends_at>?', [digest(link),now()]))
    return false
  return true
}

export async function sendDue(store: Store, n = 100, send = deliver) {
  for (let i = 0; i < n; i++) {
    const job = await store.transaction(async db => {
      const row = await db.one(
        `SELECT * FROM delivery_queue WHERE sent_at IS NULL AND failed_at IS NULL AND next_at<=?
          ORDER BY next_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [now()])
      if (!row) return null
      let to: Row, text: string
      try {
        to = decode(db.open(row.recipient))
        text = db.open(row.body)
      } catch {
        // Keep the original ciphertext for recovery and back off without
        // spending a delivery attempt while a storage key is unavailable.
        await db.update('delivery_queue', row.id, { next_at: now(3600) })
        console.error(JSON.stringify({event:'notification_unreadable'}))
        return { skipped: true as const }
      }
      const allowed = row.tries < 5 && await stillCurrent(db, row, to, text)
      // The last in-flight attempt may have lost its acknowledgement. Do
      // not send a sixth copy or leave the order in a permanent waiting state.
      if (!allowed) {
        await finishNotice(db, row, false, true)
        return { skipped: true as const }
      }
      row.tries++
      row.next_at = now(180)
      await db.update('delivery_queue', row.id, { next_at: row.next_at, tries: row.tries })
      return { skipped: false as const, row, to, text }
    })
    if (!job) break
    if (job.skipped) continue
    let ok = false
    try {
      ok = await send(job.to, job.text, job.row.id)
    } catch {
      console.error('The sender could not deliver a queued message.')
    }
    await store.transaction(async db => {
      const current = await db.lockedRow('delivery_queue', job.row.id)
      if (!current || current.tries !== job.row.tries || current.next_at !== job.row.next_at ||
          current.sent_at || current.failed_at) return
      await finishNotice(db, current, ok, !ok && current.tries >= 5)
    })
  }
}

async function finishNotice(db: Database, job: Row, ok: boolean, failed: boolean) {
  await db.update('delivery_queue', job.id, ok || failed
    ? { sent_at: ok ? now() : null, failed_at: failed ? now() : null, body: db.seal('') }
    : { next_at: now(60 * job.tries) })
  if (job.message_id)
    await db.sql("UPDATE message SET state=? WHERE id=? AND state='waiting'",
      [ok ? 'sent' : failed ? 'failed' : 'waiting', job.message_id])
  if (job.buy_order_id && (ok || failed))
    await db.sql("UPDATE buy_order SET state=?,sent_at=?,version=version+1 WHERE id=? AND state='asked'",
      [ok ? 'sent' : 'not_sent', ok ? now() : null, job.buy_order_id])
}
export async function sendNews(store: Store, send = transfer) {
  for (let i = 0; i < 30; i++) {
    const job = await store.transaction(async (db) => {
      const r = await db.one(
        `SELECT j.*,s.url,s.secret FROM shop_news_sent j JOIN shop_news s ON s.id=j.shop_news_id
         JOIN merchant m ON m.id=s.merchant_id
         JOIN parcel p ON p.id=j.parcel_id AND p.merchant_id=m.id
         WHERE s.is_on=1 AND m.off_at IS NULL AND p.hidden=0 AND j.next_at<=?
           AND j.arrived_at IS NULL AND j.gave_up_at IS NULL ORDER BY j.next_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,
        [now()],
      )
      if (r) {
        if (decode(r.body).at <= now(-86400)) {
          await db.update('shop_news_sent', r.id, { gave_up_at: now(), next_at: null })
          return { expired: true } as Row
        }
        await db.update('shop_news_sent', r.id, { next_at: now(90), tries: r.tries + 1 })
      }
      return r
    })
    if (!job) break
    if (job.expired) continue
    let ok = false
    try {
      const mac = createHmac('sha256', store.keys.open(job.secret)).update(job.body).digest('hex')
      const r = await send(
        job.url,
        job.body,
        ['X-Inhouse-Signature: sha256=' + mac, 'X-Inhouse-Event: ' + job.id],
        65536,
      )
      ok = r.status >= 200 && r.status < 300
    } catch {}
    await store.transaction(async (db) => {
      const current = await db.lockedRow('shop_news_sent', job.id)
      if (!current || current.tries !== job.tries + 1 || current.arrived_at || current.gave_up_at) return
      const retry = [60, 300, 1800][job.tries] ?? 7200,
        expired = decode(job.body).at < now(retry - 86400)
      await db.update(
        'shop_news_sent',
        job.id,
        ok
          ? { arrived_at: now(), next_at: null }
          : expired
            ? { gave_up_at: now(), next_at: null }
            : { next_at: now(retry) },
      )
      if (ok) await db.update('shop_news', job.shop_news_id, { last_ok_at: now(), fails: 0 })
      else await db.sql('UPDATE shop_news SET fails=fails+1 WHERE id=?', [job.shop_news_id])
    })
  }
}
const headings: Record<string, string> = {
  yourno: 'their_number',
  order: 'their_number',
  orderno: 'their_number',
  theirnumber: 'their_number',
  customer: 'recipient',
  recipient: 'recipient',
  phone: 'phone',
  address: 'address',
  area: 'area',
  inside: 'contents',
  kg: 'kg',
  weightkg: 'kg',
  tocollect: 'cash',
  cash: 'cash',
  paid: 'paid',
  note: 'note',
}
async function sharedSheets(store: Store) {
  for (let i = 0; i < 30; i++) {
    const job = await store.transaction(async (db) => {
      const j = await db.one(
        'SELECT s.*,k.key_hash FROM shared_sheet s JOIN shop_key k ON s.key_id=k.id WHERE s.stopped_at IS NULL AND k.stopped_at IS NULL AND s.next_at<=? ORDER BY next_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED',
        [now()],
      )
      if (j) {
        j.next_at = now(3600)
        await db.update('shared_sheet', j.id, { next_at: j.next_at })
      }
      return j
    })
    if (!job) break
    let summary
    try {
      const r = await transfer(store.keys.open(job.url))
      if (r.status !== 200 || r.body.includes('\0')) bad('The site did not return a CSV file.')
      const [header = [], ...rows] = csvRows(r.body)
      const columns = header.map((s) => headings[s.toLowerCase().replace(/[^a-z]/g, '')] ?? '')
      if (
        ['their_number', 'recipient', 'phone', 'address', 'area', 'kg', 'cash'].some((k) => !columns.includes(k))
      )
        bad('Use the column headings in the merchant template.')
      const areas = await store.transaction((db) => db.setting('areas'))
      let added = 0,
        fix = 0,
        duplicates = 0
      for (let j = 0; j < rows.length; j += 500) {
        const orders = rows.slice(j, j + 500).map((row) => mapOrder(row, columns, areas))
        const reply = await store.transaction((db) =>
          act(db, 'parcels.add_order', { orders }, { bearer: job.key_hash }, { via: 'system' }),
        )
        if (!reply.ok) bad(reply.say ?? 'Check this sheet.')
        added += reply.result.added.length
        fix += reply.result.fix.length
        duplicates += reply.result.already_here.length
      }
      summary = `${added} added, ${fix} to fix, ${duplicates} already here.`
    } catch (e) {
      summary = e instanceof ActionError ? e.message : 'Unable to read the sheet. Check the public CSV address.'
    }
    await store.transaction((db) => db.sql(
      'UPDATE shared_sheet SET last_at=?,last_result=? WHERE id=? AND key_id=? AND next_at=? AND stopped_at IS NULL',
      [now(), summary, job.id, job.key_id, job.next_at]))
  }
}
async function followUp(db: Database) {
  await db.sql(`UPDATE approval SET state='ran_out' WHERE id IN (
    SELECT id FROM approval WHERE state='waiting' AND ends_at<=? ORDER BY ends_at LIMIT 500 FOR UPDATE SKIP LOCKED)`, [now()])
  for (const table of ['public_look','throttle'])
    await db.sql(`DELETE FROM ${table} WHERE ctid IN (
      SELECT ctid FROM ${table} WHERE at<? ORDER BY at LIMIT 5000 FOR UPDATE SKIP LOCKED)`, [now(-86400)])
  for (const r of await db.all(
    "SELECT p.*,b.id AS problem_id,b.opened_at,m.phone AS owner_phone FROM problem b JOIN parcel p ON p.id=b.parcel_id JOIN merchant m ON m.id=p.merchant_id WHERE b.answered_at IS NULL AND b.answer_by<=? AND p.status='at_hub' ORDER BY b.answer_by LIMIT 100 FOR UPDATE OF b,p SKIP LOCKED",
    [now()],
  )) {
    if (r.opened_at <= now(-259200)) {
      await db.update('problem', r.problem_id, {
        answer: 'bring_back',
        answered_by_kind: 'nobody',
        answered_at: now(),
        cost: 14000,
      })
      await db.update('parcel', r.id, { status: 'returning', return_requested: 1, version: r.version + 1 })
      await db.add('custody', {
        id: uid(),
        parcel_id: r.id,
        at: now(),
        kind: 'returning',
        to_kind: 'hub',
        to_id: r.hub_id,
        by: 'system',
      })
      await journal(
        db,
        { name: 'System' },
        'system.return',
        { ok: true },
        { via: 'system', place: r.hub_id },
        [],
        'Started a return for ' + r.code + ' after three days without an answer',
      )
    } else {
      await queueNotice(db, r.owner_phone, 'Please choose the next step for ' + r.code + '.', 'reminder')
      await db.update('problem', r.problem_id, { answer_by: now(86400) })
    }
  }
  for (const r of await db.all(
    "SELECT m.*,p.phone FROM message m JOIN parcel p ON p.id=m.parcel_id WHERE m.channel='WhatsApp' AND m.state='sent' AND m.at<? AND p.hidden=0 AND p.closed_at IS NULL ORDER BY m.at LIMIT 100 FOR UPDATE OF m SKIP LOCKED",
    [now(-600)],
  )) {
    await db.update('message', r.id, { channel: 'SMS', state: 'waiting' })
    await queueNotice(db, r.phone, r.text, 'fallback', null, r.id)
  }
}
async function nightlyBackup(db: Database) {
  if (!await db.tryLock('nightly backup')) return
  const schedule=await db.setting('nightly_backup',{})
  if (!schedule.enabled || !schedule.by) return
  const today=await payDate(db)
  if (today===schedule.last || schedule.retry>now()) return
  let result
  try {
    result = await act(db,'access.backup',{note:'Nightly copy for '+today},
      {internal_person:schedule.by},{via:'system',once:'nightly-backup-'+today,confirm:true})
  } catch {
    // act rolls its database work back to a savepoint. Persist the backoff
    // independently so a storage problem does not trigger a copy every tick.
    result = { ok:false, say:'Check backup storage and the database connection.' }
    await journal(db, { name: 'System' }, 'access.backup', { ok: false, code: 'failed' },
      { via: 'system' }, [], 'Nightly backup could not finish')
  }
  if (!result.ok) console.error(JSON.stringify({event:'nightly_backup_failed', retrySeconds:3600}))
  await db.set('nightly_backup',result.ok
    ? {enabled:true,by:schedule.by,last:today}
    : {...schedule,error:result.say||'Backup incomplete',retry:now(3600)})
}

export async function worker(store: Store) {
  if (!(await store.transaction((db) => db.value('SELECT 1 FROM company')))) return
  let failed = false
  async function stage(name: string, run: () => Promise<unknown>) {
    try {
      await run()
    } catch (e: any) {
      failed = true
      const code = /^[A-Z0-9_]{2,32}$/.test(e?.code ?? '') ? e.code : 'UNEXPECTED'
      console.error(JSON.stringify({ event: 'worker_failed', stage: name, code }))
    }
  }
  await stage('follow_up', () => store.transaction(followUp))
  await stage('review', () => store.transaction(async db => {
    if (await db.tryLock('quarterly review')) await quarterlyReview(db)
  }))
  await stage('notifications', () => sendDue(store))
  await stage('callbacks', () => sendNews(store))
  await stage('imports', () => sharedSheets(store))
  await stage('checks', async () => {
    const due = await store.transaction(db => db.all(
      "SELECT id FROM rule WHERE state='on' AND next_at<=? ORDER BY next_at LIMIT 30", [now()]))
    for (const rule of due)
      await stage('scheduled_check', () => store.transaction(db => scheduledChecks(db, rule.id)))
  })
  await stage('escalation', () => store.transaction(escalateCases))
  await stage('backup', () => store.transaction(nightlyBackup, {retries:0}))
  if (failed) throw new Error('One or more worker tasks failed.')
}
