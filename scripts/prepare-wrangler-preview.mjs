import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const MARKER = '"FACTORY_BUILD_ID": "__PREVIEW_BUILD_ID__"';

export function preparePreviewConfig(source, buildId) {
  assert.match(buildId, /^[a-f0-9]{40}$/, "A full lowercase build SHA is required");
  assert.equal(source.split(MARKER).length - 1, 1, "Expected exactly one Preview build-ID marker");

  const start = source.indexOf('"previews": {');
  assert.notEqual(start, -1, "Wrangler Preview configuration is required");
  const end = source.indexOf("\n  },", start);
  assert.notEqual(end, -1, "Could not locate the end of the Preview configuration");
  const previewBlock = source.slice(start, end);

  assert.match(previewBlock, /"binding": "MANUALS",\s*"bucket_name": "motornote-manual-site"/);
  assert.doesNotMatch(previewBlock, /GARAGE_|GOOGLE_DRIVE_|SYNC_|BACKUP/i,
    "Personal backup and synchronization bindings are forbidden in this Preview");
  assert.match(previewBlock, /"FACTORY_ACCESS_ISSUER"/);
  assert.match(previewBlock, /"FACTORY_ACCESS_AUD"/);
  assert.match(previewBlock, /"FACTORY_ACCESS_DIAGNOSTICS": "true"/);

  return source.replace(MARKER, `"FACTORY_BUILD_ID": "${buildId}"`);
}

if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  const [buildId, outputPath] = process.argv.slice(2);
  assert.ok(buildId && outputPath, "Usage: node prepare-wrangler-preview.mjs <full-build-sha> <output-path>");
  const source = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const generated = preparePreviewConfig(source, buildId);
  writeFileSync(outputPath, generated, { mode: 0o600 });
  console.log("Prepared isolated Worker Preview config with manuals-only R2 binding.");
}
