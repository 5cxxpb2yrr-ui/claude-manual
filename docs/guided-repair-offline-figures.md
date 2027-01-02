# Guided Repair offline factory figures

## Scope

Add repair-scoped offline copies of original factory illustration assets without caching the complete factory manual. This is separate from the existing offline candidate-evidence store: saving a source JSON record does not currently save its referenced raster diagrams.

## User-visible contract

- In a Guided Repair source card, offer an explicit **Save figures for offline use** action.
- Download only diagrams referenced by that selected factory source and vehicle.
- Keep original source page, figure label, source asset path, media type, byte size and SHA-256 digest with each local figure record.
- Do not claim readiness until every referenced figure has been fetched, validated and committed locally.
- Show partial failures individually; a partial save must never show an offline-ready state.
- On an offline open, render local figure bytes and retain the original source citation. If a figure is absent or fails integrity validation, show an unavailable state and do not silently fetch from the network.
- Provide a per-source remove action and include figure bytes in the existing factory-storage inventory and quota accounting.
- Keep the complete factory page link as an online-only source link; do not imply the entire manual page is cached.

## Storage and safety requirements

- Use IndexedDB only; do not use localStorage, Cache Storage, or owner sync for these source assets.
- Key each figure by corpus revision, vehicle ID, source ID and normalized asset path.
- Accept only same-origin /m/ URLs under the matching vehicle manual root and images directory, with raster extensions gif, png, jpg, jpeg or webp. Reject cross-origin URLs, credentials, query strings, traversal segments, and paths outside the selected vehicle manual root.
- Require successful, non-redirected image responses and a media type consistent with the extension.
- Enforce per-figure and per-source aggregate size ceilings while streaming; reject opaque, HTML, empty, or oversized responses.
- Compute SHA-256 over received bytes before committing. Recompute it when reading local records.
- Write the complete figure set transactionally, or retain the prior complete set; never publish a partial set as ready.
- Keep source text and image bytes separate so existing candidate JSON integrity rules and the 2 MiB source cap remain unchanged.
- Never upload the figures to R2, Google Drive, a public repository, or any sync service.

## UI and accessibility

- Display progress while downloading and a clear success/failure result.
- Label state precisely: Not saved, Saving, Offline-ready (n/n figures), or Incomplete (n/m figures).
- Use touch-friendly controls and retain existing figure zoom/open behavior.
- In offline mode, use local bytes only. Do not show a live factory-page link as if it were available offline.
- Add an explicit remove-saved-figures control; confirm before deleting the selected source's local figure package.

## Validation

1. Unit tests: safe URL allowlist, MIME/extension mismatch, redirect/401/403/HTML rejection, streaming size limits, SHA-256 tamper detection, duplicate idempotence, transaction rollback, per-source isolation, revision isolation, quota accounting and removal.
2. Integration tests: saving a source with 0, 1 and multiple figures; missing asset; one failed figure among several; retry after partial failure; offline read with no network; source removal; old corpus revision.
3. Browser tests: Chromium and WebKit; Guided Repair source card; image render and zoom; reload; disable network; reopen repair; verify all figures remain readable.
4. iPhone viewport acceptance: readable labels, no clipped controls, images fit modal width, zoom remains usable, visible offline status.
5. Regression: existing factory candidate evidence save/open/remove, offline shell integrity, source authority rules, no paid-service calls and no changes to personal vehicle/project records.

## Acceptance gate

Do not merge or deploy until full validation passes and the user explicitly approves. The existing factory-evidence Save offline action must not be relabeled as figure-ready until the image package has passed validation.
