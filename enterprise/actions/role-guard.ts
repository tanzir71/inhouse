import { can } from '../access.js'
import { act } from '../actions.js'
import { type Row, catalog, now } from '../core.js'
import { type Database } from '../database.js'
import { payDate } from '../dates.js'
import { column, entries, nonempty, unique, values } from '../records.js'
import { queueNotice } from '../sessions.js'

export function roleChecks(id: string, scope: string, rights: any, limits: any): any {
  let add
  let action
  let outside
  const out: any[] = []
  add = (ok: boolean, name: string) => {
    out.push({ ok, name })
  }
  add(id !== 'owner', 'The owner role stays intact')
  add(scope !== 'own_records', 'Merchant access stays on the shop page')
  const available = unique(
    column(
      values(catalog()).filter((a: any) => !values(['link', 'anyone']).includes(a.places)),
      'needs',
    ),
  )
  add(
    nonempty(rights) && !nonempty(values(rights).filter((item) => !values(available).includes(item))),
    'Every permission belongs to a staff action',
  )
  add(
    !nonempty(values(limits).filter((v: any) => !Number.isSafeInteger(v) || v < 0 || v > 9007199254740991)),
    'Limits are whole, non-negative amounts',
  )
  add(
    !nonempty(
      values(rights).filter((item) => values(['access.roles.approve', 'access.system.approve']).includes(item)),
    ),
    'Only owners can publish roles and restore backups',
  )
  add(scope === 'all' || !values(rights).includes('access.roles.change'), 'Local roles cannot change global roles')
  const grant: Row = { role: id, scope, place: 'here', can: rights, limits }
  const profile: Row = { id: 'subject', grants: [grant] }
  for (let [name, key] of entries({
    'pay.approve_run': 'made_by',
    'pay.release_line': 'held_by',
    'access.answer': 'asked_by',
    'checks.decide': 'about_id',
    'pay.change_account': 'typed_by',
  })) {
    action = catalog()[name]
    add(
      !can(profile, action, { [key]: 'subject' }).ok,
      'No self-approval for ' + String(action.title).toLowerCase(),
    )
  }
  if (scope === 'own') {
    outside = false
    for (let a of values(catalog())) {
      if (a.places !== 'anyone' && can(profile, a, null, 'elsewhere').ok) {
        outside = true
      }
    }
    add(!outside, 'Other places remain outside this role')
  }
  return out
}

export async function quarterlyReview(db: Database): Promise<void> {
  let next
  let p
  let result
  await db.atomic(async () => {
    next = await db.setting('next_review')
    if (!next) {
      await db.set('next_review', await payDate(db, 90))
      return
    }
    if (next > (await payDate(db))) {
      return
    }
    p = await db.one(
      "SELECT p.id,p.phone FROM grant_ g JOIN person p ON p.id=g.person_id WHERE p.state='active' AND g.role_id='owner' AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) LIMIT 1",
      [now()],
    )
    if (!p) {
      return
    }
    result = await act(
      db,
      'access.start_review',
      { who: 'everyone', due: await payDate(db, 14) },
      { internal_person: p.id },
      { via: 'system' },
    )
    if (result.ok && p.phone) {
      await queueNotice(
        db,
        p.phone,
        'A new quarterly review is ready. Open Access to review current grants.',
        'review',
      )
    }
  })
}
