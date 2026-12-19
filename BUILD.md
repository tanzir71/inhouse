# Build plan

## Current priority

**Finish all planned version 1 features before starting hardening or testing.** This replaces the proposed 24-hour enterprise pilot exercise. The migration is complete. Build on the six existing tools, their browser demo and the TypeScript service on Node.js LTS with PostgreSQL. Keep PHP/SQLite separate for a possible later startup build.

### Next 24 active Codex hours

Start with the work a shop and its customers can see. Use the existing layouts, actions and worker. These are time budgets for implementation. Move unfinished work into the next block.

| Hours | Work | Intended outcome |
|---|---|---|
| 0–2 | Map the current screens and actions to the product requirements from source | List missing controls, settings and connections. Credit work already in place. |
| 2–8 | Finish shop and courier branding | A shop can choose a logo, preview the page and carry its identity through tracking links and the tracking box. Use the courier identity where appropriate. |
| 8–13 | Connect tracking settings to customer actions | The shop's displayed fields, message choices and return window govern what the customer sees and can do. Show the actual return deadline. |
| 13–18 | Finish the shop connections page | Show whether parcel updates reached the shop's site, are waiting for another attempt or have stopped. Reuse delivery history and existing retries. |
| 18–24 | Complete the path from a delivery problem to a shop statement | Connect the customer reply, merchant decision, rider's next action, charge or return and corresponding statement line. Keep undisputed money available. |

### Remaining feature work

Use further 24-hour blocks as needed. This is a coverage list across the current product. Work on missing steps and reuse what already exists. Advance to the next row as soon as the current row is covered.

| Order | Area | User outcome |
|---|---|---|
| 1 | Parcels and Pay | Import and resume orders, collect and scan handovers, dispatch, print labels, record offline delivery and cash, resolve discrepancies, approve a payout and export the file. Include statement matching, claims and account changes. |
| 2 | Visits and Plan | Turn missed shops into routes, collect evidence and shelf counts offline, review them, prepare a purchase within budget, receive shortages and turn accepted shop orders into parcels and balances. |
| 3 | Checks and Access | Carry a finding from a file or scheduled rule through a private reply and human decision to the correct Pay line. Complete requests, reviews, limits, role changes and reassignment when someone leaves. |
| 4 | Shared features and assistants | Complete sign-in, setup presets, first-day flows, log, undo, offline conflicts, scheduled work, backup controls and operator commands. Support the same eligible actions, approvals and takeover through browser tools, MCP and CLI. |
| 5 | Website and demo | Connect the six demos, tool pages, guides and mobile entry points to the finished flows. Keep examples synthetic and release claims unchanged. |

### When feature work ends

Track each required flow by screen, action, applicable browser or server implementation and remaining work. Mark it **implemented, unverified** only when a user can reach the intended outcome in the code, including relevant empty, error, offline and approval paths. Record blockers and continue independent features. Any missing in-scope step keeps the feature phase open. A time limit or an existing test result cannot close it.

Keep authorization, data boundaries, approvals, audit records and duplicate protection in place while building. Route reads and writes through `act`. Leave later options such as company sign-in and the separate startup edition on their existing schedules.

### After every feature is implemented

1. **Harden the whole product.** Review access boundaries, private files, recovery, worker failures, database performance and operational visibility.
2. **Run the full verification plan.** Follow [TESTING.md](TESTING.md) across both the demo and PostgreSQL installation. Include role and action coverage, end-to-end journeys, visual and accessibility checks, device checks, load measurements and recovery drills. Fix findings and repeat affected checks and the full suite.
3. **Consider a pilot and release.** Complete the [system checks](SYSTEM-CHECK.md), target-host and sender setup, independent Access review, reproducible packaging and publication checks. Keep readiness claims tied to evidence.

Until then, defer test runs, browser walkthroughs, design comparisons, load exercises, security reviews, quality gates and release preparation. Rebuild the static site from source before publishing development changes on main.

## Historical estimates

The tables below document the original build. They include work already delivered. Use the plan above to schedule remaining work.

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
