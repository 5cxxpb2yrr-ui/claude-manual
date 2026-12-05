import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/deploy-cloudflare.yml', import.meta.url), 'utf8');

test('production deployment is restricted to main', () => {
  assert.match(workflow, /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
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

test('production deploy includes its distinct Access configuration and retains anonymous denial', () => {
  const production = workflow.slice(workflow.indexOf('  deploy:'), workflow.indexOf('  development-handoff:'));
  const preview = workflow.slice(workflow.indexOf('  deploy-preview:'));
  const issuer = production.match(/--var 'FACTORY_ACCESS_ISSUER:(https:\/\/[a-z0-9-]+\.cloudflareaccess\.com)'/)?.[1];
  const audience = production.match(/--var 'FACTORY_ACCESS_AUD:([a-f0-9]{64})'/)?.[1];
  assert.ok(issuer && audience, 'Production must supply both verified Access identifiers');
  assert.ok(preview.includes("FACTORY_ACCESS_ISSUER:"+issuer));
  assert.notEqual(audience, preview.match(/--var 'FACTORY_ACCESS_AUD:([a-f0-9]{64})'/)?.[1]);
  assert.ok(production.includes("--var 'FACTORY_ACCESS_DIAGNOSTICS:false'"));
  assert.match(production, /claude-manual\.phillipstg\.workers\.dev\/api\/factory-corpus\/manifest\.json/);
  assert.match(production, /302\|401\|403\)/);
  assert.doesNotMatch(production, /CF-Access-Client-Secret|--location| -L /);
});
