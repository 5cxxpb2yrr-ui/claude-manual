# Production activation after verified forward copy

Copy completion does not enable production synchronization. Keep the preview source and old device stores retained until destination-device review. Do not restore or clear a populated device just to adopt production.

The existing manual `workflow_dispatch` modes and private `MOTORNOTE_PRODUCTION_MIGRATION_AUDIT` secret remain unchanged. The explicit owner-only ref path below is an alternative for a separately approved activation. It must never run for routine pushes, preview release refs, ordinary create events or copy refs.

## Private staging and authorization

1. Immediately before requesting activation, re-verify the actual production head byte SHA/size/ETag, source head unchanged, all immutable backups/originals and retained predecessor. Independently replay full receipts and validate inventory and linked originals. Verify exact retained source roster and destination roster. Confirm the temporary migration Worker was removed. Construct the private receipt with `audit` and `actualVerification` from those actual results, not the copy Worker response. The audit must be suitable for the existing `prepare-production-config` validation; the receipt itself still records `productionActivationAuthorized:false`, because evidence is not approval.
2. Obtain explicit owner approval to activate production synchronization at the exact current revision and reviewed main commit. Use a random 16–32 lowercase hex nonce. Stage the private receipt bytes exactly once in the existing private production R2 bucket at `migration-activation/v1/receipts/<SHA-256 of exact receipt bytes>.json`. Do not put any receipt, baseline hash, device IDs or user record in git, logs, workflow inputs or public artifacts.
3. Under the separate unique key `migration-activation/v1/<nonce>/approval.json`, stage this private owner-approved marker after receipt storage and checksum verification:

```json
{
  "version": 1,
  "confirmation": "ACTIVATE VERIFIED PRODUCTION SYNC",
  "reviewedMainSha": "<full lowercase validated current main commit>",
  "nonce": "<random non-secret nonce>",
  "receiptSha256": "<exact private receipt SHA-256>",
  "expectedHeadSha256": "<verified source and destination head SHA-256>",
  "expectedRevision": 1,
  "expiresAt": 0
}
```

Replace the example revision and expiry with the actual verified current revision and a short future Unix-ms expiry (maximum 24 hours). Preserve the original copy proof separately. The marker is a private authorization object, not a publicly reusable deploy token. Avoid overwriting an existing marker; verify the exact bytes after staging.

4. Create precisely `production-activate/<reviewed-full-main-sha>/<nonce>` as the repository owner and point it to that already validated current main commit. The protected production environment and exact main/ref checks remain required. The workflow refuses unknown or moved heads, approval or receipt tampering, changed immutable or device-roster metadata, required original-file or rollback checksum mismatch, and already-active production settings. It reads only the required R2 bytes and validates source retention. The existing activation config helper still requires independent production Drive secrets. Dry-run is followed by a second live evidence check before the actual deployment. The workflow verifies activated settings and existing authenticated/anonymous denial checks, but **device adoption remains a separate explicit review**.

5. Keep the private receipt/marker as audit evidence or remove the expired marker only after reviewed verification. Do not automatically re-run a failed deployment or clear another device. If the deployment token lacks R2 object read permission, this path stops before deployment; the existing private manual audit secret entry and verified-migration dispatch remain the safe fallback. Do not broaden permissions silently.
