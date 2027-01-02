import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
const workflow=readFileSync(new URL("../.github/workflows/deploy-cloudflare.yml",import.meta.url),"utf8");
const step=workflow.slice(workflow.indexOf("      - name: Deploy isolated preview Worker for preview-branch"));
const guard=step.slice(step.indexOf("          ACCESS_HEADERS=()"),step.indexOf('          BRANCH='));
function run(id,secret,required){
 const r=spawnSync("bash",["-c",guard+'\nprintf "headers=%s\\n" "${#ACCESS_HEADERS[@]}"'],{encoding:"utf8",env:{...process.env,MOTORNOTE_ACCESS_CLIENT_ID:id,MOTORNOTE_ACCESS_CLIENT_SECRET:secret,MOTORNOTE_PREVIEW_ACCESS_REQUIRED:required}});
 return {status:r.status,stdout:r.stdout,stderr:r.stderr};
}
test("preview Access credential gate supports transition and fails closed when required",()=>{
 for(const [id,secret,required,status,headers] of [["","","",0,0],["","","false",0,0],["fixture-id","fixture-secret","true",0,4],["fixture-id","fixture-secret","false",0,4],["fixture-id","","false",1,null],["","fixture-secret","false",1,null],["","","true",1,null],["","","invalid",1,null]]){
 const r=run(id,secret,required);assert.equal(r.status,status,JSON.stringify(r));if(headers!==null)assert.ok(r.stdout.includes("headers="+headers));assert.doesNotMatch(r.stdout+r.stderr,/fixture-id|fixture-secret/);
 }
});
test("preview credentials stay scoped and all asset checks retain exact verification",()=>{
 assert.ok(step.includes("CF-Access-Client-Id"));assert.ok(step.includes("CF-Access-Client-Secret"));
 const calls=step.split("\n").filter(line=>line.includes('curl "${ACCESS_HEADERS[@]}"'));
 assert.equal(calls.length,8);
 const legacy=calls.filter(line=>!line.includes("$CORPUS/")&&!line.includes("$IDENTITY_BASE/"));
 const corpus=calls.filter(line=>line.includes("$CORPUS/"));
 assert.equal(legacy.length,4);
 assert.equal(corpus.length,3);
 assert.ok(corpus.some(line=>line.includes('"$CORPUS/manifest.json"')));
 assert.ok(corpus.some(line=>line.includes('"$CORPUS/$vehicle/evidence-0000.json"')));
 assert.ok(corpus.some(line=>line.includes('"$CORPUS/$vehicle/$name"')));
 assert.ok(step.includes("for name in source-directory.json relationships-0000.json; do"));
 assert.ok(calls.every(line=>line.includes('"$BASE')||line.includes('"$CORPUS/')||line.includes('"$IDENTITY_BASE/api/factory-corpus/build?verify=$BUILD_ID"')));
 assert.ok(step.includes('CORPUS="$BASE/api/factory-corpus"'));
 assert.ok(step.includes('BASE="https://$ALIAS-claude-manual.phillipstg.workers.dev"'));
 assert.ok(step.includes("for vehicle in scion-xb subaru-crosstrek; do"));
 assert.ok(step.includes("Anonymous corpus access denied"));
 assert.ok(step.includes('node scripts/verify-factory-preview.mjs manifest "$CHECK_DIR/manifest.json"'));
 assert.ok(step.includes('node scripts/verify-factory-preview.mjs shard "$CHECK_DIR/manifest.json" "$CHECK_DIR/shard.json" "$vehicle"'));
 assert.doesNotMatch(step,/curl[^\n]*(?:--location(?:\s|$)| -L(?:\s|$))/);
 assert.match(step,/cmp -s \/tmp\/pdf-asset/);assert.match(step,/cmp "\/tmp\/ocr-asset"/);const ui=step.slice(step.indexOf("for asset in garage.css alpine.min.js; do"),step.indexOf("# Confirm live private R2"));
 assert.match(ui,/expected="public\/garage-ui-v1\/\$asset"/);
 assert.match(ui,/for attempt in 1 2 3 4 5 6; do/);
 assert.match(ui,/verified=false/);
 assert.match(ui,/if grep -Eq [^\n]+&& grep -Eiq "\$mime" \/tmp\/ui-headers && cmp -s \/tmp\/ui-asset "\$expected"; then\s+verified=true\s+echo "Verified UI asset \$asset"\s+break/);
 assert.match(ui,/test "\$verified" = true \|\| \{ echo "::error::Preview UI asset verification failed: \$asset"; exit 1; \}/);
 assert.match(ui,/verify=\$GITHUB_SHA-\$attempt/);
 assert.match(step,/anonymous-check=\$GITHUB_SHA/);
 const dedicatedStart=workflow.indexOf("  deploy-dedicated-guided-acceptance:"),dedicatedEnd=workflow.indexOf("\n  deploy:\n",dedicatedStart);
 assert.ok(dedicatedStart>0&&dedicatedEnd>dedicatedStart);
 const outsideDedicated=workflow.slice(0,dedicatedStart)+workflow.slice(dedicatedEnd,workflow.indexOf("  deploy-preview:"));
 assert.doesNotMatch(outsideDedicated,/MOTORNOTE_ACCESS_CLIENT_/);
});

test("complete preview shell parses before deployment",()=>{
 const start=step.indexOf("          test -n ");
 assert.ok(start>=0);
 const shell=step.slice(start).split("\n").map(line=>line.startsWith("          ")?line.slice(10):line).join("\n");
 const result=spawnSync("bash",["-n"],{input:shell,encoding:"utf8"});
 assert.equal(result.status,0,result.stderr);
 assert.doesNotMatch(result.stderr,/here-document/);
});

test("V22 verifies immutable version and alias build identity before corpus requests",()=>{
 assert.ok(step.includes('BUILD_ID="$(git rev-parse HEAD)"'));
 assert.ok(step.includes('--var "FACTORY_BUILD_ID:$BUILD_ID"'));
 assert.ok(step.includes('VERSION_BASE="https://${VERSION_ID:0:8}-claude-manual.phillipstg.workers.dev"'));
 assert.ok(step.includes('IDENTITY_BASES=("$VERSION_BASE")'));
 assert.ok(step.includes('if [[ "$BRANCH" == "feat/v22-factory-intelligence" ]]; then IDENTITY_BASES+=("$BASE"); fi'));
 assert.ok(step.includes('for IDENTITY_BASE in "${IDENTITY_BASES[@]}"; do'));
 assert.ok(step.includes('x-motornote-corpus-build: $BUILD_ID'));
 assert.ok(step.includes('x-motornote-corpus-implementation: jwks-v2'));
 assert.ok(step.includes('Anonymous identity access not blocked'));
 assert.ok(step.indexOf('BASE="$VERSION_BASE"')<step.indexOf('CORPUS="$BASE/api/factory-corpus"'));
});

test("alias mismatch cannot suppress immutable corpus checks and still fails release",()=>{
 assert.ok(step.includes("ALIAS_OK=false; continue"));
 assert.ok(step.indexOf("Immutable corpus verification passed")<step.indexOf('test "$ALIAS_OK" = true'));
 assert.ok(step.indexOf('node scripts/verify-factory-preview.mjs shard')<step.indexOf('test "$ALIAS_OK" = true'));
});

test("alias routing gets a bounded propagation retry without relaxing immutable or anonymous checks",()=>{
 assert.ok(step.includes('if [[ "$IDENTITY_BASE" != "$VERSION_BASE" ]]; then attempts=8; fi'));
 assert.ok(step.includes('attempt<=attempts'));
 assert.ok(step.includes('if (( attempt < attempts )); then'));
 assert.ok(step.includes('sleep 10'));
 assert.ok(step.includes('test "$ALIAS_OK" = true'));
});

test("V23 uses only immutable preview while V22 still requires alias verification",()=>{
 const start=step.indexOf('            IDENTITY_BASES=('),end=step.indexOf('            for IDENTITY_BASE in',start);
 assert.ok(start>=0&&end>start);
 const selection=step.slice(start,end);
 for(const [branch,expected] of [["feat/v22-factory-intelligence","immutable alias"],["feat/v23-complete-repair-intelligence","immutable"]]){
  const r=spawnSync("bash",["-c",selection+'\nprintf "%s" "${IDENTITY_BASES[*]}"'],{encoding:"utf8",env:{...process.env,BRANCH:branch,VERSION_BASE:"immutable",BASE:"alias"}});
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,expected);
 }
 assert.match(step,/if \[\[ "\$BRANCH" == "feat\/v22-factory-intelligence" \]\]; then\s+test "\$ALIAS_OK" = true/);
 assert.ok(step.includes('MOTORNOTE_AUDIT_BASE="$VERSION_BASE" node scripts/audit-scion-repair-packet.mjs'));
 assert.ok(step.includes('Verified V23 immutable preview: $VERSION_BASE/garage'));
});

test("dedicated preview uses preview-scoped credentials only after exact tree and Access preflight",()=>{
 const start=workflow.indexOf("  deploy-dedicated-guided-acceptance:"),end=workflow.indexOf("\n  deploy:\n",start),job=workflow.slice(start,end);
 assert.match(job,/needs: validate/);assert.match(job,/head.repo.full_name == github.repository/);assert.match(job,/head.ref == 'fix\/step-research-citations-20270102'/);assert.match(job,/environment: preview/);
 assert.doesNotMatch(job,/MOTORNOTE_PRODUCTION_|GARAGE_PRODUCTION_BACKUPS|GOOGLE_DRIVE_|production-release\//);
 assert.match(job,/APPROVED=882ebeb371a0641a8f2c8b31b75fbb6417c49055/);
 assert.ok(job.indexOf("Verify exact authorized application tree")<job.indexOf("Verify protective Access"));
 assert.ok(job.indexOf("Verify protective Access")<job.indexOf("Deploy exact dedicated Worker"));
 assert.match(job,/x-motornote-corpus-build: c1280ce2a5b291186232e89f6a3610b78655e949/);
 assert.match(job,/motornote-guided-preview-claude-manual\.phillipstg\.workers\.dev/);
 assert.match(job,/researchPilot:true/);assert.match(job,/GARAGE_STEP_RESEARCH_PILOT!=="enabled"/);assert.match(job,/x.ai\?\.binding!=="AI"/);assert.match(job,/step-research-context\.mjs/);assert.match(job,/api\/repair-research\/step/);assert.ok(job.includes('--data \'{"vehicleId":"scion-xb","operation":"spark","concept":"cover","action":"remove"}\''));assert.match(job,/cleanResearchResult\(body\)/);assert.match(job,/cleanResearchSourceFallback\(body\)/);assert.match(job,/GARAGE_RESEARCH_TAVILY_KEY/);assert.match(job,/secret_text/);assert.equal((job.match(/research_status=\$\(curl/g)||[]).length,1);assert.doesNotMatch(job,/curl[^\n]*--retry/);
 assert.doesNotMatch(job,/curl[^\n]*(?:--location(?:\s|$)| -L(?:\s|$))/);
 const pre=job.slice(job.indexOf("Verify protective Access"),job.indexOf("Deploy exact dedicated Worker"));
 const post=job.slice(job.indexOf("Verify exact authorized assets"));
 assert.match(pre,/Anonymous denied and exact protected predecessor build verified/);
 assert.match(post,/cmp "\$CHECK\/asset" "\$expected"/);assert.match(post,/cmp "\$CHECK\/fresh-asset" "\$expected"/);assert.match(post,/\?reviewed=\$GITHUB_SHA-\$attempt/);assert.match(post,/\[\[ "\$verified" != true \]\]/);
 assert.match(post,/test "\$status" = 503/);for(const asset of ["apple-touch-icon.png","garage-icon-180.png","garage-icon-192.png","garage-icon-512.png","garage.webmanifest"])assert.ok(post.includes(asset));assert.ok(post.includes("application/manifest+json"));assert.match(job,/Verify immutable public icon source before uploading/);assert.ok(job.indexOf("Verify immutable public icon source before uploading")<job.indexOf("Deploy exact dedicated Worker"));assert.ok(job.includes("raw.githubusercontent.com/5cxxpb2yrr-ui/claude-manual/1a42562d489addb5606c0cea4eaf34bc8b00640f/public"));assert.ok(post.includes("crossorigin=\"use-credentials\""));
});
