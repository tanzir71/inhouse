import assert from 'node:assert/strict'
import { capture } from '../capture.mjs'

export async function publish(person, e, prior) {
  const steps = prior
    ? [{ id: 'changed', type: 'text', label: 'New question', must: true }]
    : [
        { id: 'display', type: 'photo', label: 'Display', must: true },
        { id: 'strips', type: 'number', label: 'Strip count', must: true },
      ]
  const draft = await person.run('visits.draft_steps', {
    name: 'Stock review',
    steps,
    ...(prior ? { kind: prior } : {}),
  })
  await person.run('visits.publish', { kind: draft.kind, version: draft.number, from: e.today })
  return draft.kind
}
const visitShop = (person, name, area, extra = {}) =>
  person.run('visits.add_shop', { name, address: 'Example Street', area, kind: 'retail', ...extra })

async function conflict(e, worker, shop) {
  // A second phone submits a different count after the first phone synced.
  const { routes } = await worker.run('visits.list_routes')
  const saved = routes[0].stops.find((s) => s.id === shop)
  assert.equal(saved.state, 'done')
  const reply = await worker.request('visits.save_visit', {
    shop,
    kind: saved.kind,
    version: saved.step_version,
    started: saved.started,
    ended: e.now(),
    answers: { strips: 22 },
  })
  assert.equal(reply.code, 'conflict')
}

export const field = {
  '13 A missed area': async (e) => {
    const manager = e.actor(e.demo ? 'carmela' : e.owner.id)
    const area = 'Minglanilla'
    const people = e.demo
      ? ['liza', 'paolo']
      : [await e.staff('field_person', 'Liza'), await e.staff('field_person', 'Paolo')]
    if (!e.demo) {
      await publish(manager, e)
      for (let i = 0; i < 4; i++) {
        const { id } = await visitShop(manager, 'Missed ' + i, area)
        await e.tx((db) =>
          db.add('visit', { id: e.uid(), shop_id: id, person_id: people[0], planned_on: e.day(-1), state: 'missed' }),
        )
      }
    }
    const missed = await manager.run('visits.list_missed', { area, times_in_a_row: e.demo ? 2 : 1 })
    const shops = missed.map((v) => v.shop)
    const plan = await manager.run('visits.plan_route', {
      shops,
      people,
      day: e.next,
      dry_run: false,
      ...(e.demo ? {} : { finish_by: '08:24' }),
    })
    assert.equal(plan.routes.length, 2)
    assert.deepEqual(new Set(plan.routes.map((r) => r.person_id)), new Set(people))
    const assigned = []
    for (const route of plan.routes) {
      const { link } = await manager.run('visits.send_route', { route: route.id })
      const response = await e.actor(e.demo ? route.person_id : null, link).run('visits.list_routes')
      assigned.push(...response.routes[0].stops.map((s) => s.id))
    }
    assert.deepEqual(assigned.sort(), shops.sort())
  },
  '14 A visit': async (e) => {
    const manager = e.actor(e.demo ? 'carmela' : e.owner.id)
    if (e.demo) {
      const phone = await e.actor('liza').view('v/example-visit', /^Start /)
      const button = (name) => phone.getByRole('button', { name, exact: true })
      const before = await manager.run('visits.find_photos')
      await phone.waitForFunction(() => !!navigator.serviceWorker.controller)
      await phone.context().setOffline(true)
      try {
        await phone.getByRole('button', { name: /^Start / }).click()
        await button('Next').click()
        await phone.locator('#count-strips').fill('15')
        await publish(manager, e, 'regular')
        await button('Looks right, save visit').click()
        await phone.getByRole('heading', { name: '2 waiting' }).waitFor()
      } finally {
        await phone.context().setOffline(false)
      }
      await phone.getByRole('heading', { name: '0 waiting' }).waitFor()
      const photos = await manager.run('visits.find_photos')
      assert.equal(photos.length, before.length + 1)
      const saved = photos.find((p) => !before.some((q) => p.id === q.id))
      assert.equal(saved.counted, 15)
      await conflict(e, e.actor('liza', 'example-visit'), saved.shop)
      const checked = await manager.run('visits.review_photo', { photo: saved.id, result: 'accept' })
      assert.equal(checked.counted, 15)
    } else {
      const person = await e.staff('field_person', 'Field worker')
      const { id: shop } = await visitShop(manager, 'Example shop', 'West', {
        place: { lat: -1.288, lng: 36.78, accuracy_m: 8 },
      })
      const current = (await manager.run('visits.list_steps')).find((r) => r.state === 'live')
      const kind = current?.kind ?? (await publish(manager, e))
      const { id: route } = await manager.run('visits.change_route', {
        route: 'new',
        name: 'West route',
        area: 'West',
        person,
        shops: [shop],
      })
      const { link } = await manager.run('visits.send_route', { route })
      await capture(
        e.browser,
        e.base,
        link,
        async () => {
          const photos = await manager.run('visits.find_photos', { shop })
          assert.equal(photos.length, 1)
          const [photo] = photos
          await conflict(e, e.actor(null, link), shop)
          await manager.run('visits.review_photo', { photo: photo.id, marks: photo.marks, result: 'fix_count' })
          const [updated] = await manager.run('visits.find_photos', { shop })
          const visits = (await e.actor(null, link).run('visits.list_routes')).routes[0].stops
          return [photo.counted, photo.marks.length, updated.counted, visits.filter((s) => s.state === 'done').length]
        },
        () => publish(manager, e, kind),
      )
    }
  },
  '19 First day': async (e) => {
    const paths = {
      parcels: 'parcels/orders',
      pay: 'pay/runs',
      visits: 'visits/coverage',
      plan: 'plan/reorder',
      checks: 'checks/flagged/first',
      access: 'access/people',
    }
    const ctx = await e.context(null)
    const { url, session } = e.demo ? { url: e.base } : await e.fresh()
    if (session) await ctx.addCookies([{ url, name: 'inhouse', value: session, httpOnly: true, sameSite: 'Lax' }])
    const page = await ctx.newPage()
    page.setDefaultTimeout(17000)
    for (const [tool, path] of Object.entries(paths)) {
      const start = url + '#/' + (e.demo ? 'see/' + tool + '/first-day' : path)
      await page.goto(start)
      const fill = page.getByRole('button', { name: /made-up data/ }).first()
      await fill.click()
      await page.getByRole('button', { name: e.demo ? 'Back to first day' : 'Clear examples and return' }).click()
      if (!e.demo) {
        await page.waitForURL((u) => u.pathname === '/')
        await page.goto(start)
      }
      await fill.waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /TC-60481|Mwezi Cosmetics|Example Street/)
    }
  },
}
