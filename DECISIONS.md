# Decisions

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
