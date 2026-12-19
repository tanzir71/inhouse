import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const secret = () => randomBytes(32).toString('base64url')
const docker = (args, input, env = process.env) =>
  execFileSync('docker', args, {
    env,
    input,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 120000,
  }).trim()
export async function fixture(t, { disk = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'inhouse-postgres-'))
  const name = 'inhouse-test-' + randomBytes(8).toString('hex')
  const env = {
    ...process.env,
    POSTGRES_PASSWORD: secret(),
    INHOUSE_APP_PASSWORD: secret(),
    INHOUSE_MIGRATION_PASSWORD: secret(),
  }
  const id = docker(
    [
      'run',
      '--rm',
      '-d',
      '--name',
      name,
      ...(disk ? [] : ['--tmpfs', '/var/lib/postgresql/data:rw']),
      '-p',
      '127.0.0.1::5432',
      '-e',
      'POSTGRES_PASSWORD',
      '-e',
      'INHOUSE_APP_PASSWORD',
      '-e',
      'INHOUSE_MIGRATION_PASSWORD',
      process.env.INHOUSE_TEST_IMAGE ?? 'postgres:17.6-alpine',
    ],
    undefined,
    env,
  )
  assert.match(id, /^[a-f0-9]{64}$/)
  const stores = []
  t.after(async () => {
    try {
      await Promise.all(stores.map((s) => s.close()))
    } finally {
      docker(['rm', '-f', id])
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
  const port = Number(docker(['port', id, '5432/tcp']).split(':').at(-1))
  for (let i = 0; ; i++) {
    try {
      docker(['exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'])
      break
    } catch (e) {
      if (i === 60) throw e
      await delay(350)
    }
  }
  const psql = (db, sql) =>
    docker(['exec', '-i', id, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], sql)
  psql('postgres', readFileSync('deploy/roles.sql', 'utf8'))
  const key = secret()
  Object.assign(process.env, {
    NODE_ENV: 'test',
    INHOUSE_MASTER_KEY: key,
    INHOUSE_DATA: dir,
    INHOUSE_SENDER: 'show',
    INHOUSE_POOL_SIZE: '12',
  })
  for (const k of [
    'INHOUSE_ORIGIN',
    'INHOUSE_RESTORE_DATABASE_URL',
    'INHOUSE_CHECK_MODEL',
    'INHOUSE_PASSKEYS',
    'INHOUSE_SENDER_TOKEN',
    'INHOUSE_SENDER_URL',
    'SMTP_URL',
    'INHOUSE_ASSISTANT_KEY',
  ])
    delete process.env[k]
  const { connect } = await import('../../out/enterprise/database.js')
  const url = (role, pw, db) => `postgresql://inhouse_${role}:${pw}@127.0.0.1:${port}/${db}`
  const open = (connection) => {
    const s = connect(connection, key)
    stores.push(s)
    return s
  }
  async function database(db, prepare) {
    assert.match(db, /^[a-z]+$/)
    psql('postgres', 'CREATE DATABASE ' + db + ' OWNER inhouse_migrate;')
    const migration = url('migrate', env.INHOUSE_MIGRATION_PASSWORD, db)
    const runtime = url('runtime', env.INHOUSE_APP_PASSWORD, db)
    const admin = open(migration)
    const migrations = [
      '001_operations.sql',
      '002_return_receipts.sql',
      '003_purchase_receipts.sql',
      '004_backup_notes.sql',
      '005_shop_delivery_states.sql',
      '006_worker_limits.sql',
    ]
    const applied = prepare ? await prepare({ admin, migration, migrations }) : 0
    assert.deepEqual(await admin.migrate(), migrations.slice(applied))
    assert.deepEqual(await admin.migrate(), [])
    await admin.pool.query(readFileSync('deploy/grants.sql', 'utf8'))
    const store = open(runtime)
    return { store, admin, runtime, migration, replica: () => open(runtime) }
  }
  const main = await database('inhouse')
  process.env.DATABASE_URL = main.runtime
  return { ...main, database, dir }
}
export const config = {
  company: 'Example Only',
  owner: 'Test Owner',
  phone: '+254712555000',
  country: 'Kenya',
  currency: 'KES',
  zone: 'Africa/Nairobi',
  place: 'Kilimani',
  tools: ['parcels', 'access', 'pay', 'visits', 'checks', 'plan'],
}
