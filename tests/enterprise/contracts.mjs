import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Rules } from '../../out/enterprise/rules.js'
import { can as permitted } from '../../out/enterprise/access.js'
import { rules } from '../../app/rules/index.js'
import { can } from '../../app/core/can.js'
const load = (name) => JSON.parse(fs.readFileSync('contracts/' + name + '.json', 'utf8'))
const roles = load('roles'),
  actions = load('actions').actions,
  examples = load('examples').cases
const js = rules(load('rules'), roles)
for (const [name, cases] of Object.entries(examples)) {
  test(name + ' · ' + cases.length + ' cases in both engines', () => {
    for (const [i, { given, expect }] of cases.entries()) {
      for (const [engine, output] of [
        [
          'JS',
          js[name](
            name === 'statement_line'
              ? { ...given, ...load('rules').statement_example_details[given.order] }
              : given,
          ),
        ],
        [
          'TypeScript',
          Rules[name](
            name === 'statement_line'
              ? { ...given, ...load('rules').statement_example_details[given.order] }
              : given,
          ),
        ],
      ]) {
        assert.deepEqual(output, expect, engine + ' ' + name + ' #' + (i + 1))
      }
    }
  })
}
test('Every role and action pair in both stores', () => {
  assert.equal(new Set(actions.map((a) => a.name)).size, actions.length)
  for (const role of roles.roles) {
    const person = { id: 'a', company: 'example', grants: [{ role: role.id, places: ['here'] }] }
    for (const action of actions) {
      const allowed = role.can.includes(action.needs) || roles.links.anyone.includes(action.name)
      const label = role.id + ' ' + action.name
      assert.equal(can(roles, person, action, { place: 'here' }).ok, allowed, label)
      const grants = [{ role: role.id, scope: role.where, place: 'here', can: role.can, limits: role.limits }]
      assert.equal(permitted({ ...person, grants }, action, null, 'here').ok, allowed, 'TypeScript ' + label)
      if (action.places === 'anyone') continue
      assert.equal(can(roles, { ...person, active: false }, action).ok, false, label)
      const foreign = { company: 'other', company_id: 'other' }
      assert.equal(can(roles, person, action, { record: foreign }).ok, false, label)
      assert.equal(permitted({ ...person, grants }, action, foreign).ok, false, label)
      if (role.where !== 'all') {
        const record = { rider_id: 'b', person_id: 'b', hub: 'elsewhere', hub_id: 'elsewhere' }
        assert.equal(can(roles, person, action, { record }).ok, false, label)
        assert.equal(permitted({ ...person, grants }, action, record).ok, false, 'TypeScript ' + label)
      }
    }
  }
})
