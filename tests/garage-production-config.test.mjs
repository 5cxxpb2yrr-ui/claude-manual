import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activationFiles} from "../scripts/prepare-production-config.mjs";
const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8").replace(/^\s*\/\/.*$/gm,""));
const audit={status:"server-copy-verified",revision:19,receipts:19,requiredDestinationObjects:4,verifiedDestinationObjects:4,originalFiles:3,sourceRetained:true,destinationDeviceReviewRequired:true,baseline:"a".repeat(64)};
const drive={clientSecret:"fixture-only-secret",encryptionKey:"b".repeat(64)};
test("private activation candidate preserves default config and secrets stay out of ordinary vars",()=>{
 const before=JSON.stringify(config),{config:c,secrets}=activationFiles(config,audit,drive);
 assert.equal(JSON.stringify(config),before);assert.equal(c.preview_urls,false);
 assert.deepEqual(c.r2_buckets,[...config.r2_buckets,{binding:"GARAGE_PRODUCTION_BACKUPS",bucket_name:"motornote-backups"}]);
 assert.deepEqual(c.previews,config.previews);
 assert.equal(c.vars.GARAGE_RELEASE,"production");assert.equal(c.vars.GARAGE_MIN_REVISION,"19");
 for(const k of ["GARAGE_SYNC_STAGING","GARAGE_SYNC_REVISIONS","GARAGE_SYNC_ATTACHMENTS"])assert.equal(c.vars[k],"enabled");
 assert.equal(c.vars.GARAGE_BASELINE_SHA256,undefined);
 assert.deepEqual(secrets,{GARAGE_BASELINE_SHA256:audit.baseline,GOOGLE_DRIVE_CLIENT_SECRET:drive.clientSecret,GOOGLE_DRIVE_ENCRYPTION_KEY:drive.encryptionKey});
 assert.ok(!JSON.stringify(c).includes(audit.baseline));assert.ok(!JSON.stringify(c).includes(drive.clientSecret));
});
test("activation fails closed for incomplete audit or missing production Drive settings",()=>{
 for(const extra of [{status:"review-needed-before-copy"},{verifiedDestinationObjects:3},{sourceRetained:false},{destinationDeviceReviewRequired:false},{originalFiles:4},{revision:20},{baseline:"bad"}])assert.throws(()=>activationFiles(config,{...audit,...extra},drive));
 for(const extra of [{clientSecret:""},{encryptionKey:"bad"}])assert.throws(()=>activationFiles(config,audit,{...drive,...extra}));
});
