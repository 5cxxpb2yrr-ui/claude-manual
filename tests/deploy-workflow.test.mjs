import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/deploy-cloudflare.yml', import.meta.url), 'utf8');

const productionGate=workflow.slice(workflow.indexOf('  deploy:'),workflow.indexOf('  deploy-preview:')).match(/^    if: (.+)$/m)?.[1];
const manualGate="github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.deployment_target == 'production'";
const explicitActivationGate="github.event_name == 'create' && github.event.ref_type == 'branch' && startsWith(github.event.ref, 'production-activate/') && github.actor == github.repository_owner && github.repository == '5cxxpb2yrr-ui/claude-manual'";
test('production deployment is restricted to reviewed main manual or explicit owner activation ref', () => {
  assert.equal(productionGate,"("+manualGate+") || ("+explicitActivationGate+")");
  const validate=workflow.slice(workflow.indexOf('  validate:'),workflow.indexOf('  deploy:'));
  assert.ok(validate.includes('^production-activate/([a-f0-9]{40})/[a-f0-9]{16,32}

test('deployment waits for tests and bundle validation', () => {
  assert.match(workflow, /needs: validate/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /deploy --dry-run/);
});

test('deployment requires explicit Cloudflare credentials', () => {
  assert.match(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
  assert.match(workflow, /secrets\.CLOUDFLARE_ACCOUNT_ID/);
  assert.match(workflow, /Missing CLOUDFLARE_API_TOKEN secret/);
  assert.match(workflow, /Missing CLOUDFLARE_ACCOUNT_ID secret/);
});

test('deploy uses the repository Wrangler configuration', () => {
  assert.match(workflow, /wrangler@4 deploy --config wrangler\.jsonc/);
});

test('CI uses version-matched preinstalled browsers and dependencies without skipping any tests', () => {
  const validate = workflow.slice(workflow.indexOf('  validate:'), workflow.indexOf('  deploy:'));
  const version = validate.match(/PLAYWRIGHT_VERSION: "([^"]+)"/)?.[1];
  assert.equal(version, '1.51.1');
  assert.ok(validate.includes('image: mcr.microsoft.com/playwright:v'+version+'-noble'));
  assert.ok(validate.includes('runs-on: ubuntu-24.04'));
  assert.ok(validate.includes('options: --ipc=host'));
  assert.ok(validate.includes('shell: bash'));
  assert.ok(validate.includes('PLAYWRIGHT_BROWSERS_PATH: /ms-playwright'));
  assert.ok(validate.includes('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1"'));
  assert.ok(validate.includes('path: ~/.npm/_cacache'));
  assert.ok(validate.includes('playwright@$PLAYWRIGHT_VERSION'));
  assert.ok(validate.includes('engine.launch({headless:true})'));
  assert.ok(validate.includes('node scripts/garage-browser-smoke.mjs'));
  assert.ok(validate.includes('Build pinned V9 recovery baseline'));
  assert.ok(validate.includes('npm test'));
  assert.ok(validate.includes('deploy --dry-run'));
  assert.ok(validate.includes('timeout-minutes: 40'));
  assert.doesNotMatch(validate, /install-deps|playwright install chromium|\.cache\/ms-playwright/);
  assert.doesNotMatch(validate, /if:[^\n]*cache-hit/);
  assert.doesNotMatch(validate, /path:[^\n]*node_modules/);
  assert.doesNotMatch(workflow.slice(workflow.indexOf('  deploy:')), /image: mcr\.microsoft\.com\/playwright/);
});

test('container recovery trusts only the checked-out workspace before Git operations', () => {
  const recovery = workflow.slice(workflow.indexOf('      - name: Build pinned V9 recovery baseline'), workflow.indexOf('      - name: Run isolated mobile browser lifecycle'));
  const trust = recovery.indexOf('git config --global --add safe.directory "$GITHUB_WORKSPACE"');
  assert.ok(trust >= 0 && trust < recovery.indexOf('git fetch --no-tags'));
  assert.doesNotMatch(workflow, /safe\.directory\s+['"]?\*/);
  assert.ok(recovery.includes('git archive 4a2d43c5cdc8e6e98c72e03a57871a0ace4a5334'));
});

test('production deployment preserves the protected factory corpus and verifies original images', () => {
  const production = workflow.slice(workflow.indexOf('  deploy:'), workflow.indexOf('  # Event-driven'));
  for (const name of ['FACTORY_ACCESS_ISSUER','FACTORY_ACCESS_AUD']) {
    assert.ok(production.includes('vars.'+name));
    assert.ok(production.includes('--var "'+name+':$'+name+'"'));
  }
  assert.ok(production.includes('Production Access service credentials required'));
  assert.ok(production.indexOf('Production Access audience required') < production.indexOf('wrangler@4 deploy --config'));
  assert.ok(production.includes("FACTORY_ACCESS_DIAGNOSTICS:false"));
  assert.ok(production.includes('/api/factory-corpus/manifest.json'));
  assert.ok(production.includes('subaru-crosstrek:page:14687'));
  assert.ok(production.includes('G11246458.png') && production.includes('G12399174.png'));
  assert.ok(production.includes('89504e470d0a1a0a'));
  assert.ok(production.includes('Anonymous production access not blocked'));
  assert.doesNotMatch(production, /curl[^\n]*--location|curl[^\n]*\s-L\s/);
});


test('active roadmap preview uses protected immutable audit before dedicated publication', () => {
  const preview=workflow.slice(workflow.indexOf('  deploy-preview:'));
  assert.ok(preview.includes("github.event.pull_request.head.ref == 'feat/v25-v28-roadmap'"));
  assert.ok(!preview.includes('fix-v23-8-1-factory-images'));
  assert.ok(preview.includes('feat/v25-v28-roadmap) ALIAS=preview-motornote'));
  const audit=preview.indexOf('node scripts/audit-scion-repair-packet.mjs');
  const publish=preview.indexOf('deploy --config wrangler.preview.jsonc --name motornote-preview');
  assert.ok(audit>=0 && publish>audit);
  assert.ok(preview.indexOf('node scripts/verify-persistent-preview.mjs',publish)>publish);
});


test('superseded roadmap CI cancels while main and production remain protected', () => {
  const concurrency=workflow.slice(workflow.indexOf('concurrency:'),workflow.indexOf('jobs:'));
  assert.ok(concurrency.includes('group: claude-manual-${{ github.head_ref || github.ref_name }}'));
  assert.ok(concurrency.includes("cancel-in-progress: ${{ (github.head_ref || github.ref_name) == 'feat/v25-v28-roadmap' }}"));
  assert.equal(productionGate,'('+manualGate+') || ('+explicitActivationGate+')');
  assert.ok(workflow.includes('group: claude-manual-production-publication'));
  assert.ok(workflow.includes('cancel-in-progress: false'));
});


test("activation is explicit, private, dry-run first, and cannot leak into default deployments",()=>{
 const production=workflow.slice(workflow.indexOf("  deploy:"),workflow.indexOf("  deploy-preview:"));
 assert.match(workflow,/default: disabled/);
 assert.match(workflow,/options:\s+\- disabled\s+\- verified-migration/);
 assert.ok(production.includes("secrets.MOTORNOTE_PRODUCTION_MIGRATION_AUDIT"));
 assert.ok(production.includes("secrets.GOOGLE_DRIVE_CLIENT_SECRET"));
 assert.ok(production.includes("secrets.GOOGLE_DRIVE_ENCRYPTION_KEY"));
 assert.ok(production.includes("Disabled deploy refused"));
 const activation=production.slice(production.indexOf("verified-migration)"));
 assert.ok(activation.indexOf("node scripts/prepare-production-config.mjs")<activation.indexOf("deploy --dry-run --config .motornote-production.generated.json"));
 assert.ok(activation.indexOf("deploy --dry-run --config .motornote-production.generated.json")<activation.indexOf("deploy --config .motornote-production.generated.json --secrets-file"));
 assert.ok(production.includes("rm -f .motornote-production.generated.json .motornote-production.secrets.json"));
 assert.ok(workflow.includes("node scripts/prepare-production-config.mjs --fixture"));
 assert.ok(!workflow.slice(workflow.indexOf("  deploy-preview:")).includes(".motornote-production.generated.json"));
 assert.ok(activation.indexOf("node scripts/prepare-verified-production-activation.mjs")<activation.indexOf("deploy --dry-run --config .motornote-production.generated.json"));
 assert.ok(activation.indexOf("deploy --dry-run --config .motornote-production.generated.json")<activation.indexOf("node scripts/prepare-verified-production-activation.mjs --verify-only"));
 assert.ok(activation.indexOf("node scripts/prepare-verified-production-activation.mjs --verify-only")<activation.indexOf("deploy --config .motornote-production.generated.json --secrets-file"));
 assert.ok(activation.includes("destination device review still required"));
});
));
  assert.ok(validate.includes('test "$GITHUB_REF" = "refs/heads/$RELEASE_REF"'));
  assert.ok(validate.includes('ls-remote origin refs/heads/main'));
  assert.ok(validate.includes('ls-remote origin "$GITHUB_REF"'));
});

test('deployment waits for tests and bundle validation', () => {
  assert.match(workflow, /needs: validate/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /deploy --dry-run/);
});

test('deployment requires explicit Cloudflare credentials', () => {
  assert.match(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
  assert.match(workflow, /secrets\.CLOUDFLARE_ACCOUNT_ID/);
  assert.match(workflow, /Missing CLOUDFLARE_API_TOKEN secret/);
  assert.match(workflow, /Missing CLOUDFLARE_ACCOUNT_ID secret/);
});

test('deploy uses the repository Wrangler configuration', () => {
  assert.match(workflow, /wrangler@4 deploy --config wrangler\.jsonc/);
});

test('CI uses version-matched preinstalled browsers and dependencies without skipping any tests', () => {
  const validate = workflow.slice(workflow.indexOf('  validate:'), workflow.indexOf('  deploy:'));
  const version = validate.match(/PLAYWRIGHT_VERSION: "([^"]+)"/)?.[1];
  assert.equal(version, '1.51.1');
  assert.ok(validate.includes('image: mcr.microsoft.com/playwright:v'+version+'-noble'));
  assert.ok(validate.includes('runs-on: ubuntu-24.04'));
  assert.ok(validate.includes('options: --ipc=host'));
  assert.ok(validate.includes('shell: bash'));
  assert.ok(validate.includes('PLAYWRIGHT_BROWSERS_PATH: /ms-playwright'));
  assert.ok(validate.includes('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1"'));
  assert.ok(validate.includes('path: ~/.npm/_cacache'));
  assert.ok(validate.includes('playwright@$PLAYWRIGHT_VERSION'));
  assert.ok(validate.includes('engine.launch({headless:true})'));
  assert.ok(validate.includes('node scripts/garage-browser-smoke.mjs'));
  assert.ok(validate.includes('Build pinned V9 recovery baseline'));
  assert.ok(validate.includes('npm test'));
  assert.ok(validate.includes('deploy --dry-run'));
  assert.ok(validate.includes('timeout-minutes: 40'));
  assert.doesNotMatch(validate, /install-deps|playwright install chromium|\.cache\/ms-playwright/);
  assert.doesNotMatch(validate, /if:[^\n]*cache-hit/);
  assert.doesNotMatch(validate, /path:[^\n]*node_modules/);
  assert.doesNotMatch(workflow.slice(workflow.indexOf('  deploy:')), /image: mcr\.microsoft\.com\/playwright/);
});

test('container recovery trusts only the checked-out workspace before Git operations', () => {
  const recovery = workflow.slice(workflow.indexOf('      - name: Build pinned V9 recovery baseline'), workflow.indexOf('      - name: Run isolated mobile browser lifecycle'));
  const trust = recovery.indexOf('git config --global --add safe.directory "$GITHUB_WORKSPACE"');
  assert.ok(trust >= 0 && trust < recovery.indexOf('git fetch --no-tags'));
  assert.doesNotMatch(workflow, /safe\.directory\s+['"]?\*/);
  assert.ok(recovery.includes('git archive 4a2d43c5cdc8e6e98c72e03a57871a0ace4a5334'));
});

test('production deployment preserves the protected factory corpus and verifies original images', () => {
  const production = workflow.slice(workflow.indexOf('  deploy:'), workflow.indexOf('  # Event-driven'));
  for (const name of ['FACTORY_ACCESS_ISSUER','FACTORY_ACCESS_AUD']) {
    assert.ok(production.includes('vars.'+name));
    assert.ok(production.includes('--var "'+name+':$'+name+'"'));
  }
  assert.ok(production.includes('Production Access service credentials required'));
  assert.ok(production.indexOf('Production Access audience required') < production.indexOf('wrangler@4 deploy --config'));
  assert.ok(production.includes("FACTORY_ACCESS_DIAGNOSTICS:false"));
  assert.ok(production.includes('/api/factory-corpus/manifest.json'));
  assert.ok(production.includes('subaru-crosstrek:page:14687'));
  assert.ok(production.includes('G11246458.png') && production.includes('G12399174.png'));
  assert.ok(production.includes('89504e470d0a1a0a'));
  assert.ok(production.includes('Anonymous production access not blocked'));
  assert.doesNotMatch(production, /curl[^\n]*--location|curl[^\n]*\s-L\s/);
});


test('active roadmap preview uses protected immutable audit before dedicated publication', () => {
  const preview=workflow.slice(workflow.indexOf('  deploy-preview:'));
  assert.ok(preview.includes("github.event.pull_request.head.ref == 'feat/v25-v28-roadmap'"));
  assert.ok(!preview.includes('fix-v23-8-1-factory-images'));
  assert.ok(preview.includes('feat/v25-v28-roadmap) ALIAS=preview-motornote'));
  const audit=preview.indexOf('node scripts/audit-scion-repair-packet.mjs');
  const publish=preview.indexOf('deploy --config wrangler.preview.jsonc --name motornote-preview');
  assert.ok(audit>=0 && publish>audit);
  assert.ok(preview.indexOf('node scripts/verify-persistent-preview.mjs',publish)>publish);
});


test('superseded roadmap CI cancels while main and production remain protected', () => {
  const concurrency=workflow.slice(workflow.indexOf('concurrency:'),workflow.indexOf('jobs:'));
  assert.ok(concurrency.includes('group: claude-manual-${{ github.head_ref || github.ref_name }}'));
  assert.ok(concurrency.includes("cancel-in-progress: ${{ (github.head_ref || github.ref_name) == 'feat/v25-v28-roadmap' }}"));
  assert.match(workflow, /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
});


test("activation is explicit, private, dry-run first, and cannot leak into default deployments",()=>{
 const production=workflow.slice(workflow.indexOf("  deploy:"),workflow.indexOf("  deploy-preview:"));
 assert.match(workflow,/default: disabled/);
 assert.match(workflow,/options:\s+\- disabled\s+\- verified-migration/);
 assert.ok(production.includes("secrets.MOTORNOTE_PRODUCTION_MIGRATION_AUDIT"));
 assert.ok(production.includes("secrets.GOOGLE_DRIVE_CLIENT_SECRET"));
 assert.ok(production.includes("secrets.GOOGLE_DRIVE_ENCRYPTION_KEY"));
 assert.ok(production.includes("Disabled deploy refused"));
 const activation=production.slice(production.indexOf("verified-migration)"));
 assert.ok(activation.indexOf("node scripts/prepare-production-config.mjs")<activation.indexOf("deploy --dry-run --config .motornote-production.generated.json"));
 assert.ok(activation.indexOf("deploy --dry-run --config .motornote-production.generated.json")<activation.indexOf("deploy --config .motornote-production.generated.json --secrets-file"));
 assert.ok(production.includes("rm -f .motornote-production.generated.json .motornote-production.secrets.json"));
 assert.ok(workflow.includes("node scripts/prepare-production-config.mjs --fixture"));
 assert.ok(!workflow.slice(workflow.indexOf("  deploy-preview:")).includes(".motornote-production.generated.json"));
});
