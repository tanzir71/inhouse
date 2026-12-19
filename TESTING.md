# Verification

**[Block 2 passed locally](#block-2-results).** Use the [schedule](BUILD.md#remaining-work-in-24-hour-blocks) to continue with all 19 journeys on each store. Record results separately for each journey. Repeat the full plan against the release candidate in block 6.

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

The packaged server logged one successful HTTP request taking 15.4 seconds. The log did not identify the route. Investigate it under the measured workload in block 5 before drawing conclusions about latency.

### Differences fixed since [4466839](https://github.com/tanzir71/inhouse/commit/446683949de30b2bb9a726247867a07892b3a0f6)

- The demo assigned a Kasarani rider already on another run to Kilimani run R-119. Dispatch now uses an available Kilimani rider. The confirmation renders the actual currency on each line. The desktop rerun issued all three rider links. A separate browser upgrade using the previous revision’s cached data preserved a 58-order import and dispatched all three runs.
- PostgreSQL rejected an approval after a stop changed. The demo had allowed the same change. It now checks the run and stop versions for both parties and requires a new review. The [regression test](tests/actions/demo.test.mjs) changes the last stop on the third run and verifies that none are sent until the new request is approved.

## Block 1 handoff

The isolated system check evaluated 41 items. Three require deployment evidence in this fixture. The source checkout has no release hashes, the temporary directory does not meet the private storage check and the sender only records synthetic messages locally. Keep those items open on the target installation.

| Follow-up | Remaining evidence |
|---|---|
| Journeys | Check limited grants, departures from shops, handover of work and approval logs across interfaces. Check code-only proof, closed shops, reviewer versus uploader access, changed files and CSV quoting. Interrupt upload and acknowledgement separately. Repeat from two tabs and independent pools, then compare cash, stock and audit history. |
| Screens and devices | Compare the supplied designs, actual device sign-in and passkeys, camera capture, printing and accessibility. |
| Scale and recovery | Measure large Checks imports and the ten-second query limit. Exercise pool pressure, expired worker claims, sender failures, delayed retries, callback shutdown during retry, and scheduled backups. Recover without the original service and confirm the copy cannot send queued work. |
| Release review | Repeat the complete plan on the candidate. Check real sender delivery, HTTPS, private storage, package integrity and the independent Access review. |

External delivery can remain uncertain after a lost acknowledgement. Verify receiver deduplication using the same event ID. Measure recovery and capacity against the intended environment in block 5. Keep live sender delivery, physical device checks and independent Access review open until there is evidence.

## Additional acceptance work for the feature pass

These scenarios still need coverage and execution. Use synthetic records and separate databases.

- Change courier and merchant marks, displayed fields, notices and return periods. Check order references, code-only proof, callback history and all retry states.
- Collect an advance payment, reschedule to another day, reassign the run, count cash independently and reconcile a difference. Follow a return through receipt, a disputed statement line, a reply and payout of the remainder.
- Publish steps while a visit is offline, review conflicting submissions and complete a blind recount. Receive a short supplier delivery with damage, a photo and a rejected line. Follow a shop order through dispatch, delivery, cancellation and undelivered return in separate runs.
- Follow a private case response to the correct hold. Close a departing person's access and inspect the work transfer. Settle outstanding work before recording final pay.
- Exercise nightly scheduling with two workers, failed and revoked scheduling access, manual backup, separate restore and recovery without the original service. Try every guide entry point on phone and desktop.

## Inspect the screens

```sh
node tests/pages/screens.mjs
```

The default scan opens 129 routes, including the menu, at their reference sizes. Set `WIDTHS=1920,1200,1024,768,390,320` for all 774 combinations. Pass individual route names after the script to limit a run. Inspect the reports in `shots/` for errors, unnamed controls, horizontal overflow and unexpected messages. The refusal screen is intentional. A successful scan cannot prove correct positioning or screen reader output.

The website test checks the navigation, tool previews, catalogue and narrow layouts. On the published homepage one Lighthouse run measured about 108 KB transferred at startup, 99 mobile performance and 100 desktop performance. Accessibility, best practices and SEO each scored 100 on both runs. These figures vary with the browser and connection.

## Before a production release

- Review the remaining differences in the screen comparisons. Check wrapping, row positions and keyboard focus against each design. Check real screen reader output, phone camera use, weak connections and physical label printers.
- Repeat the critical journeys and cross-account permission tests on an isolated deployment. The local suite combines browser, action and server checks. It does not repeat every journey through both browser backends or test every field on every screen.
- Configure the intended HTTPS address and sender. Run [System check](SYSTEM-CHECK.md), confirm private files stay private, change the starter password, configure a second approver and verify a restore from separate storage.
- Check supported security keys on real devices. Have Access reviewed independently before changing its status. See [decisions](DECISIONS.md) for implementation choices and open issues.
