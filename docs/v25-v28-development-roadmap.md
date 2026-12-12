# MotorNote V25–V28 — development sequence

Baseline: V23.8.1 integrated main commit `e9b3b82faf62403f5bc4622cf433abaf2da9a299` (PR #63). Owner accepted the persistent preview and cross-deployment IndexedDB retention, including the corrected factory illustration behavior. Main validation is a prerequisite for functional development. This document stages the next roadmap; it is not release acceptance.

## V25 — Illustrated Repair Intelligence

First increment: audit guided repair against the existing accepted current/next-step workflow and improve source-scoped illustration coverage without introducing redundant navigation.

### V25.1 — recovered acceptance scope

Earlier V25.1 acceptance remained open after automated validation. Preserve the complete removal, inspection, installation and belt procedure; factory extraction and rolling substeps; saved-project reconciliation; linked and recursive dependencies; deferred verification; conditional applicability; replacement versus overhaul scope; stage-completion safety; timestamped step/substep notes; grouped connector references and actionable completion checklist. Review these against the integrated baseline rather than duplicating existing features. Illustration coverage is the first audit within this scope, not a replacement for the earlier acceptance contract.

- Preserve Prep, Steps, Torque and Verify access, current/next operations, previous step/overview, step/substep notes and work timer.
- Preserve exact vehicle, document, source and figure identities. Distinguish source-with-no-figure, unavailable evidence and image load failure. Related illustrations must be labeled and never presented as exact installation evidence.
- Reconcile Scion alternator/drive belt and Subaru front/rear oxygen sensor acceptance cases against the private pinned corpus. Identify actual evidence gaps, never infer torque, wiring, fitment, parts or tools.
- Keep preparation inventory assignment and readiness independent of physical repair confirmations; never duplicate stock consumption.
- Acceptance: Chromium and WebKit, live protected source/asset checks, iPhone visual acceptance, offline save/reload and existing project/attachment/history continuity at the stable preview origin.

### V25.2–V25.6 — Shared repair model and evidence contract

The owner-supplied alternator checklist and vehicle-wide interactive repair guide are design references, not authoritative manuals or approved executable recipes. Preserve their useful patterns (structured actions, source evidence, original figures, expected outcomes, vehicle/system/module navigation) without copying technical claims, simplified step order, generic circuit diagrams or variant-dependent specs into executable instructions.

- V25.2: exact original figure identity and byte verification, with step-level vs procedure-level vs explicitly related illustrations. Live audit passed for 17 source pages, 26 associations, 25 distinct images and three image-free pages (run 47654215522).
- V25.3: build a vehicle-scoped knowledge map and repair recipe candidate model from the existing manifest-verified scope index and candidate reconciliation engine. Include exact source IDs, source hashes, review-required state, procedure/step identity and outstanding coverage. Do not hardcode an alternate manual catalog or grant execution rights.
- V25.4: extend evidence validation for fastener/operation identity, quantities, units, conditions, source-specific illustration associations, explicit cross-source relationships and applicability. A number or quote match is insufficient; source order alone is not cross-page repair order. Treat bulletin and overhaul evidence as candidates until reviewed. Include operation-specific expected outcomes only with verified evidence or clearly identified user-confirmed observations.
- V25.5: use the reviewed model within the existing Guided Repair workspace; retain current/next, previous/overview, large Done/Manual buttons, step/substep/phase notes with photos/PDFs, work timer and existing inventory linkage. Note attachments use the existing project attachment store; browser CI and backup/restore passed, real-device acceptance and saved-note editing/removal remain open.
- V25.6: run exact-source, negative-case, Chromium/WebKit, offline and iPhone acceptance on Scion alternator/belt and Subaru oxygen sensors. Preserve existing repair progress; review any recipe revision change rather than overwriting confirmations. Distinguish candidate coverage from complete approved repair coverage.

## V26 — Diagnostic Intelligence

Capture pre-repair scan, freeze frame, symptom and live measurements; route to candidate vehicle-specific systems, select verified diagnostic tests, compare measured values with source-specific conditions and retain before/after evidence. Do not infer fault causes from code alone or auto-clear codes. Interactive symptom/DTC-to-factory-source review, exact vehicle and circuit matching, electrical diagrams, measurement records, expected-vs-observed values where verified, and post-repair verification. Candidate findings are not approved diagnosis. Preserve the earlier separately scoped native BLE/ELM327 work; no code clearing, actuator testing or programming in this milestone by implication.

## V27 — Unified Printable Repair Guides

Finish the outstanding reviewed model and print/PDF acceptance contract in [V23 Complete Repair Intelligence](v23-complete-repair-intelligence.md). Guided and print views must share a reviewed model; US Letter, actual pagination/contents, preparation first, authorized embedded original figures, legible grayscale, offline PDF, write-in results and explicit unresolved evidence. Physical printed-output acceptance is required; do not mark complete merely because browser preview works.

## V28 — Proposed, scope not yet confirmed

Integrated procurement, supplier and offline workshop intelligence: vehicle-specific part fitment review, inventory and purchase/receiving reconciliation, supplier alternatives and offline contact references. This is a proposed continuation, not a recovered prior V28 specification. Confirm scope before implementing V28.

## Governance

Use one active roadmap branch instead of proliferating feature branches; integrate only validated increments after explicit merge approval. Reuse the protected dedicated preview at https://motornote-preview.phillipstg.workers.dev/garage; never move the user to a different origin for acceptance. Extend preview CI allowlisting for this branch before publishing to the persistent preview; maintain immutable verification and authentication/anonymous-denial checks. Do not deploy production or modify its Access policies without separate explicit approval. Production service authentication prerequisites remain open. Keep the V23 print/PDF acceptance record open; no owner backups, credentials or private manual assets in Git. Earlier V24 native diagnostics and procurement scope assignments require reconciliation before treating any as completed.

## Synchronization and intelligent document center — implementation record

- Owner confirmed the larger baseline setup works after preview run 48901331443. Cross-device transfer and foreground automatic synchronization still require real-device acceptance; this is not release or production approval.
- Document originals: compact, content-addressed, owner-scoped transfer of Shared Document Library original bytes; reconstruct the existing local record shape before applying or acknowledging changes. Keep portable backup format, original source identity, offline access and existing document links unchanged. Existing revision heads are compacted on the next successful CAS commit; never reset the baseline or drop historical receipts.
- A device recovering its own lost commit response verifies the matching journal's original bytes locally instead of downloading them again. Other devices still verify downloaded bytes before applying the linked record. Browser coverage exercises a 2 MiB original, a lost response, corrupt download rejection, retry, offline database reopen and portable export.
- Local-storage gate: keep the current on-disk format until a document-aware recovery build and reversible migration are verified. The older pinned V9 recovery shell predates the Shared Document Library; passing its prior fixtures is not evidence that it preserves library documents. The migration must preserve exact bytes, links, pending journals and portable restore before separating originals into a local file store.
- Recovery CI exercises a pinned document-aware shell on the same origin, independently of V9 recovery. Synthetic source bytes, record links, pending journal identity and portable export must survive the round trip back to the current build.
- Next: reversible local original-file persistence and incremental revision history scaling, then reviewed document extraction/action candidates and Siri/Shortcuts intake. No account or external AI API authorization is implied.

- Recovery fixture gate passed run 48911012774. Local vault foundation stores verified unique originals in a separate namespace of the existing IndexedDB attachments store. The document library exposes an optional verify/cache action, which temporarily requires additional storage; no live records, history, checkpoint or portable backup are rewritten. Safe at-rest reference adoption remains a separate integration gate because all state and journal consumers must hydrate references consistently.

- Local vault passed run 48915514909. Reversible compaction starts with covered pre-baseline journal batches only. Original document bytes are independently persisted and verified before each conditional atomic row replacement, and can be reconstructed on demand. Live records, pending operations, checkpoint, recovery backups and counters retain their original representation. Do not compact active records until the recovery shell and every reader can hydrate them. Journal payload savings are logical bytes, not a claim of immediate browser disk reclamation.
