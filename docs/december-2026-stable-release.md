# December 2026 stable release gate

Target readiness: December 21, 2026, subject to verified CI and owner acceptance. This is a release scope, not a claim that all acceptance checks have passed.

## Release scope

- Existing repair projects, guided execution, factory evidence and manual navigation.
- Inventory, purchasing, receiving, consumables, document import, linked records, reminders and maintenance.
- Local-first operation, verified portable exports, local snapshots, R2 and optional Google Drive backup, explicit synchronization and conflict review.
- Document-original verification and reviewable storage estimates. Covered history optimization remains explicitly reversible.

## Defer until after stable release

- Persistent compact live-state writes and any irreversible storage conversion. The current inline representation remains the downgrade-compatible default. Do not expose live migration as an operational control until every supported rollback build can recover the originals and a full device acceptance cycle passes.
- New paid services, autonomous API development and unrelated roadmap expansion.

## Required release evidence

1. Current candidate commit passes unit tests, Chromium and WebKit browser lifecycle, Wrangler dry-run and protected preview verification. No production deployment as part of CI.
2. Confirm no false journal operations, stale-tab overwrites, missing original exports or unsupported recovery imports. Validate pre-baseline and adopted-baseline writes, offline save/reload and two-device sync.
3. On the protected preview, verify actual iPhone Safari navigation, guided repair steps/manual/zoom, inventory editor, document import and original opening, reminder creation, backup/export, sync conflict handling and print/PDF acceptance. Use disposable fixtures where practical; never reset personal data for acceptance.
4. Review release diff against current main, including archived paid automation and deployment guards. Ensure any main-only governance changes survive consolidation. Record candidate SHA, CI run, device results and unresolved findings.
5. Obtain explicit owner approval before merging the release PR. Revalidate the exact merged main commit. Obtain separate explicit approval before production deployment.
6. Preserve verified portable backups and the prior compatible recovery build. Stop rather than deploy when a blocking finding is unresolved.

No paid automation is authorized. Existing service quotas still apply.

## Efficient development delivery

Bundle related implementation, regression tests, offline asset graph changes and documentation into one atomic commit on the roadmap branch. Stage files against one observed head and update the branch only after the complete change set is prepared. Never force-push shared history. Validate the latest bundle, not intermediate file edits. Superseded roadmap runs may be cancelled; preserve main and production deployment safeguards. Paid coding automation remains archived.

### Installed app update acceptance

On iPhone Home Screen and Safari, open Database → App version & updates. Record the loaded shell build fingerprint, check for an update while online, and reopen only after saving/closing any work. A waiting worker is not a failure: finish work and close other app windows. Never clear app/site data to force an update. Confirm committed records and pending journal survive reopening. The shell fingerprint identifies the built offline application assets, not a claim about every server-side module or service.

### Print acceptance scope

Service Expense Reporting must print one grayscale Letter ledger (no duplicated mobile cards, navigation or controls). CI checks print media in Chromium and WebKit and extracts text from a multipage Chromium Letter PDF to verify repeated headers, no blank pages and exactly-once ledger rows. Owner acceptance still requires iPhone Print / Save to Files inspection. This is not the V27 illustrated repair packet: that separate contract still requires the shared reviewed repair model, complete authorized original figures, deterministic final pagination, and real printed-output review. Do not certify the full repair guide based on expense-report tests.


iPhone check after the matching protected preview passes: on a disposable profile, open a vehicle's Service Expense Reporting with enough synthetic history to span pages. Tap **Print / PDF Export**, check Letter margins, readable grayscale text, repeated headers and the final row. Save to Files, reopen the PDF, and confirm the report made no changes to the vehicle history. Do not clear or replace existing data to prepare this check.

### Inventory synchronization release hold

When stock reconstructed from sync differs from saved stock, use **Synchronization → Check for conflicts → Stock quantity evidence → Ledger entry differences**. This is read-only. Quantity-changing rows appear first. Each matching create identifies its queued batch or retained checkpoint receipt and whether the full entry matches, without displaying private payload fields. A same-ID mismatch or an exact receipt with missing replay state is evidence for investigation, not authorization to apply a correction. No match only means the evidence is absent from the inspected history.

Keep the release on hold until the earlier stock movement is accounted for and actual sync succeeds on the affected device. Test any proposed repair with disposable profiles, confirming that original records stay intact, the reviewed movement applies exactly once, and a second sync after reload does not duplicate it. Do not set the stock quantity to the replay value, drop a batch, reset the baseline, or restore over existing records.

The deletion repair stores `inventory-deletion-repair` in the local journal history. After confirmation, do not roll back to an app bundle that predates 978088e unless its journal reader has been made compatible and tested against repaired state. The earlier document-aware and V9 recovery gates do not certify this journal format. Retain a verified portable record backup and a compatible app bundle; never delete journal evidence to make an older app start.

### Preview-to-production continuity gate

Post-recovery device sync reached revision 19 and R2/Drive backups were verified in preview. Treat 19 as the observed acceptance revision, not a hard-coded cutover target. Pin the actual source revision again for any migration. The preview and production hostnames are distinct browser origins; neither server storage nor a portable backup moves an iPhone's IndexedDB, sync checkpoint, or queued edits automatically.

1. Rehearse against two isolated destinations, one empty and one populated. Run the read-only `auditSyncMigration` gate using read-only bucket readers and a deliberately pinned source revision. Account for each source device's pending journal independently; an unknown or nonempty queue is not cleared by a verified backup.
2. Review the ordered source receipts, tombstones and original file checksums before any copy. For a separately approved copy, stage the exact source baseline and referenced immutable bytes before publishing the verified head; recheck the source revision and destination immediately before any action. The audit itself copies or publishes nothing, verifies only the one owner scope, and does not authorize a live migration.
3. Read the saved records from the destination origin in a disposable browser. `reviewDestinationOrigin` differentiates verified empty storage from unreadable storage, a matching copy, or independent existing records. Do not silently replace a populated device or clear pending edits. After explicit review, verify cold offline PDF open, original links, and repeated sync without duplicate operations. The current automated audit fixtures cover original bytes, link metadata, and a serialized replay, not browser offline/promotion acceptance.
4. Keep preview intact and avoid dual writing. Verify the production backup bindings, access restrictions, and environment-specific Drive callback and folder separately; never copy OAuth credentials or preview staging/device sessions. Merge, changing production bindings, transferring live data, and production deployment remain outside this rehearsal.
