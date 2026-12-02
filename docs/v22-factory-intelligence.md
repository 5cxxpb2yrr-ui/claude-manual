# V22 Factory Intelligence — phase 1

Application code and synthetic test fixtures may live in the public repository. Real owner data (vehicles, odometer, history, projects, purchases, inventory, notes, attachments) must not be committed. Manual-derived packs and original diagrams are separately imported, stored locally, and are not distributed with the application. This does not establish redistribution rights.

The factory reference graph uses independent module IDs, revision, vehicle type, pinned corpus revision, source file fingerprints, source anchors, component links, procedures, condition records, typed facts, diagrams and phase references. A knowledge pack has no owner-specific state. Project progress must remain in the existing Garage database, linked by module/revision and record IDs.

Phase 1 modules are reference-only, not authorized repair sequences. Missing or uncertain source evidence blocks release; diagram callouts and cross-source torque conditions must be reconciled. Explicit conditional operations must not silently become mandatory work. No runtime network dependency or new paid service is required.

The new IndexedDB database is separate from Garage state, immutable by module revision and fails closed if IndexedDB is unavailable. It is not yet wired into the existing Garage interface or backup/export. Import, export, offline lifecycle, source freshness and integration require acceptance testing.

Privacy review: existing Garage contains embedded starter vehicle mileage, service logs, projects and inventory; classify as synthetic or owner data before replacing with empty/demo state. Preserve real data via verified backups and an explicit migration before changing reset or first-run behavior. Audit historical commits, localStorage mirrors, offline queue and attachment paths separately; removing literals from HEAD does not remove history. Never put owner data into tests, logs or static assets.

## Phase 2: protected corpus retrieval
The Worker pins the staged candidate revision and run prefix, permits only GET/HEAD, validates a signed Cloudflare Access JWT against configured issuer and audience, and denies by default when these variables are absent. Configure FACTORY_ACCESS_ISSUER and FACTORY_ACCESS_AUD only after verifying the intended Access application and preview policy. The manifest is validated on every request; only listed vehicle-specific JSON objects are read, with byte count and SHA-256 verification. Responses are private/no-store. Objects over 32 MiB fail closed pending a bounded streaming design. This commit does not enable the endpoint on any live environment, import owner data, or authorize repair execution. Synthetic tests do not verify live Access or R2 availability.
