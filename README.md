# Inhouse

Six open source tools for firms that move goods, send people out and settle money. Self-hosted on **TypeScript, Node.js and PostgreSQL**, with a separate browser demo.

[Website](https://tanzir71.github.io/inhouse/) · [Build plan](BUILD.md) · [Verification](TESTING.md) · [Changes](CHANGELOG.md) · [Security](SECURITY.md)

| Tool | Purpose |
|---|---|
| Parcels | Follow a parcel from the shop to the door and settle the cash |
| Pay | Match statements and prepare payouts for a second person to approve |
| Visits | Send a team to shops and see what they found |
| Plan | Decide how much to buy and what to offer each shop |
| Checks | Look into unusual events and ask the person involved |
| Access | Decide who can do what and keep a record |

This is development work. Use made-up data only. No production release has been verified.

## Explore the demo

[Browse the six tools, first-day pages and phone examples](https://tanzir71.github.io/inhouse/guide/#try)

[Plan a dispatch](https://tanzir71.github.io/inhouse/demo/#/parcels/runs) · [Place shop orders](https://tanzir71.github.io/inhouse/demo/#/m/add) · [Try a visit](https://tanzir71.github.io/inhouse/demo/#/v/example-visit)

[![Plan and send runs](site/screens/parcels-runs.webp)](https://tanzir71.github.io/inhouse/demo/#/parcels/runs)

[![Review a purchase plan](site/screens/plan-reorder.webp)](https://tanzir71.github.io/inhouse/demo/#/plan/reorder)

[Private installation](SETUP.md) · [Assistants](ASSISTANTS.md) · [System check](SYSTEM-CHECK.md) · [Starter setups](USECASES.md)

## Build the website

Use Node.js 24. Run `node tools/build.mjs` and serve `docs/` with a static server. The build uses local assets only. GitHub Pages serves the same folder from main.

Run `npm ci` and `npm run package` to build a local trial archive with file hashes and a separate SHA-256 checksum under `release/`. Use `node tools/build.mjs --check` to compare the generated site with the committed files.

The [enterprise server](enterprise) implements the existing tools with one company per database, separate migration and runtime roles, a shared worker queue and encrypted recovery snapshots. See [deployment instructions](SETUP.md) and the [contracts](contracts).

The [PHP and SQLite prototype](server/STARTUP.md) is reserved for a possible later startup build. It has separate packaging and tests.

Apache License 2.0. See [NOTICE](NOTICE) for third-party work.
