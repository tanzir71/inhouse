# Working on Inhouse

Read BUILD.md, DECISIONS.md and the current progress record first. Use the supplied local designs where available. Keep private handover files out of version control. Work directly on main, without workflows, force pushes or feature branches. Build docs from source before publishing. Keep the public demo on synthetic data.

All reads and changes go through act. TypeScript on Node.js LTS with PostgreSQL is the primary self-hosted stack. Keep the browser and enterprise rules aligned with contracts. Preserve PHP/SQLite separately for a possible later startup build. PHP must be absent from the enterprise build, tests, deployment and recovery. No external runtime dependencies on the static site. Keep status flags off until the relevant work exists. During initial construction, defer all test runs and quality gates until full implementation is complete, then run the complete verification plan before release.
