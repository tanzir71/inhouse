import { shopFields } from '../../app/rules/shop.js'
import { isAssistant, phone } from '../access.js'
import { Context } from '../actions.js'
import {
  type Row,
  bad,
  catalog,
  contract,
  decode,
  denied,
  digest,
  encode,
  fields,
  missing,
  now,
  token,
} from '../core.js'
import { company } from '../database.js'
import { dateString, localDate, shiftDate } from '../dates.js'
import { externalAddress, privateFile } from '../files.js'
import { column, count, defaults, entries, nonempty, roundMoney, values } from '../records.js'
import { queueNotice, revoke } from '../sessions.js'
import { many, parcel, shop } from './parcels.js'
import { answerBatch } from './shop-batches.js'

export async function merchantList(c: Context): Promise<any> {
  let scope
  let args
  const i = c.input
  ;[scope, args] = c.scope('p.hub_id', 'm.id', 'r.rider_id')
  const defaultValue = decode(
    (await c.db.value('SELECT permissions FROM merchant_can WHERE merchant_id IS NULL'))
      ? await c.db.value('SELECT permissions FROM merchant_can WHERE merchant_id IS NULL')
      : '{}',
  )
  const where: any[] = [`(${scope})`, 'm.off_at IS NULL']
  if (i?.text != null) {
    where.push('strpos(lower(m.name),lower(?))>0')
    args.push(i.text)
  }
  if (i?.plan != null) {
    where.push('m.plan=?')
    args.push(i.plan)
  }
  const sql =
    "SELECT m.*,count(p.id) AS weekly,count(*) FILTER (WHERE p.status='returned') AS returns,count(*) FILTER (WHERE p.status='delivered' AND p.tries<=1) AS firsts,\n        count(*) FILTER (WHERE p.status='delivered') AS delivered,x.permissions FROM merchant m LEFT JOIN merchant_can x ON x.merchant_id=m.id\n        LEFT JOIN parcel p ON p.merchant_id=m.id AND p.made_at>=? AND p.closed_at IS NULL\n        WHERE " +
    values(where).join(' AND ') +
    ' GROUP BY m.id,x.permissions ORDER BY m.name'
  const rows = await c.db.all(sql, [now(-604800), ...args])
  return values(rows).map((r: any) => {
    return defaults(fields(r, ['id', 'name', 'owner', 'phone', 'plan', 'weekly']), {
      status: r.state,
      back: r.weekly ? Math.trunc(Number(roundMoney((100 * r.returns) / r.weekly)) || 0) + '%' : '',
      first: r.delivered ? Math.trunc(Number(roundMoney((100 * r.firsts) / r.delivered)) || 0) + '%' : '',
      paid: r.pays_out,
      source: 'Orders',
      defaults: { ...defaultValue },
      can: r.permissions ? decode(r.permissions) : null,
    })
  })
}

function contactNumber(input: string) {
  const number = input.trim()
  if (number && !/^\+?[\d ()-]{5,26}$/.test(number)) bad('Enter a public phone number.')
  return number
}

async function setCourierPage(c: Context) {
  const { name, colour, phone = '', logo, remove_logo } = c.input
  if (c.who.merchant || c.who.key || isAssistant(c.who,c.via)) denied()
  if (!name.trim() || name.length > 60 || !/^#[a-f0-9]{6}$/i.test(colour)) bad('Choose a name and colour.')
  const previous = await c.db.row('setting','courier_page','name')
  const current = decode(previous?.value, {})
  const mark = remove_logo ? null : logo ? 'api/mark/' + (await privateFile(c.db,c.who,logo,'courier')).id : current.logo
  const page = { name:name.trim(), colour, phone:contactNumber(phone), mobile_money:contactNumber(c.input.mobile_money??current.mobile_money??''), logo:mark ?? null }
  if (previous) await c.update('setting','courier_page',{value:encode(page)},'name')
  else await c.add('setting',{name:'courier_page',value:encode(page)},'name')
  return page
}

export function shopSwitches(row: Row) {
  return shopFields(decode(row?.show,{}))
}

export function publicShop(row: Row) {
  const show = shopSwitches(row)
  return { ...fields(row,['name','address','line','colour']), show, languages:decode(row.languages,['English']),
    phone:show.phone ? row.phone : null, hours:show.phone ? row.hours : null,
    logo:row.logo_file ? 'api/mark/' + row.logo_file : null }
}

export async function getShopPage(c: Context): Promise<any> {
  let pending
  const m = await shop(c, c.input.merchant ?? null)
  const db = c.db
  const id = m.id
  const row = (await db.row('merchant_page', id, 'merchant_id')) ?? {
    name: m.name,
    line: '',
    colour: '#1d4f91',
    address: '',
  }
  let out: any = defaults(
    fields(row, ['name', 'address', 'colour', 'line', 'phone', 'hours', 'return_days', 'version']),
    {
      plan: m.plan,
      logo: row.logo_file ? 'api/mark/' + row.logo_file : null,
      show: shopSwitches(row),
      languages: decode(row?.languages ?? null, ['English']),
      messages: { ...decode(row?.messages ?? null) },
      can: { ...(c.who.rules ?? []) },
    },
  )
  out = defaults(out, { people: [], keys: [], activity: [], news: [] })
  if (c.may('parcels.set_shop_person')) {
    out.people = await db.all(
      'SELECT p.id,p.name,p.phone,m.can,(SELECT max(seen_at) FROM session WHERE person_id=p.id) AS last FROM person p JOIN merchant_person m ON p.id=m.person_id WHERE m.merchant_id=? AND m.left_at IS NULL',
      [id],
    )
    for (let p of values(out.people)) {
      p.grants = await db.all('SELECT role_id AS role FROM grant_ WHERE person_id=? AND ended_at IS NULL', [p.id])
      p.person_can = decode(p.can)
      delete p.can
    }

    out.activity = await db.all(
      'SELECT l.n AS id,l.says,l.at,l.result FROM log l JOIN merchant_person m ON l.person_id=m.person_id WHERE m.merchant_id=? ORDER BY l.n DESC LIMIT 15',
      [id],
    )
  }
  if (c.may('parcels.stop_shop_key')) {
    out.keys = await db.all(
      'SELECT id,name,kind,can,a_day,assistant_until AS until,made_at,last_used_at AS last_at,last_used_at AS last,used AS orders FROM shop_key WHERE merchant_id=? AND stopped_at IS NULL',
      [id],
    )
    for (let key of values(out.keys)) {
      key.can = decode(key.can)
    }

    out.requests = []
    if (!!nonempty(c.who.shop_owner) && !isAssistant(c.who, c.via)) {
      pending = await db.all(
        'SELECT s.*,k.name FROM shop_batch_review s LEFT JOIN shop_key k ON k.id=s.key_id WHERE s.merchant_id=? AND s.person_id=? AND s.decision IS NULL AND s.ends_at>? AND (s.key_id IS NULL OR k.stopped_at IS NULL AND k.assistant_until>?) ORDER BY s.ends_at LIMIT 10',
        [id, c.who.id, now(), now()],
      )
      for (let r of values(pending)) {
        ;(out.requests ??= []).push(
          defaults(fields(r, ['id', 'name', 'ends_at']), {
            input: decode(db.open(r.input)),
            quote: decode(db.open(r.quote)),
          }),
        )
      }
    }
    out.news = await db.all(
      'SELECT id,url,events,is_on AS "on",last_ok_at,fails FROM shop_news WHERE merchant_id=? ORDER BY id DESC',
      [id],
    )
    for (let r of values(out.news)) {
      r.events = decode(r.events)
      r.deliveries = await db.all(
        `SELECT j.event,p.code,j.tries,j.next_at,j.arrived_at,j.gave_up_at
           FROM shop_news_sent j LEFT JOIN parcel p ON p.id=j.parcel_id AND p.merchant_id=?
          WHERE j.shop_news_id=? ORDER BY j.id DESC LIMIT 20`,
        [id,r.id],
      )
    }

    out.sheet = await db.one(
      'SELECT last_at,next_at,last_result FROM shared_sheet WHERE merchant_id=? AND stopped_at IS NULL',
      [id],
    )
  }
  return out
}

export async function setShopPage(c: Context): Promise<any> {
  const i = c.input
  const db = c.db
  const m = await shop(c, i?.merchant ?? null)
  const id = m.id
  const row = await db.row('merchant_page', id, 'merchant_id')
  const slug = String(String(i?.address ?? row?.address ?? '').trim()).toLowerCase()
  const reserved = String(
    'api app demo docs m t r v c o q mcp trial data install server setup tools assets track parcels pay plan checks visits access guide sign-in admin lib',
  ).split(' ')
  if (
    !new RegExp('^[a-z][a-z0-9-]{2,29}$', '').test(slug) ||
    values(reserved).includes(slug) ||
    (await db.value('SELECT 1 FROM merchant_page WHERE address=? AND merchant_id<>?', [slug, id]))
  ) {
    bad('Choose another shop address.')
  }
  const colour = i?.colour ?? row?.colour ?? '#1d4f91'
  if (!new RegExp('^#[0-9a-f]{6}$', 'i').test(colour)) {
    bad('Choose a six digit colour.')
  }
  const data: Row = {
    name: String(i?.name ?? row?.name ?? m.name ?? '').trim(),
    colour,
    address: slug,
    line: i?.line ?? row?.line ?? '',
  }
  if (data.name === '' || String(data.name ?? '').length > 100 || String(data.line ?? '').length > 200) {
    bad('Use a short shop name and a short line.')
  }
  for (let key of ['show', 'messages']) {
    if (i?.[key] != null) {
      for (let v of values(i[key])) {
        if (!(typeof v === 'boolean')) {
          bad('Choose on or off.')
        }
      }
      data[key] = encode({ ...i[key] })
    }
  }
  if (i?.languages != null) {
    data.languages = encode(
      values(values(['English', 'Swahili']).filter((item) => values(i.languages).includes(item))),
    )
  }
  if (i.phone != null) data.phone = contactNumber(i.phone)
  if (i.hours != null) data.hours = String(i.hours).trim().slice(0,100)
  if (i.return_days != null) data.return_days = i.return_days
  if (i.remove_logo) data.logo_file = null
  else if (i?.logo != null) {
    data.logo_file = (await privateFile(db, c.who, i.logo, 'brand')).id
  }
  if (nonempty(row)) {
    await c.update('merchant_page', id, data, 'merchant_id')
  } else {
    await c.add('merchant_page', defaults({ merchant_id: id }, data), 'merchant_id')
  }
  return data
}

export async function setMerchantCan(c: Context): Promise<Row> {
  let rowid
  const i = c.input
  const id = i?.merchant ?? null
  const db = c.db
  if (id) {
    await shop(c, id)
  }
  const valid = column(contract('roles').roles, null, 'id').merchant.can
  for (let [key, value] of entries(i.can)) {
    if (!values(valid).includes(key) || !(typeof value === 'boolean')) {
      bad('Choose a permission for this shop.')
    }
  }
  const row = await db.one('SELECT * FROM merchant_can WHERE merchant_id IS NOT DISTINCT FROM ?', [id])
  const data: Row = { permissions: encode({ ...i.can }), changed_by: c.who.id }
  if (row) {
    await c.update('merchant_can', String(row.rowid ?? ''), data, 'rowid')
  } else {
    rowid = String((await db.serial('merchant_can')) ?? '')
    await c.add('merchant_can', defaults({ rowid, merchant_id: id }, data), 'rowid')
  }
  return { merchant: id, can: i.can }
}

export async function createShopPerson(
  c: Context,
  m: Row,
  name: string,
  number: string,
  role: string,
  rights: any,
  owner: boolean = false,
): Promise<string> {
  const db = c.db
  number = phone(number)
  if (await db.value('SELECT 1 FROM person WHERE phone=?', [number])) {
    bad('This phone already belongs to an account.')
  }
  const person = await c.add('person', { name, phone: number, state: 'invited', company_id: c.who.company })
  const id = person.id
  await c.add(
    'merchant_person',
    {
      person_id: id,
      merchant_id: m.id,
      is_owner: Math.trunc(Number(owner) || 0),
      can: encode(rights),
      added_by: c.who.id,
      added_at: now(),
    },
    'person_id',
  )
  await c.add('grant_', { person_id: id, role_id: role, given_at: now(), given_by: c.who.id })
  await queueNotice(
    db,
    number,
    'Your shop account for ' + m.name + ' is ready. Open the courier workspace and sign in with this phone.',
    'invitation',
  )
  return id
}

export async function shopPerson(c: Context): Promise<Row> {
  let row
  let allowed
  let p
  const i = c.input
  const db = c.db
  const m = await shop(c, i?.merchant ?? null)
  let id: any = i?.person ?? null
  if (id) {
    row =
      (await db.one('SELECT * FROM merchant_person WHERE person_id=? AND merchant_id=? AND left_at IS NULL', [
        id,
        m.id,
      ])) ?? missing()
    if (row.is_owner || c.who.id === id) {
      denied('The owner keeps control of this account.')
    }
  }
  if (c.name === 'parcels.remove_shop_person') {
    await c.update('merchant_person', id, { left_at: now() }, 'person_id')
    await c.update('person', id, { state: 'left', left_on: dateString('Y-m-d') })
    await db.sql('UPDATE passkey SET revoked_at=? WHERE person_id=? AND revoked_at IS NULL', [now(),id])
    await revoke(db, id)
    await db.sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL', [now(), id])
    return { removed: id }
  }
  const canValue = many(i.can)
  let role = null
  for (let r of values(contract('roles').roles)) {
    if (
      String(r.id).startsWith('merchant_') &&
      !nonempty(values(canValue).filter((item) => !values(r.can).includes(item))) &&
      !nonempty(values(r.can).filter((item) => !values(canValue).includes(item)))
    ) {
      role = r.id
    }
  }
  if (!role) {
    bad('Choose a packing, customer or accounts role.')
  }
  for (let right of values(canValue)) {
    allowed = false
    for (let a of values(catalog())) {
      if (a.needs === right && c.may(a.name)) {
        allowed = true
        break
      }
    }
    if (!nonempty(allowed)) {
      denied('You cannot give a permission you do not have.')
    }
  }
  if (!id) {
    if (!nonempty(i?.phone) || !nonempty(i?.name)) {
      bad('Enter a name and a phone number.')
    }
    id = await createShopPerson(c, m, i.name, i.phone, role, canValue)
  } else {
    p = fields(i, ['name', 'phone'])
    if (p?.phone != null) {
      p.phone = phone(p.phone)
      await db.sql('UPDATE login_code SET used_at=? WHERE phone=(SELECT phone FROM person WHERE id=?) AND used_at IS NULL', [now(),id])
    }
    await c.update('person', id, p)
    await c.update('merchant_person', id, { can: encode(canValue) }, 'person_id')
    await db.sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL', [now(), id])
    await c.add('grant_', { person_id: id, role_id: role, given_at: now(), given_by: c.who.id })
    await revoke(db, id)
  }
  return { id, role }
}

export async function shopKey(c: Context): Promise<Row> {
  let key
  let events
  let row
  let ok
  let old
  let data
  const i = c.input
  const db = c.db
  const m = await shop(c)
  if (!c.who.shop_owner || c.who.key != null || isAssistant(c.who, c.via)) {
    denied('The shop owner must manage keys in person.')
  }
  if (c.name === 'parcels.stop_shop_key') {
    key =
      (await db.one('SELECT * FROM shop_key WHERE id=? AND merchant_id=? AND stopped_at IS NULL', [
        i.key,
        m.id,
      ])) ?? missing()
    await c.update('shop_key', key.id, { stopped_at: now() })
    await db.sql('UPDATE shared_sheet SET stopped_at=? WHERE key_id=?', [now(), key.id])
    return { stopped: key.id }
  }
  const secret = token()
  if (c.name === 'parcels.set_shop_news') {
    // An unreachable endpoint must still be switchable off.
    await db.sql('UPDATE shop_news SET is_on=0 WHERE merchant_id=? AND is_on=1', [m.id])
    await db.sql(`UPDATE shop_news_sent SET gave_up_at=?,next_at=NULL
      WHERE shop_news_id IN (SELECT id FROM shop_news WHERE merchant_id=?)
        AND gave_up_at IS NULL AND arrived_at IS NULL`, [now(), m.id])
    if (!i.on) return { on: false }
    await externalAddress(i.url)
    events = many(i.events, 20)
    if (
      nonempty(
        values(events).filter(
          (item) =>
            !values([
              'made',
              'picked_up',
              'at_hub',
              'between_hubs',
              'on_run',
              'failed',
              'returning',
              'returned',
              'delivered',
              'cancelled',
            ]).includes(item),
        ),
      )
    ) {
      bad('Choose the events to send.')
    }
    row = await c.add('shop_news', {
      merchant_id: m.id,
      url: i.url,
      secret: db.seal(secret),
      events: encode(events),
      is_on: Math.trunc(Number(i.on) || 0),
    })
    return { id: row.id, secret }
  }
  const isSheet = c.name === 'parcels.set_shop_sheet'
  const canValue = isSheet ? ['parcels.orders.add'] : many(i.can)
  if (nonempty(values(canValue).filter((item) => !values(contract('roles').shop_keys.may_have).includes(item)))) {
    denied()
  }
  for (let perm of values(canValue)) {
    ok = false
    for (let a of values(catalog())) {
      if (a.needs === perm && c.may(a.name)) {
        ok = true
      }
    }
    if (!ok) {
      denied()
    }
  }
  if (isSheet) {
    await externalAddress(i.url)
  }
  key = await c.add('shop_key', {
    merchant_id: m.id,
    name: i?.name ?? 'Order sheet',
    kind: isSheet ? 'sheet' : 'site',
    assistant_until: !isSheet && !!nonempty(i?.assistant) ? now(90 * 86400) : null,
    key_hash: digest(secret),
    ends_with: String(secret).slice(-4),
    can: encode(canValue),
    a_day: i?.a_day ?? 2000,
    made_by: c.who.id,
    made_at: now(),
  })
  if (isSheet) {
    old = await db.one('SELECT * FROM shared_sheet WHERE merchant_id=?', [m.id])
    data = { merchant_id: m.id, url: db.seal(i.url), key_id: key.id, next_at: now(), stopped_at: null }
    if (old) {
      await c.update('shop_key', old.key_id, { stopped_at: now() })
      await c.update('shared_sheet', old.id, data)
    } else {
      await c.add('shared_sheet', data)
    }
    return { id: key.id }
  }
  return { id: key.id, secret }
}

export async function merchants(c: Context): Promise<any> {
  let list
  let m
  const i = c.input
  switch (c.name) {
    case 'parcels.list_merchants': {
      return await merchantList(c)
    }
    case 'parcels.add_merchant': {
      if (!values(['small_shop', 'large_shop', 'standard']).includes(i.plan)) {
        bad('Choose a rate plan.')
      }
      return await c.add('merchant', {
        name: i.name,
        phone: phone(i.phone),
        plan: i.plan,
        state: 'Waiting',
        joined_on: dateString('Y-m-d'),
      })
    }
    case 'parcels.invite_merchant': {
      list = many(i.merchants)
      for (let id of values(list)) {
        m = await shop(c, id)
        if (
          !(await c.db.value(
            'SELECT 1 FROM merchant_person WHERE merchant_id=? AND is_owner=1 AND left_at IS NULL',
            [id],
          ))
        ) {
          await createShopPerson(c, m, m.owner ? m.owner : m.name, m.phone, 'merchant', [], true)
        }
        await c.update('merchant', id, { invited_at: now(), state: 'Invited' })
      }
      return { invited: count(list) }
    }
    case 'parcels.answer_shop_request': {
      return await answerBatch(c)
    }
    case 'parcels.shop_page': {
      return await getShopPage(c)
    }
    case 'parcels.set_courier_page':
      return setCourierPage(c)
    case 'parcels.set_shop_page': {
      return await setShopPage(c)
    }
    case 'parcels.set_merchant_can': {
      return await setMerchantCan(c)
    }
    case 'parcels.set_shop_person': {
    }
    case 'parcels.remove_shop_person': {
      return await shopPerson(c)
    }
    default: {
      return await shopKey(c)
    }
  }
}

export async function queueCustomer(
  c: Context,
  p: Row,
  text: string,
  step: string = 'manual',
  rule: Row | null = null,
): Promise<void> {
  let date
  let time
  let from
  let to
  let resume
  const db = c.db
  const channels = decode(rule?.channels ?? null, ['SMS'])
  const message = await c.add('message', {
    parcel_id: p.id,
    merchant_id: p.merchant_id,
    step,
    channel: channels?.[0] ?? 'SMS',
    way: 'out',
    text,
    at: now(),
    state: 'waiting',
  })
  let at: any = now()
  if (step !== 'on_the_way' && rule?.quiet_from != null && rule?.quiet_to != null) {
    date = localDate('now', (await company(db)).zone)
    time = date.toFormat('HH:mm')
    from = rule.quiet_from
    to = rule.quiet_to
    if (from > to ? time >= from || time < to : time >= from && time < to) {
      resume = shiftDate(date, (time >= to ? 'tomorrow ' : 'today ') + to)
      at = dateString('Y-m-d\\TH:i:s\\Z', resume.toUnixInteger())
    }
  }
  await queueNotice(db, p.phone, text, 'parcel', null, message.id, at)
}

export async function messages(c: Context): Promise<any> {
  let scope
  let args
  let messagesValue
  let rules
  let data
  const db = c.db
  const i = c.input
  if (c.name === 'parcels.list_messages') {
    ;[scope, args] = c.scope('p.hub_id', 'p.merchant_id')
    if (i?.parcel != null) {
      scope += ' AND p.code=?'
      args.push(i.parcel)
    }
    if (!!nonempty(i?.needs_person)) {
      scope += " AND m.state='needs_person'"
    }
    messagesValue = await db.all(
      `SELECT m.id,p.code AS parcel,m.state,m.at,m.text FROM message m JOIN parcel p ON p.id=m.parcel_id WHERE ${scope} ORDER BY m.at DESC LIMIT 250`,
      args,
    )
    rules =
      c.who.merchant != null
        ? []
        : await db.all('SELECT step,is_on AS "on",text,channels,quiet_from,quiet_to FROM message_rule')
    for (let rule of values(rules)) {
      rule.channels = decode(rule.channels)
    }
    return { rules, messages: messagesValue }
  }
  if (c.name === 'parcels.set_message') {
    data = fields(i, ['text', 'quiet_from', 'quiet_to'])
    if (i?.channels != null) {
      data.channels = encode(i.channels)
    }
    if (i?.on != null) {
      data.is_on = Math.trunc(Number(i.on) || 0)
    }
    return await c.update('message_rule', i.step, data, 'step')
  }
  if (!i.text?.trim()) bad('Write the message before sending.')
  if (c.name === 'parcels.answer_customer' && i.problem) {
    const p = await parcel(c,i.parcel)
    const issue = await db.one("SELECT id FROM problem WHERE id=? AND parcel_id=? AND why='asked' AND answered_at IS NULL AND NOT EXISTS(SELECT 1 FROM return_ask WHERE problem_id=problem.id) FOR UPDATE",[i.problem,p.id])
    if (!issue) bad('This question is already answered or needs a return decision.')
    await c.update('problem',issue.id,{answer:'replied',answered_at:now(),answered_by:c.who.id,answered_by_kind:c.who.merchant?'merchant':'staff'})
  }
  const ids = many(i?.parcels ?? [i.parcel])
  for (let codeValue of values(ids)) {
    await queueCustomer(c, await parcel(c, codeValue), i.text)
  }
  return { queued: count(ids) }
}
