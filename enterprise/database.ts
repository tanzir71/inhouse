import { readdirSync, readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import pg from 'pg'
import { decode, digest, encode, Keys, missing, type Row } from './core.js'

function integer(text: string) {
  const n = Number(text)
  if (!Number.isSafeInteger(n)) throw RangeError('Amount outside the safe integer range.')
  return n
}
pg.types.setTypeParser(20, integer)
pg.types.setTypeParser(1700, (v) => (v.includes('.') ? Number(v) : integer(v)))
export function identifier(name: string) {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw Error('Invalid schema name')
  return '"' + name + '"'
}
export function connect(url = process.env.DATABASE_URL, secret = process.env.INHOUSE_MASTER_KEY) {
  if (!url || !/^postgres(ql)?:\/\//.test(url)) throw Error('Set DATABASE_URL to a PostgreSQL connection URL.')
  const keys = new Keys(secret ?? '')
  const max = Number(process.env.INHOUSE_POOL_SIZE ?? 12)
  if (!Number.isInteger(max) || max < 2 || max > 100) throw Error('Choose a pool size from 2 to 100.')
  const pool = new pg.Pool({
    connectionString: url,
    max,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 30000,
    application_name: 'inhouse',
    options: '-c timezone=UTC -c lock_timeout=5000',
  })
  pool.on('error', () => console.error('An idle database connection closed.'))
  return new Store(pool, keys)
}
export class Store {
  constructor(
    readonly pool: pg.Pool,
    readonly keys: Keys,
  ) {}
  async transaction<T>(
    fn: (db: Database) => Promise<T>,
    options: { discard?: boolean; readOnly?: boolean; retries?: number } = {},
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (this.pool.waitingCount >= this.pool.options.max * 4)
        throw Object.assign(new Error('Database queue is full.'), { code: 'POOL_BUSY' })
      const client = await this.pool.connect().catch(error => {
        // pg-pool reports an expired queue wait without a PostgreSQL error code.
        if (error.message === 'timeout exceeded when trying to connect') error.code = 'POOL_BUSY'
        throw error
      })
      let broken = false
      try {
        await client.query(options.readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN')
        const result = await fn(new Database(client, this.keys, this))
        await client.query(options.discard ? 'ROLLBACK' : 'COMMIT')
        return result
      } catch (e: any) {
        try {
          await client.query('ROLLBACK')
        } catch {
          broken = true
        }
        if (attempt >= (options.retries ?? 2) || !['40001', '40P01'].includes(e.code)) throw e
        console.warn(JSON.stringify({ event: 'transaction_retry', code: e.code, attempt: attempt + 1 }))
      } finally {
        client.release(broken)
      }
      await wait((attempt + 1) * 15 + Math.random() * 35)
    }
  }
  close() {
    return this.pool.end()
  }
  async migrate() {
    return this.transaction(async (db) => {
      await db.lock('schema')
      await db.sql(
        'CREATE TABLE IF NOT EXISTS inhouse_migration (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
      )
      const migrations = readdirSync('enterprise/migrations')
        .filter((n) => /^\d+_[a-z_]+\.sql$/.test(n))
        .sort()
      if (!migrations.length) throw Error('No migrations packaged.')
      const applied = []
      for (const name of migrations) {
        const source = readFileSync('enterprise/migrations/' + name, 'utf8').replaceAll('\r\n', '\n')
        const hash = digest(source)
        const prior = await db.value('SELECT checksum FROM inhouse_migration WHERE name=?', [name])
        if (prior === hash) continue
        if (prior !== false) throw Error('Migration content changed: ' + name)
        await db.client.query(source)
        await db.sql('INSERT INTO inhouse_migration(name,checksum) VALUES (?,?)', [name, hash])
        applied.push(name)
      }
      return applied
    })
  }
}
// Every Database instance uses exactly one connection for the lifetime of a transaction.
export class Database {
  private depth = 0
  constructor(
    readonly client: pg.PoolClient,
    readonly keys: Keys,
    readonly store: Store,
  ) {}
  seal(text: string) {
    return this.keys.seal(text)
  }
  open(text: string) {
    return this.keys.open(text)
  }
  hash(scope: string, text: string) {
    return this.keys.hash(scope, text)
  }
  async tryLock(key: string) {
    return (await this.value('SELECT pg_try_advisory_xact_lock(hashtextextended(?, 0))', [key])) === true
  }
  async lock(key: string) {
    await this.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
  }
  // Normal writers may run together. Changes to grants and credentials must
  // finish before a new writer resolves its identity, including after a retry.
  async accessLock(exclusive = false) {
    await this.client.query(exclusive
      ? 'SELECT pg_advisory_xact_lock(73112, 1)'
      : 'SELECT pg_advisory_xact_lock_shared(73112, 1)')
  }
  async atomic<T>(fn: () => Promise<T>, discard = false): Promise<T> {
    const label = 'step_' + ++this.depth
    await this.client.query('SAVEPOINT ' + label)
    try {
      const result = await fn()
      if (discard) await this.client.query('ROLLBACK TO ' + label)
      return result
    } catch (e) {
      await this.client.query('ROLLBACK TO ' + label)
      throw e
    } finally {
      await this.client.query('RELEASE ' + label)
      this.depth--
    }
  }
  // Fragments compose with question marks so the order of scoped filter values
  // is always the order of the bound parameters. Never interpolate an input value.
  async sql(statement: string, params: unknown[] = []) {
    let n = 0
    const text = statement.replace(/'(?:''|[^'])*'|"(?:[^"]|"")*"|\?/g, (s) => (s === '?' ? '$' + ++n : s))
    if (n !== params.length) throw Error('Mismatched SQL parameters')
    const result = await this.client.query(
      text,
      params.map((v) => (typeof v === 'boolean' ? Number(v) : v)),
    )
    return result
  }
  async all(statement: string, params: unknown[] = []): Promise<Row[]> {
    return (await this.sql(statement, params)).rows
  }
  async one(statement: string, params: unknown[] = []): Promise<Row | null> {
    return (await this.all(statement, params))[0] ?? null
  }
  async value(statement: string, params: unknown[] = []): Promise<any> {
    const row = await this.one(statement, params)
    return row ? Object.values(row)[0] : false
  }
  lockedRow(table: string, id: unknown, pk = 'id') {
    return this.one('SELECT * FROM ' + identifier(table) + ' WHERE ' + identifier(pk) + '=? FOR UPDATE', [id])
  }
  row(table: string, id: unknown, pk = 'id') {
    return this.one('SELECT * FROM ' + identifier(table) + ' WHERE ' + identifier(pk) + '=?', [id])
  }
  async add(table: string, values: Row): Promise<Row> {
    const names = Object.keys(values)
    const text =
      'INSERT INTO ' +
      identifier(table) +
      ' (' +
      names.map(identifier).join(',') +
      ') VALUES (' +
      names.map(() => '?').join(',') +
      ') RETURNING *'
    return (await this.one(text, Object.values(values)))!
  }
  async update(table: string, id: unknown, values: Row, pk = 'id') {
    const names = Object.keys(values)
    if (!names.length) return 0
    const statement =
      'UPDATE ' +
      identifier(table) +
      ' SET ' +
      names.map((k) => identifier(k) + '=?').join(',') +
      ' WHERE ' +
      identifier(pk) +
      '=?'
    return (await this.sql(statement, [...Object.values(values), id])).rowCount ?? 0
  }
  async serial(name: string, start = 1): Promise<number> {
    return this.value(
      'INSERT INTO serial(name,number) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET number=serial.number+1 RETURNING number',
      [name, start],
    )
  }
  async setting(name: string, fallback: any = null): Promise<any> {
    const v = await this.value('SELECT value FROM setting WHERE name=?', [name])
    return v === false ? fallback : decode(v)
  }
  async set(name: string, value: unknown) {
    await this.sql(
      'INSERT INTO setting(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value,version=setting.version+1',
      [name, encode(value)],
    )
  }
}
export async function company(db: Database): Promise<Row> {
  const r = (await db.one('SELECT id,name,currency,country,time_zone AS zone,settings FROM company')) ?? missing()
  const settings = decode(r.settings, {})
  delete r.settings
  return {
    ...r,
    city: settings.city ?? '',
    courier: await db.setting('courier_page', null),
    tools: settings.tools ?? ['access'],
    default_place: await db.setting('default_place'),
  }
}
