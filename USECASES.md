# Choose a starting setup

Select a preset during installation or add the indicated flag to the install command. Each file in contracts/setups defines the tools, menu labels, visit steps and initial rule. Access is always included. Review the working terms, local rates, limits and steps with the owner before use. These presets do not certify an organisation’s procedures.

## Courier with a few hubs

Use `--setup=courier` for parcels, pay, checks, access. No rider leaves holding over KES 60,000.

- Orders from 84 merchants (parcels)
- Sorted and on the road (parcels)
- Cash counted at the hub (parcels)
- Merchants paid, sums shown (pay)
- Odd deliveries looked at (checks)

## Distributor to small shops

Use `--setup=distributor` for plan, visits, parcels, pay, access. No new order while over the limit.

- Suggested order for each shop (plan)
- Rep checks the shelf (visits)
- Van leaves with the load (parcels)
- Paid or put on credit (parcels)
- Van and books agree (pay)

## Online seller using couriers

Use `--setup=online-seller` for pay, plan, access. Chase anything unpaid after 10 days.

- Sees what will run out (plan)
- Statement arrives (pay)
- 42 orders don’t add up (pay)
- Claim sent with proof (pay)
- Buys with the money back (plan)

## Pharmacy group

Use `--setup=pharmacy` for plan, parcels, access. Essentials stay above 21 days.

- Expiry and days left (plan)
- Move between branches (plan)
- Cold box goes out (parcels)
- ID checked at the door (parcels)
- Two people sign (access)

## Solar and appliance service

Use `--setup=service` for visits, pay, plan, access. No photo, not finished.

- Route for the day (visits)
- Reading, clean, photo (visits)
- Parts taken from the van (plan)
- Customer’s month settled (pay)
- Next visit booked (visits)

## Farm collection and processing

Use `--setup=farm` for parcels, pay, visits, access. Flag a gap over 3%.

- Adviser sees the crop (visits)
- Crates weighed at the gate (parcels)
- Weighed again at the plant (parcels)
- Price by grade (pay)
- Farmer paid by phone (pay)

## Agent and wallet network

Use `--setup=wallet` for visits, checks, pay, access. Call back one visit in twenty.

- Agent visited and verified (visits)
- Agent gets a limit (access)
- Commission worked out (pay)
- Split payments flagged (checks)
- Someone goes to look (visits)

## Aid and health programme

Use `--setup=aid` for plan, parcels, visits, checks, access. Nobody is removed by a rule.

- Stock by health post (plan)
- Boxes sent and signed for (parcels)
- Fridge and shelf checked (visits)
- Doubles looked at, gently (checks)
- Funders see totals only (access)
