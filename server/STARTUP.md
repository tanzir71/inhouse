# Optional startup prototype

The primary build uses TypeScript and PostgreSQL. Reserve this separate PHP and SQLite prototype for a possible later small-startup build. Use `npm run package:startup` and `npm run test:startup` for this path alone.

## Trial setup

This development version has no verified release. Use made-up information only. Hosting the static site on GitHub Pages gives you a browser demo. The instructions below are for a separate PHP host.

## Before making changes

Ask the owner which tool to start with, who will use it, who will approve money, what should be backed up, the country, currency, time zone, public address and first workplace. Ask about file columns without asking to see customer data. Never ask for passwords, codes, keys or customer files in chat. The owner enters private values on the host.

Show the owner the proposed folder, public address, tools, owner role, other roles, backup destination and what will change. Run `php server/inhouse plan --json` from the unpacked folder to inspect requirements without changing anything. Wait for the owner’s yes before installing. Keep a separate backup of existing work.

## Install a private trial

Use PHP 8.1 or later on a 64-bit HTTPS host with PDO SQLite, Sodium and Fileinfo. Enable GD for photos and cURL for public sheets, gateways and connection checks. Use the release archive and verify the files against its SHA256SUMS. Point the document root at `server/public`. Keep `server/data` private and writable by the PHP account. On Apache, allow the supplied rewrite rules. If the host exposes the whole installation folder, use the top-level .htaccess as well and check that private files are blocked.

With a file manager, upload and unpack the archive. Open the address. Read the setup code inside `server/data/setup-code.txt` in the private file manager. Enter it on the setup page. Fill in the three sections and install. Installation locks after the first owner is created.

With a terminal, the owner can use the following example with their own values in the private terminal.

```sh
php server/inhouse install --company="Sample Courier" --owner="Trial Owner" --phone="+254712555000" --country=Kenya --currency=KES --zone=Africa/Nairobi --place="Trial hub" --tools=parcels,access --url=https://courier.example/
```

Running install a second time leaves the existing company intact. Save the one-time starter password in a password manager. Use it at sign-in and choose a replacement. Configure the sender in the private `server/data/secrets.php` file, preserving the encryption keys. The initial `show` sender writes messages to `server/data/outgoing/setup-messages.txt` for setup. Choose `email` for people with verified email addresses or `http` with a public HTTPS gateway URL and token. Keep the sender credentials on the host. Run `php server/worker.php` once a minute through the host’s scheduler for queued messages, reminders, hourly sheets and callbacks.

## Check, then decide

Use System check or `php server/inhouse check --json`. Only that report decides whether installation succeeded. Set up a separate payment approver. Ask the owner to confirm their off-site backup. An assistant cannot complete these personal steps. Run through a made-up order, a delivery and a cash count. If a check fails, keep real records out, read the failed item, fix its cause and repeat the check. Record the failed item and a redacted error if help is needed.

## Recover

Use `php server/inhouse backup` to create a private snapshot with files and a signed manifest. Keep a separate recoverable copy of `secrets.php`. Keep both away from the public folder and store the keys separately from the backup.

Use `php server/inhouse restore --from=/private/backup-folder --keys=/private/keys/secrets.php --to=/private/new-data`. Restore only from your own trusted backup and keys. Restore compares counts and file hashes, and turns off old links, sessions, keys and outgoing messages. Run `php server/inhouse check --data=/private/new-data --json` before switching folders. Have the owner approve the switch and issue fresh credentials. For one recent reversible change, use the Log or `php server/inhouse undo --entry=123 --why="Duplicate order"`.

## Checks

Checks needs PHP CLI in the same installation as the web runtime, with PDO SQLite, private temporary storage and proc_open available. The read-only query runs in a separate process. If the web runtime and CLI have different installation folders, set INHOUSE_PHP_CLI to the absolute path of the PHP CLI executable in the server environment. The parent stops it after ten seconds. The worker runs due checks and alerts the assigned reviewer after two days without an answer. Keep the worker on the minute schedule above.

To use a model you control, set INHOUSE_CHECK_MODEL to its public HTTPS endpoint and optionally set INHOUSE_CHECK_MODEL_TOKEN on the server. The endpoint receives a JSON POST with request, look_at, fields, operators and example. Return a JSON object with a steps array matching the example. No company rows are included. Leave personal and confidential details out of the sentence. Without a model, choose the steps by hand. The same allowed fields and operators apply to both.

The [eight starter setups](USECASES.md) can be selected on the install page or with the setup flag. A preset replaces the tools selection. Access is included in every installation. For pharmacy stock, use the item kind Essential to apply the 21-day rule. For payouts, the online seller preset highlights old unpaid orders for review without sending claims automatically.

Passkeys remain disabled in development. The server code uses a separate INHOUSE_PASSKEYS switch and requires an HTTPS public address, PHP OpenSSL and an eligible device. Phone codes remain available.
