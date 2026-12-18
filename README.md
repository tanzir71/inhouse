# Inhouse

Six open source tools for firms that move goods, send people out and settle money. Built in the open, starting with Parcels.

[Website](https://tanzir71.github.io/inhouse/) · [Build plan](BUILD.md) · [Changes](CHANGELOG.md) · [Security](SECURITY.md)

| Tool | Purpose |
|---|---|
| Parcels | Follow a parcel from the shop to the door and settle the cash |
| Pay | Match statements and prepare payouts for a second person to approve |
| Visits | Send a team to shops and see what they found |
| Plan | Decide how much to buy and what to offer each shop |
| Checks | Look into unusual events and ask the person involved |
| Access | Decide who can do what and keep a record |

This is development work. Use made-up data only. No production release has been verified.

## Build the website

Use Node.js 20 or later. Run `node tools/build.mjs` and serve `docs/` with a static server. The build uses local assets only. GitHub Pages serves the same folder from main.

The target for self-hosting is PHP 8.1 or later and SQLite. The action definitions, role definitions, example calculations and database schema live in [contracts](contracts).

Apache License 2.0. See [NOTICE](NOTICE) for third-party work.
