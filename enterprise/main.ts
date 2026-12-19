import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { act } from './actions.js'
import { restore } from './backup.js'
import { ActionError, bad, denied, digest, fields, type Row, storage, token } from './core.js'
import { connect } from './database.js'
import { httpServer } from './http.js'
import { install, prepareStorage, setupChoices } from './install.js'
import { assistantCommand } from './mcp.js'
import { systemCheck } from './operations.js'
import { worker } from './worker.js'

async function command(name: string, args: Row): Promise<Row> {
  if (name === 'key') return { key: token() }
  if (name === 'plan')
    return {
      data: storage,
      requirements: {
        node: Number(process.versions.node.split('.')[0]) >= 24,
        postgresql: !!process.env.DATABASE_URL,
        master_key: !!process.env.INHOUSE_MASTER_KEY,
      },
      setups: Object.keys(await setupChoices()),
      steps: [
        'Prepare PostgreSQL and private storage',
        'Run migrations',
        'Create one owner and workplace',
        'Run the system check before entering real data',
      ],
    }
  const store = connect()
  try {
    if (name === 'migrate') {
      const applied = await store.migrate()
      if (args.grants)
        await store.transaction(async (db) => {
          await db.client.query(readFileSync('deploy/grants.sql', 'utf8'))
        })
      return { applied }
    }
    if (name === 'install') {
      if (args.tools) args.tools = args.tools.split(',')
      return await store.transaction((db) => install(db, args))
    }
    if (name === 'restore') {
      if (!args.from || !args.to) bad('Give --from=backup-directory and --to=empty-data-directory.')
      return await restore(store, args.from, args.to)
    }
    if (['actions', 'act'].includes(name)) {
      const secret =
        process.env.INHOUSE_ASSISTANT_KEY ?? denied('Set INHOUSE_ASSISTANT_KEY in the local environment.')
      const input = JSON.parse(args.input === '-' ? readFileSync(0, 'utf8') : (args.input ?? '{}'))
      if (!input || typeof input !== 'object' || Array.isArray(input)) bad('Use a JSON object for input.')
      if (args['dry-run']) input.dry_run = true
      if (args.once) input.once = args.once
      const action = name === 'actions' ? null : (args.action ?? args.part ?? bad('Give an action name.'))
      return await store.transaction((db) => assistantCommand(db, { bearer: digest(secret) }, action, input))
    }
    await prepareStorage()
    if (name === 'check') return await store.transaction((db) => systemCheck(db, args.part))
    if (name === 'backup' || name === 'backups') {
      return await store.transaction(async db=>{
        const reply=await act(db,name==='backup'?'access.backup':'access.list_backups',
          name==='backup'&&args.note?{note:args.note}:{},
          {internal_person:await db.setting('owner')},{via:'cli',confirm:true})
        return reply.ok?reply.result:reply
      },{retries:0})
    }
    if (name === 'undo') {
      if (!args.entry || !args.why) bad('Give --entry=log-number and --why=reason.')
      return await store.transaction(async (db) =>
        act(
          db,
          'access.undo',
          fields(args, ['entry', 'why']),
          { internal_person: await db.setting('owner') },
          { via: 'cli', confirm: true, why: args.why },
        ),
      )
    }
    if (name === 'worker') {
      const abort = new AbortController()
      for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => abort.abort())
      do {
        let delay = 5000
        try {
          await worker(store)
        } catch (error) {
          if (!args.loop) throw error
          delay = 30000
          console.error(JSON.stringify({ event: 'worker_retry', retrySeconds: delay / 1000 }))
        }
        if (!args.loop) break
        await wait(delay, undefined, { signal: abort.signal }).catch(() => {})
      } while (!abort.signal.aborted)
      return { ok: true }
    }
    if (name === 'serve') {
      const server = await httpServer(store)
      server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1')
      await once(server, 'listening')
      console.log(
        'Inhouse is listening on port',
        server.address() instanceof Object ? (server.address() as { port: number }).port : '',
      )
      for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close())
      await once(server, 'close')
      return { ok: true }
    }
    bad('Choose plan, key, migrate, install, serve, worker, check, actions, act, backup, restore or undo.')
  } finally {
    await store.close()
  }
}
const args: Row = Object.create(null)
for (const flag of process.argv.slice(3)) {
  if (!flag.startsWith('--')) args.part = flag
  else {
    const [k, ...v] = flag.slice(2).split('=')
    args[k] = v.length ? v.join('=') : true
  }
}
try {
  const result = await command(process.argv[2] ?? 'plan', args)
  console.log(JSON.stringify(result, null, args.json ? 0 : 2))
  if ((result.ok === false && result.code !== 'waiting') || result.failed) process.exitCode = 1
} catch (e: any) {
  console.error(
    JSON.stringify(
      e instanceof ActionError
        ? e.answer
        : {
            ok: false,
            code: e.code ?? e.name,
            say: 'Check the database, private storage and environment settings.',
          },
    ),
  )
  if (process.env.NODE_ENV === 'test') console.error(e.stack)
  process.exitCode = 1
}
