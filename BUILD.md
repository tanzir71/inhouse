# Build plan

## Version 1 implementation

**Implemented in source, awaiting verification.** The feature pass covered the six tools, merchant and customer pages, shared operations, assistants and public demo. This supersedes the 24-hour estimate. The hours below are historical planning budgets. They do not measure actual build time.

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

### Next phase

No dedicated hardening, test runs, walkthroughs or release checks were performed during this feature pass. Rebuild the server from source and apply migrations 002 through 005 on an isolated installation using the [setup instructions](SETUP.md). Revisit any missing feature discovered during acceptance before resuming release work.

1. Harden the complete application. Cover authorization, private files, offline replay, recovery, worker failures, database performance and operational visibility.
2. Complete [verification](TESTING.md) in the browser demo and the PostgreSQL installation. Cover both sides of each permission, full journeys, visuals, accessibility, devices, load, recovery and regression fixes. Record the evidence against the exact revision.
3. Decide on a pilot and release separately. Complete the [system checks](SYSTEM-CHECK.md), target environment and sender setup, independent Access review, reproducible packaging and publication checks before changing readiness flags.

## Historical estimates

The tables below document the original build. They include work already delivered. The current handover above replaces that schedule.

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
