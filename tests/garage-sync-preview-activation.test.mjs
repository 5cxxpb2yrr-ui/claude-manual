import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("synchronization activation belongs only to the isolated protected preview",()=>{
 const preview=JSON.parse(read("wrangler.preview.jsonc").replace(/^\s*\/\/.*$/gm,"")),prod=JSON.parse(read("wrangler.jsonc").replace(/^\s*\/\/.*$/gm,""));
 assert.equal(preview.name,"motornote-preview");assert.equal(preview.preview_urls,false);
 for(const key of ["GARAGE_SYNC_STAGING","GARAGE_SYNC_REVISIONS","GARAGE_SYNC_ATTACHMENTS"]){
  assert.equal(preview.vars[key],"enabled");assert.equal(prod.vars?.[key],undefined);
  const workflow=read(".github/workflows/deploy-cloudflare.yml"),lines=workflow.split("\n").filter(l=>l.includes("--var '"+key+":enabled'"));
  assert.equal(lines.length,1);assert.match(lines[0],/--config wrangler\.preview\.jsonc --name motornote-preview/);
 }
 assert.ok(!prod.r2_buckets.some(r=>r.binding==="GARAGE_BACKUPS"));
 assert.ok(!prod.r2_buckets.some(r=>r.binding==="GARAGE_PRODUCTION_BACKUPS"));
 assert.equal(prod.vars?.GARAGE_RELEASE,undefined);
 assert.match(read("garage-sync-registry.mjs"),/!garageEnvironment\(url,env\)/);
 assert.match(read("garage-environment.mjs"),/motornote-preview\.phillipstg\.workers\.dev/);
 assert.match(read("public/garage.html"),/Prepare synchronization/);
 assert.match(read("public/garage.html"),/Adoption still requires explicit confirmation/);
});
