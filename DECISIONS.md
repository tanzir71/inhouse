# Decisions

## Main deployment

TypeScript on Node.js LTS and PostgreSQL are the primary server stack. Some organizations exclude PHP from their environments. Keep the main server, jobs, CLI, packaging, recovery and verification independent of PHP. The original PHP/SQLite development build is a separate option for small startups at a later date. Its verification results do not establish readiness for enterprise deployments.

The migration is complete. Preserve approvals, action names, the company boundary, operator tasks and static demo. Document measured capacity and remaining limitations before making deployment claims.

## Delivery order

Build the full version 1 scope before hardening and testing. The [feature handover](BUILD.md) records the current implementation. Prior verification results apply to the revisions on which they ran. Keep pilot and release decisions separate.

## Block 1 hardening

Recheck staff and delegated permissions when changing data. A temporary grant cannot be passed on. Keep approval scope tied to the versions of all reviewed records. Replacing a recipient phone number ends prior customer links and proof codes. Keep review access to evidence separate from permission to attach it elsewhere.

A phone retains the original request and uploaded photo references until the server acknowledges the job or saves it for conflict review. A worker checks that a code is current before sending it. A superseded or expired code is retired. HTTP delivery uses a stable event ID so a receiver can recognise repeated events after uncertain network outcomes.

Restore to an isolated destination with prior credentials invalidated, a new one-time owner password in private storage and outbound work stopped. Keep the worker off until the operator reviews the restored installation. See [operator instructions](SETUP.md#worker-and-api-diagnostics) and [pending verification](TESTING.md#block-1-handoff).

## Shop and courier identity

Use the existing shop page permission for shop identity and the courier's merchant management permission for the new `parcels.set_courier_page` action. Display only marks attached to a currently published page. The shop contact is a separate public number. Preserve an independent courier notice when a run leaves. The shop's return period defaults to seven days, measured from delivery. Example callback outcomes stay in the browser.

## Delivery and settlement

A failed delivery can return to the hub for another attempt. Once a delivery has completed, a later buyer return needs the shop's decision. Staff record receipt against that request, preserving the original delivery and cash. Use the request as a separate fee source. Charge the third attempt once when actually counted. Exclude a questioned source from new pay runs while accounts prepares an answer. Existing payment records retain their original sources.

## Dispatch, receiving and pay

Plan one hub and day at a time. A new plan replaces the unsent runs for that hub and day. Open problems wait for an answer. Show the next noon or 8 pm deadline in company time. In the fixed-clock demo a person may try a future run immediately. On the server, issue the 12-hour rider link on the delivery day. A payment the courier has confirmed in advance contributes to the shop's collections and leaves nothing for the rider to take.

Record counted, damaged and rejected goods separately. Only accepted quantities increase stock and the amount owed to a supplier. Cancelling an internal order or receiving an undelivered return reverses its inventory and shop balance. Keep later returns from completed deliveries distinct.

An owner reviews conflicting phone submissions against the original record. Save the decision and preserve both versions. The cash settlement and final pay controls record external references. They do not initiate transfers. A case decision leaves release of a hold to an eligible second person.

## Backups and recovery

Owners can opt into an encrypted copy on the worker's first pass each company day. Use the current permissions of the person scheduling it. Reopen the copy, count the rows and read each file before listing it. Keep old copies for the operator to manage. Before restoring from the page, take a fresh copy, then restore into a separate empty installation. Keep the active service in place. The demo keeps a separate local copy of sample records and excludes uploaded files and credentials.

Each backup needs a writable action and a separate consistent read. Only one snapshot may run at a time in an installation, including the backup probe in System check. A competing request gets an immediate refusal so it can release its connection. Progress checks keep active snapshots alive without extending the timeout for stalled transactions.

Recovery verifies the complete copy before opening the destination for writes, then verifies it again while loading. A late delivery acknowledgement could be lost with the original service. Leave uncertain customer messages for review, stop pending callbacks and mark outstanding supplier sends for reconciliation. Resume external work only after checking what recipients actually received.

## Initial build

- Publish work directly on main in visitor-first increments. At the owner's request, testing and verification gates run after the full implementation, before release. Existing contracts remain in effect.
- Use the temporary project name Inhouse. Point contact links to https://tanziro.com.
- Paid help, passkeys and browser trial features stay off until enabled. Access needs outside review before being presented as ready.
- The example statement supplies four numeric or identifying fields per row. They do not distinguish two different weight charges, a missing payout from a returned parcel, or a different city. Keep the extra example shipment facts in contracts/rules.json and supply them to the rule for that sample only. A real match uses the uploaded facts.
- The website shows a release status on each tool and uses the supplied screen crops until the implemented demo can supply new pictures. It omits sign-in options and languages that are unavailable in the first version.
- The Orders design counts 267 rows but its eight status figures total 307. Preserve the 267 records and calculate the current stage counts from those records. Several designs also show different times in the same delivery day. The live record takes precedence once someone changes it.
- Add parcels.list_runs to the rider link permissions so a phone can read the assigned stops before going offline. Limit the response to the single run on that link. Keep the existing write permissions.
- A customer with just a link does not have a parcel number to pass into parcels.track. Add parcels.open_tracking_link to resolve only the parcel represented by the link.

A pickup scan uses the existing parcels.scan permission and a new optional pickup id. Only the courier records scans. The merchant confirms a count separately. The shop statement shows the supplied weekly totals and identifies its smaller list as recent parcels. The 24-row example uses the amounts and fields from the supplied business examples and the recipients, items and streets from the sheet design. Direct previews of partial and complete placement use isolated copies of the demo so opening a preview never places orders in the visitor’s normal workspace.

Each installed SQLite database holds one company. The three-company switcher belongs to the browser demo. Install the supplied relational schema first, then apply server/lib/extensions.sql for additional fields and lookup indexes. Permission checks use the account, the current grant and a record filter. Log snapshots and stored replies use authenticated encryption. Public links are looked up by hash.

Added parcels.send_bag and parcels.set_shop_sheet. The original actions could receive a bag and issue a key, but could not register the departing bag or save a shared sheet URL. Both use the existing role permissions. A scheduled worker handles notices, shared CSV imports, missed delivery reminders and signed callbacks. Only the person who owns the shop can set up a sheet. The server retrieves it by HTTPS and rejects redirects.

The statement examples contain 20 gaps totalling PKR 12,800. The demo fills in the rest of the 1,204 orders, including 22 more gaps worth PKR 5,027. It includes a separate claimed copy for trying the answers. The browser demo retains personal statement files and all results from them only in the current tab's memory. Persistent demo records use the supplied example and generated rows.

The pay examples give 22 rider lines. The two riders in the holds table have their full payments held. Nine more example riders fill the remaining 893 parcels and 2,865 km. The design totals for parcel counts, rider rates, fuel, bonuses, outstanding cash and final pay cannot all hold together. The extra rows prioritize the final pay and the actual per-rider arithmetic. Cash still held is calculated from those lines. The weekly summary and the individual parcel examples represent different weeks.

Pay adds adjust_line, mark_run, payout_columns and answer_question under the existing change and export permissions. A payout file is available only to a person on the page. A hold goes through release_line for an independent decision. Returns that posted a ledger entry need a new correcting entry. The generic undo action cannot remove either one.

Visits adds list_routes to visit links so the phone can cache only its assigned route. A phone sends a reviewable count with its visit. A supervisor accepts or changes the count separately. Draft steps accept a name and kind. Changing a route accepts a name and area to make the first one. The Cebu example models the 2,386 scheduled shops in the supplied week. It leaves the unlisted shops outside this week out of the directory. Each visit has its own state. The person on the Minglanilla phone route is Jomar Reyes in the team list.

The route map uses a small local Web Mercator renderer with drag, zoom, fit and numbered stops. The server allows tiles only from the HTTPS host chosen by the owner through access.set_map and displays the supplied credit. With no tile service it uses a plain background. The demo uses the supplied drawings.

Plan adds read actions for the shop and count links, along with save_item, set_stock and set_sales for opening files. A purchase draft accepts a list of selected items. Supplier updates take an optional existing ID. Each supplier is sent separately so only the amount on that order governs approval. The editable example for receiving is a separate earlier order. The sample shop order includes a coffee discount. The weekly reorder example uses a six-day review interval for coffee and seven days for the other three selected items to match the supplied quantities. The demo uses the products listed in the source tables.

Plan also adds import_shop_orders for earlier purchases and credit limits, with approval. It records one historic order per shop per day. These records contribute to the next suggestion without posting stock or cash. Accepted deliveries use an internal merchant, with a provisional 1 kg weight for the hub to check. The sales balance clears at delivery and is excluded from courier merchant payouts.

Checks adds open_question for a reply link. Uploaded sheets are projected onto named fields. The file needs a subject and day, with optional ref, amount, place, status, distance and accuracy. Blank or unknown columns are excluded. For a longer trial period each group shows its busiest matching window. The demo includes the eight supplied deliveries and synthetic readings to complete the four example riders. Other scheduled examples with no runnable steps retain their historical reports. The editor starts a separate draft for any change. Trial runs do not notify anyone. Demo file fields stay in the current browser until reset.

Access adds list_limits and an optional target for reviews by role or place. The demo uses the supplied team and supplemental staff to illustrate a quarterly review. Only owners can publish staff roles. The assistant example asks to send a run, since the contract prevents an assistant from changing roles. The three Access clients use separate app keys created by connect_app, shown in list_apps and ended with stop_app. The api/can endpoint can only return a decision. It checks an existing Inhouse action and does not execute it. The rights to issue a key and approve requests are reserved for people.

The server checks role drafts before saving and repeats those checks at publication. Access reviews can cover everyone, a role or a place. The scheduled worker starts a review every 90 days. A role or approval threshold can be undone for seven days when nothing later depends on the change.

Passkeys are off by default pending verification. The implementation follows the registration and authentication procedures in [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/). It supports discoverable ES256 credentials with user verification and none attestation. Only the origin in the configured HTTPS public address is accepted. A restore disables existing credentials and discards challenges.

The MCP endpoint supports 2026-07-28 and 2025-11-25. The CLI uses the same authenticated calls. The browser tries window.toolManager and document.modelContext. Assistant keys are separate from site and sheet keys. The optional assistant flag on parcels.make_shop_key gives the issuing shop owner a 90-day key. The only shop write it can propose is a batch of orders. The new parcels.answer_shop_request lets that owner confirm the proposed batch within 15 minutes. The current price and accepted rows must still match. Staff approval requests require a different authorized person.

A private installation includes a trial under trial/ with synthetic examples and separate browser storage. Its demo data never populates the business database. The owner's Log shows conflicts received from offline work. An owner makes the correction in the relevant tool, then records what happened with access.resolve_conflict. The phone clears the queued item only after the server acknowledges storage of both versions.

The sample stock write-off opens as Rosa, the distributor owner. The warehouse role in the picture cannot remove stock or see the second depot. The example preserves the permission boundary. A stopped historical check opens the replacement rule editor because there is no executable source for the old field in the supplied history.

The website now uses double-resolution captures of the running demo. The assistant walkthrough links to the interactive planner. Browser registration was exercised with a test implementation and the PHP protocol with a local client. The public demo runs in the visitor's browser and has no hosted MCP service.

## Verification and remaining work

A visit records the count typed by the worker. If a reviewer replaces that count with the photo marks, rack and rival marks are excluded. The three areas on the first shop photo were identified by hand for the example. No image recognition runs on the visitor's device.

The demo keeps working controls, current totals and permission checks even when the reference picture shows a different number or a different role. It leaves out simulated phone status bars. Screen comparisons still flag differences in spacing, row content, mobile controls and page length. Several website sections depend on which features are verified. Keep the site at demo status while these differences and the [remaining checks](TESTING.md) are open.

A shop order can show progress without inventing a delivery time or assigning a driver. Use sheet and photo data from the demo for the website. Keep the supplied design captures private. On a narrow screen, stack persistent details below the list and move keyboard focus into a dismissible panel while it covers the list.

Local PHP verification uses SQLite and a file sender. Testing has covered locally generated passkey assertions, a simulated camera, browser print output and throttled Chrome. Real phone, reader, printer and authenticator checks, an independent Access review, an HTTPS host and a real messaging service remain outstanding. A private development archive is built locally. No production release has been published.

## Enterprise implementation

The private API and worker share PostgreSQL and a private file directory. The Node.js service validates the existing action contracts and imports the same deterministic calculations as the browser. PostgreSQL transactions cover business writes, approvals, the audit chain and replay receipts. Transaction-scoped locks coordinate duplicate requests across processes. The deployment uses separate schema and runtime roles. The public static site has no database connection.

The PostgreSQL installer creates a new workspace. No customer data migration or automatic import of prototype databases is included. The startup prototype remains separate. Production rollout, workload-specific capacity validation, live sender checks and independent security review remain open.
