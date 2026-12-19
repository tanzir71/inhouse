# Build plan

## Remaining work in 24-hour blocks

**Block 5 has been measured locally. Block 6 is next.** Allow 24 active Codex hours for release preparation and 8–16 hours for the remaining visual and physical checks. The working estimate is **32–40 hours** before any wait for equipment, the target installation or independent review. Reserve 4–8 of the additional hours for layout and content changes and 4–8 for attended checks with phones, security keys, assistive technology and printers. Re-estimate if the deployment requires changes to meet its workload or recovery objectives.

The [Block 5 record](TESTING.md#block-5-results) for [31ac81e](https://github.com/tanzir71/inhouse/commit/31ac81ecb3fc575fb1583b11b6f41b6941e8d808) covers load, worker failures and recovery after loss of the source installation. Confirm workload and recovery objectives with the operator and repeat on the intended infrastructure. The [Block 4 record](TESTING.md#block-4-results) lists the local screen, guide, accessibility and device results. Keep the remaining visual differences and physical checks open for release review. The [Block 3 record](TESTING.md#block-3-results) covers all 19 journeys on each store. The [Block 2 record](TESTING.md#block-2-results) covers installation, upgrades, rollback, rules and access. Keep the demo synthetic and the readiness flags unchanged.

| Block | Hours 1–8 | Hours 9–16 | Hours 17–24 | Evidence to record |
|---|---|---|---|---|
| **1 · Implemented** | Review the feature changes and finish any gaps. Tighten roles, record permissions, sign-in and revocation. | Harden tracking, callbacks, private files, exports, Checks queries and assistant approvals. | Address offline retries, concurrent writes, worker failures, audit records, database limits and diagnostics. | Changes by risk area and outstanding findings with the checks needed to close them. |
| **2 · Foundations verified locally** | Build without PHP. Apply migrations twice on fresh PostgreSQL, upgrade an isolated installation through migrations 002–006 and check restart and rollback. | Run the 103 examples and 18-role × 211-action matrix in both stores. Check denied pages, restricted records and redacted responses. | Exercise concurrent edits, approvals, revocation, passkeys, tracking limits, Node and Python clients, MCP and browser takeover. Fix and repeat failures. | Installation and upgrade records, suite results and permission differences by revision. |
| **3 · All 19 journeys verified locally** | Cover import to dispatch, shop orders, interrupted orders, bulk tracking, delivery exceptions, handover and customer rescheduling. | Cover offline delivery, cash reconciliation, conflicting edits, statement claims and rider payouts. Include advance payments, disputes and return receipts. | Cover route catch-up, offline visits, receiving, shop acceptance, cases, staff departure and first-day setup. Fix and rerun failures. | One result per journey for the demo and the PostgreSQL installation, with totals and repeat submissions reconciled. |
| **4 · Screens and devices reviewed locally** | Compare the 128 supplied designs and site captures. Fix shared layout differences first. | Scan 129 routes at six extra widths. Review wording, page totals, keyboard use, focus and screen reader output. | Exercise slow phones, offline camera use, authenticators, physical labels and guide links. Recheck affected layouts and site performance. | [Results and remaining differences](TESTING.md#block-4-results). Real phones, assistive technology, keys and printers still need verification. |
| **5 · Scale and recovery measured locally** | Record workload and recovery targets. Exercise order, tracking, cash and file traffic across API instances and two workers. | Measure latency, errors, pool use and job retries. Tune and repeat. Exercise manual and scheduled backups under failure. | Restore without the original service to an empty database and separate file store. Compare counts, balances, audit history, file hashes and revoked credentials. | [Local results and limits](TESTING.md#block-5-results). Operator targets, external delivery and off-site recovery remain open. |
| **6 · Prepare a release decision** | Run all [41 system checks](SYSTEM-CHECK.md) on the intended installation when available. Review HTTPS, private storage, sender delivery, owner setup and independent Access findings. | Repeat load and recovery on the intended infrastructure. Resolve outstanding findings. Repeat the full [verification plan](TESTING.md) on the candidate, including critical deployment journeys. | Rebuild docs and the package from clean environments. Compare hashes, inspect contents, review status claims, links and release notes, and run publication checks. | A candidate revision, reproducible package and checksums, plus separate recommendations and blockers for a pilot and for version 1.0. |

### How to use the schedule

- **Before dependent work** line up the target environment, workload and recovery goals, sender, devices, and independent Access review. Use isolated installations and synthetic data. Record absent inputs as pending and continue independent work.
- **After each block** record the revision, active hours, evidence, fixes and open items. Carry unfinished work forward and adjust the forecast. Revisit the estimate when deployment targets and attended checks are confirmed.
- **Before release** require evidence for every applicable check. Keep readiness flags unchanged while evidence is missing. A pilot and a public release each need a separate decision. Once publication is approved, verify the published revision, links and downloads.

## Version 1 implementation

**Implemented in source. Local scale and recovery results are recorded. Release preparation is next.** The feature pass covered the six tools, merchant and customer pages, shared operations, assistants and public demo. The [setup instructions](SETUP.md) cover the isolated installation used for verification.

The enterprise installation uses TypeScript, Node.js LTS and PostgreSQL. The public demo runs on synthetic records in the browser. Keep the optional PHP and SQLite prototype separate. Company sign-in and an enterprise pilot remain later decisions.

### Feature handover

| Area | What is connected | Start here |
|---|---|---|
| Parcels | Import, repeat or resume a sheet, labels, pickup, scans, handover, day and hub planning, offline stops, cash counts and settlement of differences | [Orders and dispatch](app/tools/parcels/) and [server runs](enterprise/actions/runs.ts) |
| Shops and customers | Courier and shop marks, display and notice choices, order references, private tracking, advance payment, replies, deadlines, returns and callback history | [Shop pages](app/merchant/), [tracking](app/track/) and [customer actions](enterprise/actions/tracking.ts) |
| Pay | Match statements, claim differences, review holds, answer questioned lines, release the rest for payment, approve runs, export transfers, change accounts and record final pay | [Pay](app/tools/pay/) and [pay actions](enterprise/actions/pay.ts) |
| Visits | Missed shops, routes, check-in, offline visits with versioned steps, photo counts, review and shop corrections | [Visits](app/tools/visits/) and [evidence](enterprise/actions/visit-proof.ts) |
| Plan | Forecast demand, plan within budget, receive purchases, record shortages and damage, count shelves and convert shop orders to delivery, inventory and balances | [Plan](app/tools/plan/), [receiving](enterprise/actions/purchase.ts) and [shop orders](enterprise/actions/retail.ts) |
| Checks and Access | Scheduled findings, private replies, decisions and linked holds. Invitations, requests, reviews, limits, role changes and handover on departure | [Cases](enterprise/actions/cases.ts), [Access](app/tools/access/) and [staff changes](enterprise/actions/access.ts) |
| Shared operations | Sign-in, eight setups, first-day pages, log, undo, offline conflicts, scheduling, operator commands, manual and nightly backups and isolated recovery | [Setup](SETUP.md), [worker](enterprise/worker.ts) and [recovery](enterprise/backup.ts) |
| Assistants and examples | Action permissions, approval requests and browser takeover. First-day, desktop and phone examples for all six tools | [Assistant guide](ASSISTANTS.md), [action catalog](contracts/actions.json) and [demo guide](https://tanzir71.github.io/inhouse/guide/#try) |

## Historical estimates

The tables below document the original build. They include work already delivered. Use the [current block schedule](#remaining-work-in-24-hour-blocks) for current planning.

### Original Codex time budget by milestone

One Codex implementation stream, measured in active hours. The designs, copy, illustrations, sample data, schema, roles, actions and worked examples are already supplied. The budget covers adapting those materials, connecting real interactions and verifying both stores. Waiting for a deployment, external reviewers or a messaging provider is outside the estimate.

| Milestone | Implementation | Deferred checks and fixes | Total hours |
|---|---:|---:|---:|
| 0 · Repository and Pages | 2 | 1 | 3 |
| 1 · Website | 14 | 5 | 19 |
| 2 · Shared UI and action engine | 20 | 8 | 28 |
| 3 · Parcels demo and rider phone | 28 | 10 | 38 |
| 4 · Merchant and customer tracking | 22 | 10 | 32 |
| 5 · Private server and Parcels | 38 | 14 | 52 |
| 6 · Pay | 14 | 6 | 20 |
| 7 · Visits | 16 | 7 | 23 |
| 8 · Plan | 14 | 5 | 19 |
| 9 · Checks | 16 | 6 | 22 |
| 10 · Access | 14 | 9 | 23 |
| 11 · Assistants | 10 | 6 | 16 |
| 12 · Release preparation | 8 | 9 | 17 |
| **Total** | **216** | **96** | **312** |

The 14 hours of website implementation allow 4 for shared templates and navigation, 4 for the homepage and six illustrated flows, 3 for the use cases and guides, and 3 for responsive styles and screenshot capture. Each tool supplies its own live screens. The deferred five hours cover link, layout, load and content checks.

### Original visitor milestones

Work in 24-hour blocks of active implementation time. Each block has a visitor outcome, with the most visible part first. Time ranges below are budgets. Move unfinished requirements forward and record them. A push records development, not a release.

| Block | Hours 1 to 8 | Hours 9 to 16 | Hours 17 to 24 |
|---|---|---|---|
| 01 | Publish the project, home and six illustrated flows | Eight use cases, guides, schema, mobile layouts and link sharing | Shared navigation, screen links, fields, tables and dialogs |
| 02 | Make the three example firms, role switching and reset work | Action validation, permissions, approvals, undo, log and browser rules | Bring an order file into Parcels and follow one order |
| 03 | Group stops, scan bags, print labels and send runs | Rider phone pages, saved work, cash count and payout totals | Publish Parcels demo links and open the merchant order sheet |
| 04 | Complete bulk placement, search, exceptions and pickup | Merchant people, keys, statements and branded customer tracking | Link all three views, add the tracking widget and start server storage |
| 05 | PHP actions, business rules, log, approvals and sessions | Parcel operations, conflicts, links, files and data boundaries | Merchant and customer endpoints, notices, callbacks and throttling |
| 06 | Installation, command line, checks, backup and recovery | Pay file matching, claims, pay runs, exports and ledger | Visits map, coverage and route planning |
| 07 | Visits on a phone, offline photos and review | Plan demand, budgets, orders, receiving and counts | Shop suggestions and replies through to Parcels and Pay |
| 08 | Checks builder, query limits and file analysis | Case history, replies, holds and decisions | Access grants, limits, reviews and leaving |
| 09 | Passkeys, access clients and eight business setups | Assistant keys, MCP, approval links, browser tools and takeover | Finish integration, guides, release packaging, screenshots and any remaining implementation |
| 10 | After **all implementation** is in place, run example and action suites | Test both stores and every end-to-end journey | Resolve offline, concurrency, imports, sums and install issues |
| 11 | Check access boundaries, revocation, tracking and uploads | Verify passkeys, query isolation, MCP, approvals and backup recovery | Resolve findings and repeat failed checks |
| 12 | Compare every design at reference size and review other widths | Keyboard, screen reader, slow phone and print checks | Fix accessibility, content, load and layout issues |
| 13 | Final clean installs, restored data, release contents and checksums | Check status claims, scores, links, reproducible build and publication gate | Repeat complete suite, document limitations and publish 1.0 when cleared |

The first nine blocks budget 216 hours. Verification and fixes have another 96 hours. If implementation overruns, move the verification blocks back. Defer all test runs, visual inspection of built pages and release gates until the entire implementation is present. Until then, use made-up data and keep unverified releases out of setup instructions. Access remains a demo pending outside review.
