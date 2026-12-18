# Verification

The public site runs the browser demo with made-up data. The private server is a separate development build. These checks cover a local installation. They do not certify a particular hosting account or device.

## Run the suite

Use a development checkout with Node.js, npm and the PHP CLI. Verification used Node.js 24, PHP 8.2 and Chrome. Enable PDO SQLite, Sodium, Fileinfo, GD, cURL, OpenSSL and Zip in the PHP CLI. The tests use local processes, temporary folders and loopback ports. They never need customer data.

```sh
npm ci
npx playwright install chromium
node tools/build.mjs --check
node --test tests/
```

Set `CHROME` to an existing Chrome executable to use that installation instead of downloading Chromium. Set `PHPRC` if the CLI needs a particular php.ini. To include the three permission clients, set `CHECK_CLIENTS=1` and provide Python 3 and the OpenSSL command. The optional variables `PYTHON` and `OPENSSL_CLI` point to their executables. This check uses a temporary certificate for a local server and does not change system trust.

The package test builds the trial archive twice, checks the archive and each file, and unpacks it in a temporary directory. It starts a PHP server, changes the initial password, opens all six tools, checks private paths, switches to the trial and back, and sends a visit photo from a simulated camera. A separate database test restores a backup and compares table counts.

## Coverage

| Area | What the checks exercise |
|---|---|
| Actions | 103 worked examples in both languages. Each of 18 roles checked against 204 actions in both permission engines. |
| Orders | Import and repeat import, interrupted shop orders in two tabs, pickup, delivery, exceptions and a stale edit. |
| Money and stock | Claims, approval by a second person, payout file, supplier order, short delivery and shop acceptance. |
| Field work | Offline reload, photo, counts, replay, route access, photo review and sign-out after leaving. |
| Tracking and links | Limited fields, hidden and missing numbers, expired links, request limits, code lockout and time selection. |
| Assistants | Planning, approval and revocation over the server protocol. Browser integration with a test implementation and with the API absent. |
| Pages | Selected orders, nine runs, 31 rider totals and rates, 28 merchant balances, coverage, purchase selection, case evidence and 64 access reviews. |
| Print and keyboard | Fourteen labels in two thermal formats and on A4, receipt visibility, keyboard controls, a 320 px phone with CPU throttling and a browser accessibility tree. |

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
