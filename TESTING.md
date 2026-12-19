# Verification

**[Block 5 has local measurements](#block-5-results).** Block 6 covers release preparation in the [schedule](BUILD.md#remaining-work-in-24-hour-blocks). Deployment targets, off-site recovery, visual differences, physical device checks and independent Access review remain open. Repeat the full plan on the release candidate.

The public site runs the browser demo with made-up data. The private server is a separate development build. These checks cover a local installation. They do not certify a particular hosting account or device.

## Run the suite

Use Node.js 24, npm and Docker with Linux containers for the isolated PostgreSQL tests. The suite creates temporary storage, applies migrations to a dedicated container on loopback, and removes it at exit. Keep the runtime free of production credentials.

```sh
npm ci
npx playwright install chromium
node tools/build.mjs --check
npm test
```

Set `CHROME` to an installed Chrome executable if needed. Set `CHECK_CLIENTS=1` to include the Node and Python clients over local TLS. Supply Python 3 and OpenSSL with `PYTHON` and `OPENSSL_CLI` if needed. For the separate startup prototype, see [its instructions](server/STARTUP.md).

The enterprise tests use fresh databases with distinct runtime and migration roles. They exercise independent pools, installation and restart, concurrent retries, two-person approval, passkey verification, limited assistant access, stock, payout and file recovery. The packaged browser test signs in, opens all six tools and a separate trial, and saves a visit using a simulated camera.

Run `npm run test:scale` separately. It builds TypeScript, then runs three load profiles and a [disaster rehearsal](tests/enterprise/disaster.mjs). It needs Docker and local disk space. It runs independently of any existing installation. The tests use temporary directories, generated keys, synthetic records, a local message sink and new PostgreSQL containers with disposable volumes. Avoid running other suites at the same time. Expected failure logs from the disaster drill include `POOL_BUSY` and `nightly_backup_failed`.

After `npm run build:server` you can repeat a single profile with `node tests/enterprise/scale.mjs 2` or `node tests/enterprise/scale.mjs 6`. Append `sustained` for the one-minute workload. Use `node --test tests/enterprise/disaster.mjs` for recovery alone. Review the JSON output for latency against your goals even if the correctness checks pass.

## Coverage

| Area | What the checks exercise |
|---|---|
| Actions | 103 worked examples in the browser and enterprise server. Each of 18 roles checked against 211 actions in both permission engines. |
| Orders | Import and repeat import, interrupted shop orders in two tabs, pickup, delivery, exceptions and a stale edit. |
| Money and stock | Claims, approval by a second person, payout file, supplier order, short delivery and shop acceptance. |
| Field work | Offline reload, photo, counts, replay, route access, photo review and sign-out after leaving. |
| Tracking and links | Limited fields, hidden and missing numbers, expired links, request limits, code lockout and time selection. |
| Assistants | Planning, approval and revocation over the server protocol. Browser integration with a test implementation and with the API absent. |
| Pages | Selected orders, nine runs, 31 rider totals and rates, 28 merchant balances, coverage, purchase selection, case evidence and 64 access reviews. |
| Print and keyboard | Fourteen labels in two thermal formats and on A4, receipt visibility, keyboard controls, a 320 px phone with CPU throttling and a browser accessibility tree. |

## Block 5 results

On 19 December 2026, [31ac81e](https://github.com/tanzir71/inhouse/commit/31ac81ecb3fc575fb1583b11b6f41b6941e8d808) completed the local [load profiles](tests/enterprise/scale.mjs) and [recovery drill](tests/enterprise/disaster.mjs). There was no operator workload, destination or recovery agreement. The local goals were 12 requests per second in simultaneous bursts of 12, p95 at most one second, p99 at most 2.5 seconds, zero unexpected errors, recovery within two minutes and a snapshot less than one minute old at simulated loss. These are rehearsal targets only.

### Load and tuning

The host ran Windows 11, an AMD Ryzen 5 5600G with six cores and 12 threads, 59.9 GiB usable RAM and Node.js 24.23.0. Docker Desktop exposed 12 threads and 29.3 GiB to Linux containers. Each profile used PostgreSQL 17.6 Alpine on a fresh disk-backed volume. Two API processes and two worker processes shared one database and private directory. Each worker had a pool of two and a five-second polling interval. The HTTP client ran on the same host over loopback. PHP was absent from the process path.

Each burst submitted three shop orders, tracked three parcels, opened two cash lists, changed two distinct cash amounts, uploaded one 66,011-byte CSV and read a private CSV back. The sessions represented one shop and one owner. The client measured completion from the planned burst time, including late starts. The two short runs each began with 100 orders, 20 counted cash bags, public tracking and nine signed-in sessions. The minute run began with 200 orders and 20 bags, with one public tracking request and two staff lookups per burst across 11 signed-in sessions. Each profile started with 100 queued notices. The largest database grew from 13,888,659 to 17,042,579 bytes.

| API pool per process | Seconds | Requests | Completed/s | Errors | p50 / p95 / p99 in ms | Max ms | Peak queued per API | Longest acquisition ms |
|---|---:|---:|---:|---:|---|---:|---|---:|
| 2 | 20 | 240 | 11.99 | 0 | 138 / 310 / 534 | 648 | 4 / 4 | 437 |
| 6 | 20 | 240 | 11.99 | 0 | 95 / 189 / 281 | 336 | 1 / 1 | 33 |
| 6 | 60 | 720 | 12.00 | 0 | 141 / 464 / 739 | 1,514 | 1 / 1 | 116 |

All API pools reached their configured limit. Each worker peaked at one connection. Both workers completed four passes in each short profile and 12 in the minute run. All 300 notices reached the local sink with no failures or retries. All profiles reconciled order counts, cash sums and physical files. The minute run ended with 380 orders, 19,012,000 in cash amounts in minor units and 61 uploaded files.

| One-minute profile | Requests | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|
| Order creation | 180 | 241 | 619 | 1,110 |
| Tracking | 180 | 118 | 367 | 538 |
| Cash list | 120 | 111 | 333 | 576 |
| Cash change | 120 | 187 | 489 | 816 |
| Upload | 60 | 80 | 306 | 422 |
| Download | 60 | 44 | 144 | 457 |

**Variation matters.** During tuning the smaller pool refused two of 720 requests with HTTP 503 and reached eight queued acquisitions. Both refusals involved uploads. Increasing to six connections produced zero errors and p95 of 535 ms before the final repeat. An earlier short six-connection run reached p95 of 2,248 ms and p99 of 2,581 ms, missing both local latency goals. The longest operation in that run was order creation. The server default remains 12 connections per process. Measure the actual deployment before sizing pools. These brief runs establish neither a maximum rate nor sustained production performance.

### Pressure and recovery

- The [pressure drill](tests/enterprise/pressure.mjs) held both connections, queued eight requests and rejected the ninth immediately. All eight expired waits returned HTTP 503 with a three-second retry delay. The next request returned 200 after release.
- A Checks upload and import of 10,000 rows took 921 ms. A query read all 10,000 in 63 ms. A table lock held a second query until the ten-second deadline fired at 10,005 ms. The original statement timeout returned and the next query succeeded.
- Two workers and a simulated sender exercised a failure, a delayed retry and an expired claim. All three attempts used the same event ID. The late failure could not replace a successful acknowledgement. A separate notice stopped after five failures. Switching off a callback during its second attempt stopped further retries. The drill advanced due times in the fixture after checking the recorded delays.
- The [backup drill](tests/enterprise/snapshots.mjs) denied a scheduler without permission, then refused an enabled schedule after the authorizing grant ended. Removing a private file prevented both manual and scheduled backups, left no partial copy and set a one-hour retry delay for the schedule. After advancing that deadline, two workers produced one daily copy in 943 ms. Competing manual requests produced one copy and one refusal.
- The final manual snapshot took 793 ms. Its encrypted payload was 7,988,955 bytes. The drill copied the export to separate local storage, retained the master key separately, committed one more order, then removed the entire source database container, volume and private directory. A fresh PostgreSQL installation received the same migrations and a new private directory. An export missing its last file failed before writing to the destination. The complete copy then loaded via the restore CLI in 2,163 ms.
- Recovery took **9.439 seconds** from simulated loss through provisioning, the failed attempt, successful restore, sign-in, authenticated file access and cash lookup. The snapshot request began **876 ms** before simulated loss. The only subsequent order was absent. The timing bounds this specific snapshot’s age. Nightly scheduling alone can expose a day of changes or more if jobs or off-site transfers fail.
- All **101 table counts and 10,615 snapshot rows** matched before credential invalidation. The post-restore counts also matched after deleting the pending credential challenge. The 29-entry activity chain and its digest, nine file hashes, 5,000,000 in parcel cash, 1,000,000 in cash bags and the two ledger balances of +10,000 and −10,000 matched in minor units.
- The restored service rejected the old password, session, link and shop key. The drill inspected revocation of copied passkey, app, assistant, login and tracking credentials. The recovery starter worked once. Both recovery workers ran with no outbound messages. Shared sheets, callbacks and nightly copies stayed off. A previous WhatsApp send required review instead of an automatic SMS fallback, and a pending supplier order was marked unsent.

### Regression and diagnostics

After rebuilding the setup guide and changelog, `npm test` passed **118 tests with no failures or skips** in 335.9 seconds. The run included local TLS client checks, two identical package builds with 252 verified entries, all 19 journeys on each store and the guide checks. The package check had caught a stale guide during editing. Both generated pages were rebuilt before repeating the full suite.

The earlier 15.4-second request had no operation label and its cause remains unknown. Slow request logs now include the fixed route or catalog action, with no inputs or raw paths. The final regression run logged two successful `parcels.add_order` requests at 2,081 and 2,695 ms with no pool waiters at completion. Neither was in the packaged-server test. Monitor order intake on the intended deployment and correlate request IDs with database waits and host utilization.

### Limits and follow-up

No live sender, operator-provided workload, remote backup store, target network or production cutover was involved. The key was available locally, and the PostgreSQL image was already present. Include retrieval, routing, downtime detection, data reconciliation and transfer delays when repeating the drill. Confirm external receiver deduplication with the same event ID. Repeat longer runs under representative data growth, background jobs and peak concurrency before setting a capacity or recovery commitment.

## Block 4 results

On 19 December 2026, [4949c93](https://github.com/tanzir71/inhouse/commit/4949c9352692dcf12b3a36599ed687f11c2e2ee5) passed **117 local tests with no failures or skips** in 450.5 seconds. The run used Node.js 24, Chrome, disposable PostgreSQL databases, synthetic data and all three permission clients. PHP was absent from the process path. One request took 3.15 seconds and completed successfully. Use the workload measurements in block 5 to evaluate performance under load.

[The preview update](https://github.com/tanzir71/inhouse/commit/edd9a7686912aa15d3ca5881b18b9614f828b8c4) corrected an export that wrote standard-resolution WebP files despite a double-resolution browser setting. Verified all 34 desktop previews at 2880 × 1800 and 11 phone previews at 600 × 1240 against the generated site. Four focused tests passed on this update, covering preview dimensions, the website, guide links and the enterprise package.

### Screen review

The scan opened all 129 routes at their reference size and at 1920, 1200, 1024, 768, 390 and 320 pixels. All **903 views** passed the checks for runtime errors, unexpected messages, unnamed controls, page overflow and collapsed content. The Access refusal is intentional. Narrow spreadsheets, rate tables, permission matrices, photo strips and pickers can still scroll within their own region.

The supplied comparison flagged **126 of 128 app designs and all 10 website captures**. The review used the same thresholds after waiting for rendering, fonts and images. The targets are a mean difference no higher than 6, a worst block no higher than 45 and matching page heights. Plan rules and the setup system check were within those limits. Keep the original designs and local side-by-side images out of the public repository.

| Area | Findings and follow-up |
|---|---|
| Parcels and Pay | Fixed the separate cash overview, added pickup, merchant and rider summaries, and improved the file controls. Review row spacing, dispatch layout, statement history and charts. |
| Visits and Plan | Corrected collapsed tables and photo panels. Added leave duration, receiving totals and order progress. Review map labels, chart placement and phone controls with representative records. |
| Checks and Access | Fixed narrow workspaces and keyboard access. Review the case, role and approval panels and retain the existing permission boundaries. |
| Merchant and customer pages | Added compact phone navigation. Batch messages reflect the actual sheet. Keep private tracking details out of the public view. Card heights, selection controls and phone framing differ. |
| Website | Regenerated 45 WebP previews from the demo at double resolution and named the missing table headers. Review image crops, vertical spacing and page lengths with the current release notices. |

Reconcile design differences before release. Some reflect corrected totals, live permissions, unavailable services and the omission of simulated phone status bars. Layout and content differences still require review. A passing browser scan does not establish visual equivalence.

### Accessibility, totals and devices

| Check | Local evidence |
|---|---|
| Accessibility | axe-core 4.14.1 found zero violations in the selected WCAG 2.0 and 2.1 A and AA rules across 258 app views and 28 website views. The scan saved browser accessibility trees. Chrome keyboard tests cover skip navigation, sorting, arrow keys, panel focus, background isolation, Escape and focus return. |
| Spoken output | Synthesized the reference-size text for all 129 routes locally with Windows speech synthesis and no speaker output. Reviewed virtual screen reader output on 12 representative views, including the tool menu, photo capture, order entry and tracking. Recheck heading order and announcements with a real screen reader and operator. |
| Totals and wording | Checked rendered rows and percentages for orders, pickups, riders, merchant volumes, dispatch, reorder, receipts, cash, payroll, payables, coverage, case evidence, decisions, check accuracy and access reviews. Replaced raw delivery states in the cash and hub views. These examples do not cover every dataset or filter combination. |
| Links | Three guides contained 215 links. Chrome opened 80 distinct local destinations including 47 demos at both 390 and 1440 pixels. All seven external destinations returned HTTP 200 with redirects followed on the review date. |
| Phone and camera | Chrome at 320 × 620, 4× CPU slowdown, 150 ms latency and 1.6 Mbps download took 17.2 seconds to reach the first stop on a cold local demo load without HTTP compression. The device reloaded offline, saved a touch delivery and emptied its queue on reconnect. Simulated camera capture and interrupted upload recovery ran against the enterprise server. Recheck the first load on target networks. |
| Passkeys | Chrome used a virtual CTAP2 USB key with user verification to register, sign in and remove a credential with the enterprise verifier and PostgreSQL. The origin and transport were local fixtures. |
| Labels | Fourteen synthetic labels per format, with no clipped labels detected. Chrome generated 14 pages at 100 × 150 mm, 14 at 50 × 30 mm and two A4 pages. Rendering those PDFs at 203 and 300 dpi and independently decoding Code 39 with ZXing recovered all 84 expected IDs across the six runs. |

**Still open** are real phone and camera checks, assistive technology, physical security keys, printed labels and scanner tests. Check safe areas, network loss, printer margins and barcode readability on the target equipment. Retain the visual findings and repeat checks on the release candidate. These results do not change any release or Access readiness flags.

## Block 3 results

On 19 December 2026, [d7a08b5](https://github.com/tanzir71/inhouse/commit/d7a08b5334b07ba5db8069a8c3bedd6bc95e9d5d) passed **19 journeys on each store**. The full local suite reported **107 passing tests**, with no failures or skips. This includes the two journey groups and their 38 individual results. The suite took 11 minutes 45 seconds, including 52 seconds for the demo journeys and 6 minutes 11 seconds for the PostgreSQL journeys. The run used Windows, Chrome, Node.js 24.23.0, PostgreSQL 17.6 and both optional clients. PHP was absent from the test path.

Run `npm run test:journeys` to rebuild both applications and repeat the [journeys](tests/pages/journeys.mjs). To investigate a failure, set `INHOUSE_STORE` to `demo` or `postgres` and `INHOUSE_JOURNEYS` to a comma-separated list of row numbers. Clear both variables for the full run.

| # | Journey | Browser demo | PostgreSQL | What the test verified |
|---|---|---|---|---|
| 1 | File to door | Pass | Pass | Read a quoted address, imported 58 of 64 rows, added none on replay and opened a sent run from the rider link. |
| 2 | A shop’s morning | Pass | Pass | Of 24 rows, 21 were placed, two needed correction and one was a duplicate. Generated 21 labels, booked collection and repeated the import without new orders. |
| 3 | A dropped line | Pass | Pass | Two tabs resumed after 14 orders. One added seven and the other added none. All 21 references were unique. |
| 4 | Follow many | Pass | Pass | Preserved input order for 13 matches, named the missing number and copied five distinct links. |
| 5 | Eight problems | Pass | Pass | Previewed costs for three answers, then accepted a fourth from the customer link. Four stayed open. |
| 6 | A handover | Pass | Pass | Eight scans left one of nine parcels unresolved. Naming the parcel closed the handover and left that order with the shop. |
| 7 | A customer | Pass | Pass | Compared public number and shop reference, opened with a code, changed the day and reassigned the run. Checked both logos, visible fields, notices, the return period and callback history. PostgreSQL blocked access after shop closure. |
| 8 | Rider evening | Pass | Pass | Delivered one, failed one and saved two offline. Each version advanced once after reconnection. |
| 9 | Cash | Pass | Pass | Excluded prepaid cash, reconciled a missing note, checked the log, restricted delivery proof to code access, received a return and paid the undisputed balance. |
| 10 | Two at one desk | Pass | Pass | Detected a stale edit on TC-60481 and retained the first address and second note. |
| 11 | A statement | Pass | Pass | Mapped both files, found 42 gaps worth 17,827 minor units and replayed one claim without duplication. |
| 12 | Pay the riders | Pass | Pass | Refused Farah’s self-approval, accepted Peter’s approval and exported payments. A departing rider’s final pay stayed open until the transfer arrived. |
| 13 | A missed area | Pass | Pass | Sent two routes for Minglanilla and compared both stop lists with the selected missed shops. |
| 14 | A visit | Pass | Pass | Published new steps during offline capture. Retried an interrupted upload and a lost acknowledgement on PostgreSQL. Synced one photo with a count of 15, rejected a conflicting submission and reviewed the saved count. |
| 15 | Low stock to delivered | Pass | Pass | Sent a reorder, photographed a short delivery, excluded damage and a rejected line, replayed receipt and reconciled a blind recount. PostgreSQL denied a modified receipt file. |
| 16 | A shop says yes | Pass | Pass | Changed 11 units to 10 on each of three links. Delivery, cancellation and return cleared the balances and left nine of ten cases in stock. |
| 17 | A case | Pass | Pass | Located the case, sent a private question, accepted one response and held part of the correct rider payment once before deciding. |
| 18 | Someone leaves | Pass | Pass | Removed a shop accounts clerk. Revoked the staff session, route link and assistant grant, transferred the ticket and route, then recorded final pay once. |
| 19 | First day | Pass | Pass | Opened each of the six tools empty, loaded examples, returned and verified the empty view. |

### Scope of the evidence

Playwright uses real browser contexts. The tests drive screens for actions such as copying links, offline work and clearing examples. They also call the initialized browser client’s `act` function to submit actions and inspect results. Only the test browser exposes that reference. The private run uses the compiled API, worker and disposable PostgreSQL databases. The first-day trial has a separate empty installation. PostgreSQL audit integrity is checked at the end.

Fixtures supply synthetic people, prior work, accounts, elapsed review windows, a camera stream and locations. The demo shows sample callback history. The private worker sends signed events to a local test receiver, with simulated DNS, success, retry, expiry and cancellation. Payout files and transfer states are local. No payments, customer messages or callbacks went to outside recipients.

Some local requests took several seconds during concurrent test runs with high host CPU use. One successful request took 15.9 seconds during targeted reruns. The combined suite logged 11 slow requests, with the longest taking 10.7 seconds. These timings do not establish capacity. See [Block 5](#block-5-results) for isolated measurements. Missing coordinate pairs contribute no mileage. Check depot and delivery pins before relying on distance-based pay.

### Fixes made during the journeys

- Fixed courier-number lookup when no shop reference matched, and counted named exceptions when closing a handover.
- Kept staff sessions intact when opening links. Preserved delivery photos for code holders and excluded advance payments from rider cash.
- Initialized purchase history and allocation groups before adding products. Stopped allocation once every request was filled. Excluded legs with missing coordinates from calculated distance.
- Kept the demo’s route and visit assignments together when someone leaves. Refused a second reply through the same case link.

## Block 2 results

On 19 December 2026, [d8e9a2c](https://github.com/tanzir71/inhouse/commit/d8e9a2c2af85a528f20179b6853c91e06287e022) passed **67 tests with no failures or skips**. The run used synthetic records on Windows, Node.js 24.23.0, npm 11.6.2, Chrome 159.0.8154.108, Python 3.13.17, OpenSSL 3.5.8 and disposable PostgreSQL 17.6 Alpine containers on loopback. The suite took 271.8 seconds and ran with `CHECK_CLIENTS=1` and PHP absent from the process path.

| Check | Observed result |
|---|---|
| Build and restart | The TypeScript service compiled. Two local archive builds produced SHA-256 `93878b87c78a3c468214f3558f2aeb17a7b70bc39ed19cbdcddf50de8ee38aa8`. All 252 manifest entries matched in the Linux image built from the ZIP. The manifest excluded the startup prototype and handover. The packaged service kept its owner after restart. Its Linux image ran on Node.js 24.24.0, listed eight setup choices and had no PHP executable or application PHP files. |
| [PostgreSQL migrations](tests/enterprise/upgrades.mjs) | Fresh setup applied 001–006 once and the second pass applied nothing. Separate installations at 001 and 005 retained an order, a shop request and a queued job. A deliberately failed migration rolled back the pending batch. Retrying through 006 produced the fresh schema, indexes, constraints and migration checksums. A new pool read the order through `act`, confirmed both backfills and verified the audit log. |
| [Rules](tests/enterprise/contracts.mjs) and [grants](tests/enterprise/permissions.mjs) | All 103 examples matched in both engines. All 3,798 role/action decisions per engine matched the contract, with zero differences. The installed PostgreSQL grants also matched. Expired grants retained only public actions. Checks covered other companies, hubs, runs, routes and records. |
| [Private pages](tests/pages/private.mjs) | An owner opened all six tools. A field worker received refusals on orders, pay runs, stock, Checks files and Access people. The browser and API omitted protected records. |
| [Concurrent changes and approvals](tests/enterprise/journey.mjs) | Two pools produced one winning edit, one successful approval and one delivery for a repeated request. A write queued behind staff removal lost access and the pending request was withdrawn. A changed stop invalidated dispatch approval. |
| Sign-in and tracking | Checked shared-device expiry, passkey verification, origin, replay, counter and revocation with synthetic assertions. Contact changes retired earlier links and codes. The 20th missed lookup exhausted the visitor allowance across both pools. Another visitor still saw the allowed fields. Number and link responses omitted proof. |
| Assistants and clients | MCP and CLI results hid private order details. Checked disallowed and stopped keys. The Node and Python clients passed enforcement, observation and revocation over local TLS. The browser tool test used a simulated registration API, takeover and fallback without the API. |
| Checks and recovery | Ignored columns before and between visible columns stayed out of evidence. Both stores agreed on labels and amounts. An isolated restore retained balances, file hashes and audit history. Old credentials failed and the fresh owner starter worked once. |

The packaged server logged one successful HTTP request taking 15.4 seconds. The log did not identify the route. See [Block 5](#block-5-results) for the follow-up and the limits of attributing this event.

### Differences fixed since [4466839](https://github.com/tanzir71/inhouse/commit/446683949de30b2bb9a726247867a07892b3a0f6)

- The demo assigned a Kasarani rider already on another run to Kilimani run R-119. Dispatch now uses an available Kilimani rider. The confirmation renders the actual currency on each line. The desktop rerun issued all three rider links. A separate browser upgrade using the previous revision’s cached data preserved a 58-order import and dispatched all three runs.
- PostgreSQL rejected an approval after a stop changed. The demo had allowed the same change. It now checks the run and stop versions for both parties and requires a new review. The [regression test](tests/actions/demo.test.mjs) changes the last stop on the third run and verifies that none are sent until the new request is approved.

## Block 1 handoff

The isolated system check evaluated 41 items. Three require deployment evidence in this fixture. The source checkout has no release hashes, the temporary directory does not meet the private storage check and the sender only records synthetic messages locally. Keep those items open on the target installation.

| Follow-up | Remaining evidence |
|---|---|
| Journeys | See the [Block 3 results](#block-3-results) for the local checks. Repeat approval, cross-account access and retry checks through deployed clients on the release candidate. |
| Screens and devices | See [Block 4](#block-4-results). Repeat the review on the release candidate and complete the hardware checks. |
| Scale and recovery | See the [Block 5 results](#block-5-results). Repeat the workload and recovery checks against the operator’s targets and actual storage, network and sender. |
| Release review | Repeat the complete plan on the candidate. Check real sender delivery, HTTPS, private storage, package integrity and the independent Access review. |

External delivery can remain uncertain after a lost acknowledgement. Verify receiver deduplication using the same event ID. Measure recovery and capacity on the intended infrastructure before relying on the results. Keep live sender delivery, physical device checks and independent Access review open until there is evidence.

## Additional acceptance work for the feature pass

The first four groups passed locally in [Block 3](#block-3-results). Repeat them on the release candidate using synthetic records and separate databases. Local guide checks are recorded in [Block 4](#block-4-results). Two-worker backup and disaster recovery are recorded in [Block 5](#block-5-results).

- Change courier and merchant marks, displayed fields, notices and return periods. Check order references, code-only proof, callback history and all retry states.
- Collect an advance payment, reschedule to another day, reassign the run, count cash independently and reconcile a difference. Follow a return through receipt, a disputed statement line, a reply and payout of the remainder.
- Publish steps while a visit is offline, review conflicting submissions and complete a blind recount. Receive a short supplier delivery with damage, a photo and a rejected line. Follow a shop order through dispatch, delivery, cancellation and undelivered return in separate runs.
- Follow a private case response to the correct hold. Close a departing person's access and inspect the work transfer. Settle outstanding work before recording final pay.
- Exercise nightly scheduling with two workers, failed and revoked scheduling access, manual backup, separate restore and recovery without the original service. Try every guide entry point on phone and desktop.

## Inspect the screens

```sh
node tools/build.mjs
node tests/pages/screens.mjs
node tests/pages/accessibility.mjs
node tests/pages/accessibility.mjs --site
node tests/pages/slow-phone.mjs
```

The default scan opens 129 routes, including the menu, at their reference sizes. Set `WIDTHS=1920,1200,1024,768,390,320` for all 774 combinations. Pass individual route names after the script to limit a run. Inspect the reports in `shots/` for errors, unnamed controls, horizontal overflow and unexpected messages. The refusal screen is intentional. A successful scan cannot prove correct positioning or screen reader output.

The website test checks the navigation, tool previews, catalogue and narrow layouts. In Block 4, Lighthouse 13.9.0 measured 107,040 bytes on the locally served, gzip-compressed homepage. In the final local run all four Lighthouse categories scored 100 on mobile and desktop. Largest contentful paint was 1.23 seconds on mobile and 0.33 seconds on desktop. An earlier mobile run scored 99 for performance. Cache policy and render-blocking resource diagnostics remain worth checking on the deployment. These timings apply to the website homepage. The demo loads additional data.

The accessibility script defaults to reference size and 320 pixels. The same `WIDTHS` setting overrides those sizes. Do not combine a build with a scan of the same output directory. Set `LABEL_PDFS` to an existing output directory to save the label PDFs during the browser tests.

## Before a production release

- Review the remaining differences in the screen comparisons. Check wrapping, row positions and keyboard focus against each design. Check real screen reader output, phone camera use, weak connections and physical label printers.
- Repeat the critical journeys and cross-account permission tests on an isolated deployment. The local suite combines browser, action and server checks. It covers both stores using selected screen interactions and direct browser actions. Review fields, layout and physical devices separately.
- Configure the intended HTTPS address and sender. Run [System check](SYSTEM-CHECK.md), confirm private files stay private, change the starter password, configure a second approver and verify a restore from separate storage.
- Agree on peak traffic, user concurrency, response times, error budget, maximum data loss and time to restore. Rehearse at representative volumes with the intended backup retention and transfer policy. Include loss of the service and local storage, key retrieval, recovery from off-site media, credential checks and actual routing cutover.
- Check supported security keys on real devices. Have Access reviewed independently before changing its status. See [decisions](DECISIONS.md) for implementation choices and open issues.
