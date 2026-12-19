import { createHash } from 'node:crypto'
import { mkdir, open, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { Context } from './actions.js'
import { intact } from './audit.js'
import { bad, decode, digest, encode, equal, missing, now, storage, token, uid } from './core.js'
import { type Database, type Store, connect, identifier } from './database.js'
import { fileName, storedBytes } from './files.js'
import { prepareStorage } from './install.js'
import { passwordHash } from './sessions.js'

async function tables(db: Database) {
  return (
    await db.all(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'inhouse_migration' ORDER BY tablename",
    )
  ).map((r) => String(r.tablename))
}
async function schema(db: Database) {
  return db.all('SELECT name,checksum FROM inhouse_migration ORDER BY name')
}
async function counts(db: Database) {
  const result: Record<string, number> = {}
  for (const t of await tables(db)) result[t] = await db.value('SELECT count(*) FROM ' + identifier(t))
  return result
}
export async function snapshot(db: Database, folder: string, id: string) {
  const files: Record<string, string> = {},
    totals: Record<string, number> = {}
  if (!(await intact(db))) bad('Check the activity log before making a backup.')
  await mkdir(join(folder, 'files'), { mode: 0o700, recursive: true })
  const hash = createHash('sha256')
  const handle = await open(join(folder, 'rows.enc'), 'wx', 0o600)
  let bytes = 0
  try {
    for (const table of await tables(db)) {
      totals[table] = 0
      await db.sql('DECLARE batches NO SCROLL CURSOR FOR SELECT * FROM ' + identifier(table))
      for (;;) {
        const rows = await db.all('FETCH 128 FROM batches')
        if (!rows.length) break
        const line = db.seal(encode({ table, rows })) + '\n'
        await handle.writeFile(line)
        hash.update(line)
        bytes += line.length
        totals[table] += rows.length
        if (table === 'file')
          for (const row of rows) {
            if (!row.path) continue
            if (!fileName.test(row.path)) bad('Invalid stored file.')
            const data = await storedBytes(row)
            if (!equal(digest(data), row.sha256)) bad('Check the stored file hashes.')
            const sealed = db.seal(data.toString('base64'))
            await writeFile(join(folder, 'files', row.path), sealed, { flag: 'wx', mode: 0o600 })
            files[row.path] = row.sha256
            bytes += sealed.length
          }
      }
      await db.sql('CLOSE batches')
    }
    await handle.sync()
  } finally {
    await handle.close()
  }
  const body = encode({
    id,
    at: now(),
    schema: await schema(db),
    database: hash.digest('hex'),
    counts: totals,
    files,
  })
  await writeFile(join(folder, 'manifest.json'), encode({ body, mac: db.hash('backup', body) }), {
    flag: 'wx',
    mode: 0o600,
  })
  return { backup: id, counts: totals, bytes }
}
export async function backup(db: Database, _insideAction = false, note = '') {
  const id = uid(),
    folder = join(storage, 'backups', id)
  // A separate MVCC snapshot keeps the action transaction writable.
  const result = await db.store.transaction((reader) => snapshot(reader, folder, id), {
    readOnly: true,
    retries: 0,
  })
  const copy = await readSnapshot(db,folder)
  if (copy.restored !== id || encode(copy.counts) !== encode(result.counts)) bad('The backup did not match the saved counts.')
  await db.add('backup', {
    note,
    id,
    at: now(),
    path: id,
    bytes: result.bytes,
    opened: 1,
    counted: encode(result.counts),
  })
  return result
}
export async function readSnapshot(db: Database, from: string, target?: string) {
  const { body, mac } = decode(await readFile(join(from, 'manifest.json'), 'utf8'))
  if (!equal(db.hash('backup', body), mac)) bad('The backup does not match these keys.')
  const manifest = decode(body)
  if (encode(manifest.schema) !== encode(await schema(db))) bad('Use the same schema as the backup.')
  const totals: Record<string, number> = Object.fromEntries((await tables(db)).map((t) => [t, 0]))
  const file = await open(join(from, 'rows.enc'), 'r'),
    hash = createHash('sha256')
  try {
    for await (const line of file.readLines()) {
      hash.update(line + '\n')
      const { table, rows } = decode(db.open(line))
      if (!Object.hasOwn(totals, table)) bad('Unknown table in backup.')
      totals[table] += rows.length
      if (target) {
        const columns = Object.keys(rows[0]).map(identifier).join(',')
        const name = identifier(table)
        await db.sql(
          'INSERT INTO ' +
            name +
            ' (' +
            columns +
            ') SELECT ' +
            columns +
            ' FROM json_populate_recordset(NULL::' +
            name +
            ',?::json)',
          [encode(rows)],
        )
      }
    }
  } finally {
    await file.close()
  }
  if (!equal(hash.digest('hex'), manifest.database) || encode(totals) !== encode(manifest.counts))
    bad('The database has changed since the backup.')
  for (const [filename, sum] of Object.entries(manifest.files)) {
    if (!fileName.test(filename)) bad('Invalid backup file.')
    const data = Buffer.from(db.open(await readFile(join(from, 'files', filename), 'utf8')), 'base64')
    if (digest(data) !== sum) bad('One of the files did not match the backup.')
    if (target) await writeFile(join(target, 'files', filename), data, { flag: 'wx', mode: 0o600 })
  }
  return { restored: manifest.id, counts: totals }
}
export async function restore(store: Store, from: string, target: string) {
  target = resolve(target)
  if (
    (
      await readdir(target).catch((e) => {
        if (e.code === 'ENOENT') return []
        throw e
      })
    ).length
  )
    bad('Restore into an empty private folder.')
  return store.transaction(
    async (db) => {
      await db.lock('install')
      if (Object.values(await counts(db)).some((n) => n !== 0))
        bad('Restore into an empty, migrated PostgreSQL database.')
      await prepareStorage(target)
      await db.sql('SET CONSTRAINTS ALL DEFERRED')
      const data = await readSnapshot(db, from, target)
      await db.sql('SET CONSTRAINTS ALL IMMEDIATE')
      if (!(await intact(db)) || encode(await counts(db)) !== encode(data.counts))
        bad('The restored database did not match the backup.')
      for (const r of await db.all(
        "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND is_identity='YES'",
      )) {
        const name = identifier(r.table_name),
          col = identifier(r.column_name)
        await db.sql(
          'SELECT setval(pg_get_serial_sequence(?,?),coalesce(max(' + col + '),0)+1,false) FROM ' + name,
          [name, r.column_name],
        )
      }
      for (const [table, field] of Object.entries({
        session: 'revocation',
        link: 'revoked_at',
        login_code: 'used_at',
        track_code: 'used_at',
        shop_key: 'stopped_at',
        passkey: 'revoked_at',
        app_key: 'stopped_at',
        assistant: 'stopped_at',
      })) {
        await db.sql(`UPDATE ${table} SET ${field}=? WHERE ${field} IS NULL`, [now()])
      }
      await db.sql('DELETE FROM credential_challenge')
      // Recovered accounts must not accept passwords copied from the old site.
      const owner = await db.value(
        `SELECT p.id FROM person p JOIN grant_ g ON g.person_id=p.id JOIN role r ON r.id=g.role_id
          WHERE p.state='active' AND r.id='owner' AND r.off_at IS NULL AND g.ended_at IS NULL
            AND (g.until_at IS NULL OR g.until_at>?) AND (p.left_on IS NULL OR p.left_on>?)
          ORDER BY (p.id=?) DESC, g.given_at, p.id LIMIT 1`,
        [now(), now().slice(0,10), await db.setting('owner')])
      if (!owner) bad('The backup has no active owner. Keep the original installation available.')
      const starter = token(18)
      await db.set('owner', owner)
      await db.set('owner_password', null)
      await db.sql('UPDATE person SET starter_hash=NULL WHERE starter_hash IS NOT NULL')
      await db.update('person', owner, { starter_hash: await passwordHash(starter) })
      await writeFile(join(target, 'recovery-starter.txt'), starter + '\n', { mode: 0o600, flag: 'wx' })
      await db.set('nightly_backup',{enabled:false})
      await db.sql('UPDATE shop_news SET is_on=0')
      await db.sql('UPDATE delivery_queue SET tries=5,failed_at=?,body=? WHERE sent_at IS NULL', [now(),db.seal('')])
      await db.sql("UPDATE approval SET state='taken_back' WHERE state='waiting'")
      await db.sql("UPDATE shop_batch_review SET decision='declined' WHERE decision IS NULL")
      await db.sql("UPDATE shared_sheet SET stopped_at=? WHERE stopped_at IS NULL", [now()])
      return { ...data, destination: target }
    },
    { retries: 0 },
  )
}
export async function restoreBackup(c: Context) {
  const b = (await c.db.row('backup', c.input.backup)) ?? missing()
  if (!/^[A-Z0-9]{26}$/.test(b.id)) missing()
  const url = process.env.INHOUSE_RESTORE_DATABASE_URL
  if (!url || url === process.env.DATABASE_URL) bad('Configure a separate empty recovery database first.')
  const before = await backup(c.db,true,'Before restoring '+b.id)
  const store = connect(url)
  try {
    const { counts, restored, destination } = await restore(
      store,
      join(storage, 'backups', b.id),
      join(storage, 'restored-' + uid()),
    )
    return { counts, restored, directory: basename(destination),before:before.backup }
  } finally {
    await store.close()
  }
}

export async function backupList(db: Database) {
  const data=await db.all('SELECT id,at,bytes,opened,counted,note FROM backup ORDER BY at DESC LIMIT 50')
  const schedule = await db.setting('nightly_backup',{enabled:false})
  const target=process.env.INHOUSE_RESTORE_DATABASE_URL
  return {
    recovery:!!target && target!==process.env.DATABASE_URL,
    schedule:{enabled:!!schedule.enabled,last:schedule.last,error:schedule.error},
    rows:data.map(({counted,...row})=>({...row,counts:decode(counted??'{}')})),
  }
}
