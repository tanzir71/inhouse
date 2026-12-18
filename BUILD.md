# Build plan

## Current stack

The six existing tools, API, operator commands, scheduled work and assistants use TypeScript on Node.js LTS and PostgreSQL. Run `npm test` for primary verification and `npm run package` to build the private trial. Keep the PHP/SQLite prototype and its tests separate for a possible later small-startup build. No new product milestone or 1.0 release is included.

## Original Codex time budget by milestone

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

## Original visitor milestones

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
