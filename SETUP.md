# Set up Inhouse with TypeScript and PostgreSQL

Use made-up records for this development build. The public website is a separate browser demo. A private installation runs one company per PostgreSQL database. Its API instances and worker share the same private file storage, master key and application version.

## Prepare a trial

Use Node.js 24, npm and PostgreSQL 17. From a source checkout, run `npm ci` and `npm run package`. The staged installation is in `release/enterprise/`. Run the following commands there or in an extracted archive. Check the archive checksum against a trusted copy and check `SHA256SUMS` before installing.

```sh
npm ci --omit=dev
npm run inhouse -- plan
```

Before installing, show the proposed host, changes and recovery plan to the owner. Wait for their approval. Agree on the tools, owner, separate payment approver, workplaces, currency, time zone, public address, sender and recovery destination. Keep passwords, keys, customer files and codes out of chat, the repository and the document root.

## Choose a deployment

### Containers

The included Compose file is a single-host example. Supply these environment variables through the host's secret manager. Use four different random values. The command `node out/enterprise/main.js key` generates one 32-byte base64url value in a private terminal.

- `POSTGRES_PASSWORD` initializes the database administrator.
- `INHOUSE_MIGRATION_PASSWORD` belongs to the schema owner.
- `INHOUSE_APP_PASSWORD` belongs to the restricted API and worker role.
- `INHOUSE_MASTER_KEY` encrypts private records and authenticates backups. Keep a separate recoverable copy.
- `INHOUSE_ORIGIN` is the HTTPS origin, for example `https://operations.example.org`, without a trailing slash.

Use base64url passwords for the Compose connection URLs. Run `docker compose up --build -d` in the staged installation directory. The database initializes roles on its first start. The migration job runs before the web service and worker. The database has no published port. Only the local proxy should reach port 3000. Never use a public directory as a volume. Replacing environment values alone does not rotate existing database credentials.

### Managed PostgreSQL or a local installation

Create a dedicated database, a schema owner called `inhouse_migrate` and an application role called `inhouse_runtime`. See `deploy/roles.sql` for the initial privileges. The runtime role has no schema ownership. For remote databases require certificate and hostname verification, for example `sslmode=verify-full` with the correct CA. Supply `INHOUSE_MASTER_KEY` and `INHOUSE_DATA`, an absolute private directory outside the installation. Make the directory accessible only to the service account. Share it across replicas. Set `DATABASE_URL` to the schema owner's PostgreSQL URL for the migration command only.

```sh
node out/enterprise/main.js migrate --grants
```

Switch `DATABASE_URL` to the runtime URL for installation, HTTP and background work. Set `NODE_ENV=production` and `INHOUSE_ORIGIN` behind the proxy. For a local trial, omit both and open `http://127.0.0.1:3000`. Start the application and the worker as separate processes.

```sh
npm start
npm run worker -- --loop
```

The worker can also run once under a scheduler with `npm run worker`. Deliveries and callbacks retry. Receivers should deduplicate the `X-Inhouse-Event` identifier.

## Finish installation

Read `setup-code.txt` in the private directory. In Compose, use `docker compose exec web cat /var/lib/inhouse/setup-code.txt` privately. Open the site, enter the code and choose a preset or individual tools. Alternatively, initialize from the private terminal before starting the web server.

```sh
node out/enterprise/main.js install --company="Sample Courier" --owner="Trial Owner" --phone="+254712555000" --country=Kenya --currency=KES --zone=Africa/Nairobi --place="Trial hub" --tools=parcels,access --url=https://operations.example.org
```

The first successful install locks setup. Save the one-time starter password and replace it on first sign-in. Sign-in codes need a running worker. In development only, the default sender writes to `outgoing/setup-messages.txt`. In production configure `INHOUSE_SENDER=http` with `INHOUSE_SENDER_URL` and optionally `INHOUSE_SENDER_TOKEN`, or `INHOUSE_SENDER=email` with `SMTP_URL` and `INHOUSE_FROM`. Verify actual delivery to a controlled recipient. Passkeys remain opt-in with `INHOUSE_PASSKEYS=1` and the matching HTTPS URL.

Choose any of the eight starter setups on the installation page or pass a flag such as `--setup=courier`. Presets replace the tools list. Access is always included. For a recent reversible change, use the Log or `node out/enterprise/main.js undo --entry=123 --why="Duplicate order"` in the private operator terminal.

## Checks and scheduled work

The worker runs scheduled checks and reminders. A query is limited to 10,000 rows and ten seconds. Choose the fields and comparisons manually or set `INHOUSE_CHECK_MODEL` to a public HTTPS endpoint you control. Use `INHOUSE_CHECK_MODEL_TOKEN` for its optional bearer token. The endpoint receives the request text, source name, allowed fields and operators, and an example. It returns a JSON object containing steps. Keep personal details out of prompts. The server validates the steps and never executes model-supplied SQL.

## Operate and verify

Terminate HTTPS on a trusted proxy. Preserve the external Host, overwrite X-Real-IP with the actual client address, block direct access to the API listener and forward only the application origin at the root path. Never serve the project directory. Keep the database and private storage off the public network. Check `GET /healthz` and monitor errors, pool waits, queued work, database growth and backup age.

Run `node out/enterprise/main.js check --json`. Review failed checks and steps left for a person. Exercise a made-up order, delivery, cash count and approval. Repeat these checks after changes. Configure `INHOUSE_POOL_SIZE` per process (2–100, default 12). Reserve connections for operators, workers and recovery. Keep the sum across replicas below the database connection budget.

Before relying on a specific load, define the peak request rate and concurrency, latency and error limits, recovery time and tolerable data loss. Rehearse representative orders, tracking, uploads and settlements on an isolated deployment with realistic volumes. Record the data size, hardware, throughput, p95/p99, errors, pool waits and recovery results. There is no published capacity rating.

Run `npm run test:scale` in a development checkout for a local rehearsal. See Block 5 in `TESTING.md` for the workload and measurements. It creates its own disposable PostgreSQL servers and synthetic data. Allow two connections for each active snapshot, including the caller. Keep room for normal work during backups. Check pool waits and rejected requests before increasing concurrency.

## Back up, restore and upgrade

Owners can open **System check → Backups** or go directly to `#/system-check?backups=1`. Create a copy with a note, view counts for the latest 50 copies or turn on nightly backups. The worker runs the first copy on its next pass and then once per company-local day. It uses the scheduling person's current permissions. An unsuccessful action is retried after an hour. Set a storage budget and retention policy. Old copies are kept until an operator removes them. Use `node out/enterprise/main.js backups` for the same list.

For recovery from the page, set `INHOUSE_RESTORE_DATABASE_URL` to a separate, empty PostgreSQL database migrated to the same schema. The action takes a fresh backup first and restores the chosen copy to that database and a new private folder. The original installation remains active. The restored copy has nightly backups disabled. The operator command below also supports recovery when the original installation is unavailable.

`node out/enterprise/main.js backup` saves a consistent encrypted snapshot under `INHOUSE_DATA/backups/<id>`. Wait for a successful result before copying the complete folder off-site. Concurrent copies and the backup probe compete for one slot. Retry after the active snapshot finishes. Monitor the age of the last verified off-site copy. Failed jobs, worker downtime and transfer delays can leave more than a day of data exposed. Keep the original master key separate. Use database-native recovery and coordinated file snapshots where point-in-time recovery is required.

For a drill, isolate a new database and empty private directory. Use the same build and master key. Set `DATABASE_URL` to the recovery database's migration role, run `migrate --grants`, then run the following command with private paths. Keep the worker stopped.

```sh
node out/enterprise/main.js restore --from=/secure/backups/ID --to=/secure/recovery
```

Recovery reads the export before writing and verifies it again while loading. If a file is missing, obtain the complete export and check that the target database and directory are still empty before retrying. For failures after writing starts, isolate the failed target and use fresh empty storage. It invalidates the copied passwords, sessions, keys and codes, withdraws pending approvals and stops queued deliveries, shared sheet imports, callbacks and nightly copies. Compare balances and activity history. Use the restored directory as `INHOUSE_DATA` and switch to the restricted runtime role.

The restored installation creates a fresh one-time password in `recovery-starter.txt` inside that private directory. The original owner retains that role if still active. Otherwise the earliest active owner grant determines who can sign in with the new password. Give the password privately to that owner, have them replace it at sign-in and remove the file. Confirm the old credentials are refused before starting the worker or reconnecting integrations. Never publish the recovery directory.

Reconcile entries since the snapshot with independent records. Compare per-account balances, cash bags and the activity log with the last verified totals. Check for messages needing review and purchase orders marked as unsent. Confirm receipt with the supplier before resending. Reconnect only the necessary integrations and re-enable the backup schedule after checking the recovery destination.

### Worker and API diagnostics

Install migration `006_worker_limits.sql` before starting the updated worker. Use the same application revision for all instances. After the upgrade, request fresh codes for any messages still pending from the older version. Resubmit any pending action approval created before the record checks were added. Existing access requests and shop order proposals keep their separate approval rules.

Use `X-Request-Id` to correlate failed or slow requests with the private server log. Slow requests of at least two seconds include an operation name, elapsed time, status and pool counts. Check the operation and request ID without adding raw paths or request bodies to logs. A full pool queue or an expired wait returns HTTP 503 with `Retry-After`. Reuse the original request key and inputs when retrying. The worker reports a failed stage, continues independent work and delays its next loop by 30 seconds after a stage error. A failed nightly copy records an hour of backoff. Review failed notifications and supplier orders before resending. A lost acknowledgement can leave external delivery uncertain. Configure HTTP receivers to deduplicate by `X-Inhouse-Event`.

### Upgrades

For upgrades, verify the new archive, back up first, rehearse with a restored copy, drain writers and jobs, apply outstanding migrations once and start matching versions. Compare checks and balances. If rollback is necessary, recover the matching application, database and files together. Never edit an applied migration.
