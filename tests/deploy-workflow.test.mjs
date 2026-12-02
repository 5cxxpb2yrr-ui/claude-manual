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

test('CI caches version-matched browser binaries and npm downloads without skipping OS dependencies or browser tests', () => {
  const validate = workflow.slice(workflow.indexOf('  validate:'), workflow.indexOf('  deploy:'));
  assert.ok(validate.includes('PLAYWRIGHT_VERSION: "1.51.1"'));
  assert.ok(validate.includes('runs-on: ubuntu-24.04'));
  assert.ok(validate.includes('path: ~/.npm/_cacache'));
  assert.ok(validate.includes('path: ~/.cache/ms-playwright'));
  assert.ok(validate.includes('motornote-playwright-v1-ubuntu-24.04-'));
  assert.ok(validate.includes('install-deps chromium webkit'));
  assert.ok(validate.includes('playwright install chromium webkit'));
  assert.ok(validate.includes('engine.launch({headless:true})'));
  assert.ok(validate.includes('node scripts/garage-browser-smoke.mjs'));
  assert.ok(validate.includes('timeout-minutes: 40'));
  assert.doesNotMatch(validate, /if:[^\n]*cache-hit/);
  assert.doesNotMatch(validate, /path:[^\n]*node_modules/);
});
