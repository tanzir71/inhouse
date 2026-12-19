import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from './fixture.mjs'
import { install } from '../../out/enterprise/install.js'
import { act } from '../../out/enterprise/actions.js'
import { intact } from '../../out/enterprise/audit.js'
import { now, uid } from '../../out/enterprise/core.js'

const run = promisify(execFile)
const schema = (store) =>
  store.transaction(async (db) => ({
    migrations: await db.all('SELECT name, checksum FROM inhouse_migration ORDER BY name'),
    columns: await db.all(`SELECT table_name,column_name,data_type,is_nullable,column_default
    FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position`),
    indexes: await db.all(
      "SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY indexname",
    ),
    constraints:
      await db.all(`SELECT conrelid::regclass::text AS relation,conname,pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY relation,conname`),
  }))

export async function upgrade({ database, version, dir, reference }) {
  const name = version === 1 ? 'first' : 'fifth'
  const cwd = join(dir, 'upgrade-' + name)
  const folder = join(cwd, 'enterprise', 'migrations')
  await mkdir(folder, { recursive: true })
  await cp('contracts', join(cwd, 'contracts'), { recursive: true })
  const module = new URL('../../out/enterprise/database.js', import.meta.url).href
  const code = `import {connect} from ${JSON.stringify(module)}
    const db=connect()
    try { console.log(JSON.stringify(await db.migrate())) } finally { await db.close() }`
  let owner
  const parcel = uid(),
    job = uid()
  const { store, replica } = await database(name, async ({ admin, migration, migrations }) => {
    // Run the production migrator in a separate process with its own migration
    // directory. The main checkout and the other fixtures always see all files.
    const migrate = () =>
      run(process.execPath, ['--input-type=module', '-e', code], {
        cwd,
        windowsHide: true,
        env: { ...process.env, DATABASE_URL: migration },
      })
    const stage = (file) => copyFile(join('enterprise', 'migrations', file), join(folder, file))
    await Promise.all(migrations.slice(0, version).map(stage))
    assert.deepEqual(JSON.parse((await migrate()).stdout), migrations.slice(0, version))
    const prior = await schema(admin)
    await admin.transaction(async (db) => {
      owner = (await install(db, { ...config })).owner
      const merchant = uid()
      await db.add('merchant', { id: merchant, name: 'Sample shop', plan: 'standard' })
      await db.add('parcel', {
        id: parcel,
        code: 'TC-88123',
        merchant_id: merchant,
        recipient: 'Sample buyer',
        phone: '0712555000',
        address: 'Example Street',
        zone: 'next_day_city',
        said_g: 500,
        cash: 12345,
        made_at: now(),
      })
      await db.add('shop_request', {
        id: uid(),
        merchant_id: merchant,
        parcel_id: parcel,
        kind: 'question',
        ...(version >= 2 ? { source_id: parcel } : {}),
        asked_at: now(),
        state: 'open',
      })
      await db.add('delivery_queue', {
        id: job,
        kind: 'code',
        body: db.seal('expired'),
        recipient: db.seal('{}'),
        created_at: now(-3600),
        next_at: now(-1800),
        tries: 5,
      })
    })
    await Promise.all(migrations.slice(version).map(stage))
    await writeFile(
      join(folder, '007_interrupt.sql'),
      "DO $$ BEGIN RAISE EXCEPTION 'simulated migration interruption'; END $$;",
    )
    await assert.rejects(migrate(), (e) => e.stderr?.includes('simulated migration interruption'))
    assert.deepEqual(await schema(admin), prior)
    assert.equal(
      await admin.transaction((db) => db.value('SELECT cash FROM parcel WHERE id=?', [parcel])),
      12345,
    )
    return version
  })
  assert.deepEqual(await schema(store), await schema(reference))
  const restarted = replica()
  await restarted.transaction(async (db) => {
    assert.equal((await install(db, { ...config })).changed, false)
    assert.equal(await db.setting('owner'), owner)
    assert.equal(await db.value('SELECT source_id FROM shop_request WHERE parcel_id=?', [parcel]), parcel)
    assert.equal(await db.value('SELECT failed_at=next_at FROM delivery_queue WHERE id=?', [job]), true)
    const read = await act(db, 'parcels.list_orders', {}, { internal_person: owner })
    assert.equal(read.ok, true, read.say)
    assert.match(JSON.stringify(read.result), /TC-88123/)
    assert.ok(await intact(db))
  })
}
