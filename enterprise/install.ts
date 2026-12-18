import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { phone } from './access.js'
import { journal } from './audit.js'
import { bad, contract, encode, now, type Row, storage, token, uid } from './core.js'
import { type Database } from './database.js'
import { payDate } from './dates.js'
import { passwordHash } from './sessions.js'

export async function setupChoices(): Promise<Record<string, Row>> {
  const list: Record<string, Row> = Object.create(null)
  for (const file of (await readdir('contracts/setups')).filter((n) => n.endsWith('.json')).sort()) {
    const item = contract('setups/' + file.slice(0, -5))
    list[item.id] = item
  }
  return list
}
export async function prepareStorage(dir = storage) {
  for (const folder of ['', 'files', 'backups', 'outgoing'])
    await mkdir(join(dir, folder), { mode: 0o700, recursive: true })
}
export async function install(db: Database, config: Row) {
  await db.lock('install')
  if (await db.value('SELECT count(*) FROM company')) return { installed: true, changed: false }
  for (const key of ['company', 'owner', 'phone', 'currency', 'country', 'zone', 'place']) {
    const s = config[key]
    if (typeof s !== 'string' || !s.trim() || s.length > 160) bad('Enter ' + key + '.', key)
    config[key] = s.trim()
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: config.zone })
  } catch {
    bad('Choose a time zone.', 'zone')
  }
  if (!/^[A-Z]{3}$/.test(config.currency)) bad('Use a three-letter currency code.')
  if (!/^\+[1-9][0-9]{7,14}$/.test(phone(config.phone))) bad('Use the full phone number including country code.')
  if (config.url) {
    if (!URL.canParse(config.url)) bad('Use the public HTTPS address of the installation.')
    const url = new URL(config.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      bad('Use the public HTTPS address of the installation.')
  }
  const preset = config.setup ? ((await setupChoices())[config.setup] ?? bad('Choose a listed setup.')) : null
  const tools = preset?.tools ?? config.tools ?? ['parcels', 'access']
  if (
    !Array.isArray(tools) ||
    !tools.length ||
    tools.some((k) => !['access', 'parcels', 'pay', 'visits', 'plan', 'checks'].includes(k))
  )
    bad('Choose the tools to install.')
  await prepareStorage()
  const starter_password = token(18),
    owner = uid(),
    place = uid(),
    company = uid()
  await db.add('company', {
    id: company,
    name: config.company,
    country: config.country,
    currency: config.currency,
    time_zone: config.zone,
    settings: encode({
      tools: [...new Set([...tools, 'access'])],
      phone: phone(config.phone),
      city: config.place,
    }),
  })
  await db.add('place', {
    id: place,
    company_id: company,
    kind: tools.includes('parcels') ? 'hub' : tools.includes('plan') ? 'depot' : 'office',
    name: config.place,
  })
  for (const role of contract('roles').roles) {
    const limits = { ...role.limits }
    if (role.id === 'rider' && preset?.defaults?.cash_limit != null)
      limits.cash_in_hand = preset.defaults.cash_limit
    const row = { can: encode(role.can), limits: encode(limits) }
    await db.add('role', { ...row, name: role.name, id: role.id, scope: role.where })
    await db.add('role_version', { ...row, role_id: role.id, version: 1, saved_at: now() })
  }
  const today = await payDate(db)
  await db.add('person', {
    id: owner,
    company_id: company,
    name: config.owner,
    phone: phone(config.phone),
    state: 'active',
    joined_on: today,
    starter_hash: await passwordHash(starter_password),
  })
  await db.add('grant_', { id: uid(), person_id: owner, role_id: 'owner', place_id: place, given_at: now() })
  await db.add('rate_version', {
    version: 1,
    card: encode(contract('rules')),
    plans: '{}',
    extras: '{}',
    rider: '{}',
    state: 'live',
    from_on: today,
  })
  await db.set('default_place', place)
  await db.set('next_review', await payDate(db, 90))
  if (preset) {
    await db.set('setup', preset)
    await db.set('first_rules', preset.defaults)
    if (preset.steps?.length) {
      const kind = uid()
      await db.add('visit_kind', {
        id: kind,
        name: preset.labels['Visit steps'] ?? 'Visit',
        what_for: preset.terms,
        live_version: 1,
      })
      await db.add('visit_steps', {
        kind_id: kind,
        version: 1,
        steps: encode(preset.steps),
        state: 'live',
        made_by: owner,
        from_on: today,
      })
    }
    if (preset.defaults.keep_days != null)
      await db.add('buy_rule', {
        id: uid(),
        n: 1,
        name: preset.rule,
        match: encode({ kind: preset.defaults.kind }),
        keep_days: preset.defaults.keep_days,
        round: 'case',
        changed_by: owner,
      })
  }
  await db.set('owner', owner)
  if (config.url) await db.set('public_url', config.url.replace(/\/+$/, ''))
  await db.set('areas', contract('areas'))
  for (const step of ['made', 'picked_up', 'at_hub', 'on_the_way', 'failed', 'delivered', 'returning']) {
    await db.add('message_rule', {
      step,
      is_on: 0,
      text: 'Your parcel status changed.',
      channels: '["SMS"]',
      quiet_from: '21:00',
      quiet_to: '07:00',
    })
  }
  await journal(
    db,
    { name: config.owner, id: owner },
    'system.install',
    { ok: true },
    { via: 'system' },
    [],
    'Installed the workspace',
  )
  return { installed: true, changed: true, owner, starter_password }
}
