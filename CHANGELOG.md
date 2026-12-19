# Changes

## In development

- Added a load test with two API processes and two workers, plus an isolated recovery drill. Slow request logs now identify the operation. Saturated queues and expired pool waits return a retry delay.
- Prevented simultaneous backups from tying up the database pool. Failed copies clean up their new folders. Restore checks the export before loading it and leaves uncertain customer and supplier messages for review.
- Restored the cash overview in the demo and kept tables, photo review and demand planning usable on narrower screens.
- Added keyboard access to previews, a skip link, focus return from record details and shortcuts for shops on phones.
- Added pickup and rider totals, weekly merchant volumes, leave duration, live delivery counts and shop order progress from the current records.
- Rebuilt the 45 website previews at double resolution and added a check for their size and format.
- Fixed tracking by courier number, handovers with named exceptions and opening private links from a staff tab. The demo keeps proof photos for customers with a code and excludes prepaid orders from rider cash.
- Fixed shop order history and stock allocation on PostgreSQL. Dispatch now measures distance only between known locations. In the demo, transferring work updates both routes and planned visits, and each private case question accepts one reply.
- Verified installation, upgrades, rollback, rules and access in an isolated environment. The demo now requires fresh approval when a delivery stop changes. Fixed the example rider assignment and currency display.
- Complete the Block 1 source changes for permissions, sign-in, approval scope, file integrity, tracking and Checks imports.
- Preserve offline photo references through acknowledgement. Add migration 006 for worker processing, private diagnostics and recovery with fresh owner credentials. Follow the [upgrade and recovery notes](SETUP.md) before using this revision.

- Receive an accepted shop order directly at its depot. Follow its delivery from the original shop link. Cancelled orders and undelivered returns clear the shop balance and restore reserved pieces to stock on receipt. Add a dispatch team to the Cebu example.

- Find an order using its shop name and reference. Keep proof behind a code. Plan deliveries by hub and date, keep unanswered problems off new runs and show the shop its local reply deadline. Credit advance payments confirmed by the courier on the shop statement.

- Link the six tools and use cases to a demo guide. Jump to a first day, a phone task or a decision and use the tool switcher to return to the examples.

- Show the courier's mobile money instructions on private tracking links and let hub staff record a confirmed payment. Separate cash from mobile and card totals at hand-in.
- Keep the published visit steps used at offline check-in. Let owners select a queued conflict, open the original record and save how the difference was resolved.

- Add owner controls for manual and nightly backups, table counts and separate recovery. Each new encrypted copy is reopened before it appears in the list. The demo copies synthetic records in this browser only.

- Open the exact holds for a case, record how a cash difference was settled and track final pay after someone leaves. Show outstanding runs, cash differences, holds and transfers before recording the settlement reference.

- Edit a shop's delivery details in Visits and carry its ID into earlier purchases in Plan. Save a delivery photo, review short, extra, damaged and returned cases, and export what was taken in and owed.

- Follow customer questions from the shop's decision to a rider's next step or a return receipt. Show third attempts and returns on statements, let accounts reply to line questions and exclude disputed work from new payouts until answered.

- Connect shop and courier logos, public contact details, message choices and return windows to tracking. Show recent delivery attempts for signed updates on Connect your shop. The demo keeps its example events local.

- Move the existing six tools to a TypeScript server and PostgreSQL. Separate the enterprise archive, deployment, worker, migrations and recovery from the optional startup prototype. Keep the browser demo on synthetic data.

- Keep photo counts numeric when a phone reconnects. Exclude rival products and racks when a supervisor counts the marks. Added shop photo annotations to the example, label print checks and tests for the totals shown across all six tools.

- Show a loading message and retry interrupted styles and read-only data files. The browser never resubmits a change as part of loading a page.

- Deferred off-screen homepage captures. Verified Node, PHP and Python permission checks over local HTTPS, including revoked keys. Fixed read-only Checks on Windows when the installed PHP location differs from the build default.

- Added route lines, field and delivery maps in the demo, first-day steps, payment and stock comparisons, and a printable customer receipt. Checked all six tools on an unpacked installation.

- Fixed offline reloads of private links, shop batch examples, courier approval visibility and stock review. Added browser journeys and replaced all 45 site screenshots with captures of the demo.

- Added MCP, CLI and optional browser tools, merchant batch review, approval links and a Runs walkthrough.
- Added Access roles, reviews, passkey support behind a switch, three app clients and eight installation presets.
- Added Checks schedules, evidence, responses and decisions, including a separate read-only query process.
- Added Plan purchasing, stock counts, receiving and order replies, and Visits routes, photos, schedules and saved phone work.
- Added Pay file matching, claims, rates, payout drafts, holds, account review and the ledger.

- Added server-side staff access, approvals and reviews, plus an installation report that works on a private copy. No server release has been verified.
- Added server-side Parcels, merchant operations, tracking links and codes, pickup scans, staff and rider counts, scheduled messages, shared sheets and callbacks. These are still awaiting verification.
- Started the PHP server with SQLite transactions, role and place checks, approval requests, encrypted log snapshots and a PHP version of the example rules.
- Added courier settings, shop contacts and keys, tracking page preferences, a separate customer entry and a tracking box for shops.
- Added a merchant order sheet, multi-order lookup, delivery answers, pickup reconciliation and a weekly statement to the demo.
- Opened the Parcels demo with label printing, hub and bag scans, pickups, message settings and a customer tracking flow. Testing is scheduled after implementation.
- Added planning and dispatch, phone links for riders, a saved queue for delivery attempts and separate cash counts at the hub.
- Added the Parcels order list, single order view, example import, CSV and spreadsheet reading, and a way to resolve conflicting edits.
- Added the shared app frame, role switching, activity log, browser storage, action validation and business rules. Tool workflows are still in development.
- Added six illustrated tool pages, eight use cases, a searchable action schema and project guides.
- Set up the public project, build script, contracts and GitHub Pages.
