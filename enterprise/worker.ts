import { createHmac } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createTransport } from 'nodemailer'
import { act } from './actions.js'
import { scheduledChecks } from './actions/checks.js'
import { mapOrder } from './actions/parcels.js'
import { quarterlyReview } from './actions/role-guard.js'
import { journal } from './audit.js'
import { ActionError, bad, decode, encode, now, type Row, storage, uid } from './core.js'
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
      const transport = createTransport(env.SMTP_URL, { disableFileAccess: true, disableUrlAccess: true })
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
export async function sendDue(store: Store, n = 100) {
  for (let i = 0; i < n; i++) {
    const job = await store.transaction((db) =>
      db.one(
        'UPDATE delivery_queue SET next_at=?,tries=tries+1 WHERE id=(SELECT id FROM delivery_queue WHERE sent_at IS NULL AND next_at<=? AND tries<5 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *',
        [now(180), now()],
      ),
    )
    if (!job) break
    let ok = false
    try {
      if (job.kind !== 'code' || job.created_at > now(-300))
        ok = await deliver(decode(store.keys.open(job.recipient)), store.keys.open(job.body), job.id)
    } catch {
      console.error('The sender could not deliver a queued message.')
    }
    await store.transaction(async (db) => {
      const current = await db.lockedRow('delivery_queue', job.id)
      if (!current || current.tries !== job.tries || current.sent_at) return
      await db.update(
        'delivery_queue',
        job.id,
        ok ? { sent_at: now(), body: db.seal('') } : { next_at: now(60 * job.tries) },
      )
      if (job.message_id)
        await db.update('message', job.message_id, { state: ok ? 'sent' : job.tries >= 5 ? 'failed' : 'waiting' })
      if (job.buy_order_id && (ok || job.tries >= 5))
        await db.sql("UPDATE buy_order SET state=?,sent_at=?,version=version+1 WHERE id=? AND state='asked'", [
          ok ? 'sent' : 'not_sent',
          ok ? now() : null,
          job.buy_order_id,
        ])
    })
  }
}
async function sendNews(store: Store) {
  for (let i = 0; i < 30; i++) {
    const job = await store.transaction(async (db) => {
      const r = await db.one(
        'SELECT j.*,s.url,s.secret FROM shop_news_sent j JOIN shop_news s ON s.id=j.shop_news_id WHERE s.is_on=1 AND j.next_at<=? AND j.arrived_at IS NULL AND j.gave_up_at IS NULL ORDER BY j.next_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED',
        [now()],
      )
      if (r) await db.update('shop_news_sent', r.id, { next_at: now(90), tries: r.tries + 1 })
      return r
    })
    if (!job) break
    let ok = false
    try {
      const mac = createHmac('sha256', store.keys.open(job.secret)).update(job.body).digest('hex')
      const r = await transfer(
        job.url,
        job.body,
        ['X-Inhouse-Signature: sha256=' + mac, 'X-Inhouse-Event: ' + job.id],
        65536,
      )
      ok = r.status >= 200 && r.status < 300
    } catch {}
    await store.transaction(async (db) => {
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
      if (j) await db.update('shared_sheet', j.id, { next_at: now(3600) })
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
    await store.transaction((db) => db.update('shared_sheet', job.id, { last_at: now(), last_result: summary }))
  }
}
async function followUp(db: Database) {
  await db.sql("UPDATE approval SET state='ran_out' WHERE state='waiting' AND ends_at<=?", [now()])
  await db.sql('DELETE FROM public_look WHERE at<?', [now(-86400)])
  await db.sql('DELETE FROM throttle WHERE at<?', [now(-86400)])
  for (const r of await db.all(
    "SELECT p.*,b.id AS problem_id,b.opened_at,m.phone AS owner_phone FROM problem b JOIN parcel p ON p.id=b.parcel_id JOIN merchant m ON m.id=p.merchant_id WHERE b.answered_at IS NULL AND b.answer_by<=? AND p.status='at_hub' FOR UPDATE OF b,p SKIP LOCKED",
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
    "SELECT m.*,p.phone FROM message m JOIN parcel p ON p.id=m.parcel_id WHERE m.channel='WhatsApp' AND m.state='sent' AND m.at<? AND p.hidden=0 FOR UPDATE OF m SKIP LOCKED",
    [now(-600)],
  )) {
    await db.update('message', r.id, { channel: 'SMS', state: 'waiting' })
    await queueNotice(db, r.phone, r.text, 'fallback', null, r.id)
  }
}
async function nightlyBackup(db: Database) {
  await db.lock('nightly backup')
  const schedule=await db.setting('nightly_backup',{})
  if (!schedule.enabled || !schedule.by) return
  const today=await payDate(db)
  if (today===schedule.last || schedule.retry>now()) return
  const result=await act(db,'access.backup',{note:'Nightly copy for '+today},
    {internal_person:schedule.by},{via:'system',once:'nightly-backup-'+today,confirm:true})
  await db.set('nightly_backup',result.ok
    ? {enabled:true,by:schedule.by,last:today}
    : {...schedule,error:result.say||'Backup incomplete',retry:now(3600)})
}

export async function worker(store: Store) {
  if (!(await store.transaction((db) => db.value('SELECT 1 FROM company')))) return
  await store.transaction(followUp)
  await store.transaction(async (db) => {
    await db.lock('quarterly review')
    await quarterlyReview(db)
  })
  await sendDue(store)
  await sendNews(store)
  await sharedSheets(store)
  await store.transaction(scheduledChecks)
  await store.transaction(nightlyBackup,{retries:0})
}
