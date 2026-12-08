import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const readConfig = name => JSON.parse(readFileSync(new URL("./"+name, import.meta.url), "utf8").replace(/^\s*\/\/[^\r\n]*$/gm, ""));
test("Persistent preview preserves Worker-first API routing", () => {
 const production = readConfig("wrangler.jsonc");
 const preview = readConfig("wrangler.preview.jsonc");
 for (const [name, config] of [["production", production], ["preview", preview]]) {
  assert.ok(Array.isArray(config.assets.run_worker_first), name+" must declare explicit Worker-first paths");
  assert.ok(config.assets.run_worker_first.includes("/api/product-lookup/*"), name+" must route product lookup POSTs to the Worker");
 }
 assert.deepEqual([...preview.assets.run_worker_first].sort(), [...production.assets.run_worker_first].sort(), "Worker-first routes must remain aligned across deployment configurations");
 assert.equal(preview.main, production.main);
 assert.notEqual(preview.name, production.name, "Preview deployment must not target production");
 assert.equal(preview.preview_urls, false, "Persistent preview must not expose alternate preview origins");
});
