# Verification

**Follow the [six 24-hour blocks](BUILD.md#remaining-work-in-24-hour-blocks).** Finish any missing features first. Block 1 covers hardening. Use blocks 2–5 for the foundations, journeys, screens, devices, load and recovery. Repeat the full plan against the release candidate in block 6. Record the revision, environment, results, fixes and pending checks for each block.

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

## Additional acceptance work for the feature pass

These scenarios still need coverage and execution. Use synthetic records and separate databases.

- Apply migrations 002–005 on an existing installation and migrate an empty database. Exercise the new actions in the browser and server permission matrices.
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
