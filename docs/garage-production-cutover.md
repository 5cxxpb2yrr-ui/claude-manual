# MotorNote production cutover rehearsal

The default workflow still deploys the existing configuration with cloud data access disabled. The offline helper has no write or deployment operation. Keep all audit inputs and generated settings private.

## Before any transfer

1. Verify the protected preview and retain independent R2 and Drive snapshots. Stop edits and automatic sync after flushing each device. On each registered source installation verify cold start, no conflicts, no queued operations and the same server revision. An inaccessible installation is an unresolved check. Include any unregistered local edits in the review.
2. Verify the same personal Access issuer and subject on both origins and confirm production audience restrictions. A different owner digest requires a separate migration design.
3. In a private operator environment call rehearseRelease from garage-production-release.mjs with read-only source and destination R2 adapters, owner digest, expectedRevision and deviceChecks. Each report has id, origin, revision and pending. Pass the preview device ID and exact origin, not the display name. Stop on any exception or blocked result. An empty destination returns review-needed-before-copy after replay. Inspect the entire target inventory for unrelated objects separately.
4. Obtain separate transfer approval. Recheck unchanged source and empty target. Copy only the owner baseline and immutable originals with checksum validation and create-only writes. Publish the unchanged verified revision head last. Retain all other preview snapshots. Never move Google credentials, device sessions or staging queues. Keep preview quiescent.

## Before enabling production

Repeat the rehearsal. Only server-copy-verified qualifies for productionCandidate(config, audit) with the parsed production Wrangler configuration. Review the resulting configuration in memory. It disables alternate preview URLs and pins the production bucket, baseline and minimum revision. Do not commit personal settings. The helper expects trusted local audit output. It is not an authorization system.

Register https://claude-manual.phillipstg.workers.dev/api/garage-backup/drive/callback for the configured Google client. Provision independent production encryption material and the matching client secret. Preserve production Access variables. Require explicit approvals for merge and production deployment. The existing release workflow does not consume this candidate. Review the exact deployment configuration and dry-run it before an approved cutover.

## Acceptance and rollback

Verify anonymous denial, signed-in status reporting production, server revision and deletion history. Review committed destination storage with reviewDestinationOrigin before adoption. Keep independent records and pending edits intact. Verify offline originals, a second sync with no duplicate operations, and fresh R2 and Drive checksums in the separate production folder.

On failure stop writes on both origins. Retain both buckets and export pending local changes. Revert the Worker to the prior known version only under deployment authorization. Reconcile any post-cutover writes before reopening preview for edits. Never reset a baseline or clear browser storage.
