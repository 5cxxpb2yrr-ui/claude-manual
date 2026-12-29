import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { preparePreviewConfig } from "../scripts/prepare-wrangler-preview.mjs";

const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const build = "a".repeat(40);

test("Preview config injects the exact build identity and keeps only the manuals R2 binding", () => {
  const generated = preparePreviewConfig(config, build);
  assert.ok(generated.includes('"FACTORY_BUILD_ID": "' + build + '"'));
  assert.ok(generated.includes('"binding": "MANUALS", "bucket_name": "motornote-manual-site"'));
  const start = generated.indexOf('"previews": {');
  const end = generated.indexOf("\n  },", start);
  const preview = generated.slice(start, end);
  assert.doesNotMatch(preview, /GARAGE_|GOOGLE_DRIVE_|SYNC_|BACKUP/i);
  assert.equal((preview.match(/"binding":/g) || []).length, 1);
});

test("Preview config rejects partial or malformed build identities", () => {
  assert.throws(() => preparePreviewConfig(config, "abc"));
  assert.throws(() => preparePreviewConfig(config, "A".repeat(40)));
});

test("Preview config rejects missing or duplicate build markers", () => {
  assert.throws(() => preparePreviewConfig(config.replace("__PREVIEW_BUILD_ID__", "x"), build));
  assert.throws(() => preparePreviewConfig(config + '\n' + '"FACTORY_BUILD_ID": "__PREVIEW_BUILD_ID__"', build));
});

test("Preview config refuses personal backup or sync bindings", () => {
  const start = config.indexOf('"previews": {');
  assert.notEqual(start, -1);
  const unsafe = config.slice(0, start) +
    config.slice(start).replace('"binding": "MANUALS"', '"binding": "GARAGE_BACKUPS"');
  assert.throws(() => preparePreviewConfig(unsafe, build));
});
