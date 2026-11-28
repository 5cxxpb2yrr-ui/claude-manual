# Retire the standalone Maintenance Knowledge Base
Base: main 002da15. Separate preview-only cleanup; coordinate merge order with PR #47.

- Remove the old Knowledge Base tab, hardcoded procedure library, search entries, picker, styles and schedule references. Maintenance schedules, due calculations and user records are unchanged.
- Use vehicle-scoped canonical manual search for dashboard maintenance lookups, Garage search and the project Manual tab. New maintenance projects preserve planned tasks or start with a source-verification checklist, without copying retired instructions.
- Preserve historical saved procedure objects, notes, tasks, attachments and service history in place. Saved legacy KB references are labeled as historical and open current manual search rather than relying on stale page numbers. Exclude legacy KB references from guided execution; retain genuine manual-cart/document references.
- Preserve the previously recorded Subaru rear differential identification under Vehicle Specs, not as a second procedure source. No personal data migration or schema change.
- Browser and static regressions cover routing, historical preservation and maintenance project generation. Existing full rollback checks remain mandatory.
- Forecasting PR #47 is independent; if it merges first, reconcile the preview allowlist and smoke-script additions before merging this cleanup. No production publication without approval.
