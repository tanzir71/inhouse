# System check

Run `node out/enterprise/main.js check --json` in a private installation or open System check in Access. Use `check people` to repeat a section. Other sections are `install`, `backup`, `money`, `phones`, `assistants`, `files` and `updates`.

The report contains 41 checks across all sections. Synthetic actions run inside rolled-back PostgreSQL savepoints. They cannot deliver real messages. The backup check creates a temporary encrypted snapshot and verifies the records and files. A full restore drill still needs an isolated database. Allow enough private disk space for another copy.

- Passed means the operation or configuration check met its stated condition.
- Failed means a check needs investigation. Keep real records out while fixing it.
- Left for a person means the owner needs to complete or verify that step.

The sender check verifies configuration. Confirm actual delivery independently. Change the starter password, choose another payment approver, store an off-site backup with separate keys and follow the [restore procedure](SETUP.md). A local report cannot certify production capacity or independent security review.
