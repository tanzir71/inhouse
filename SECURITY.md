# Security

This project is in development. Keep real customer records, account numbers and access keys out of the public demo. Use the example data until a verified release is available.

## Reporting a problem

Contact Tanzir privately through [tanziro.com](https://tanziro.com). Include the version, the steps with made-up data and what you expected to happen. Keep credentials, personal information and private reports out of public issues.

## Intended boundaries

The browser demo runs on made-up data. A self-hosted installation must check access on the server for each action and file. Route requests through the application listener behind a trusted HTTPS proxy. Block direct access to the project directory. Keep the database, backups and keys private. A public parcel number may show only a place, area and day.

A signed-in shop must never be able to tell whether another shop has a particular order. A person who prepares a payout cannot approve it. These requirements are part of the release checks.

## Private deployments

Keep schema ownership separate from the application role. Distribute signed-off builds and lockfiles through a trusted channel. Check runtime, dependency and image advisories, schedule updates, and rehearse recovery before rollout. Limit outbound connections at the network boundary. The [installation guide](SETUP.md) describes roles, proxy settings, key custody and recovery drills. No stack choice removes the need for security review.
