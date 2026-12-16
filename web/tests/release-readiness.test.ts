import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseStagingFixture } from './staging-fixture.ts';

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

test('direct pushes to web trigger app and browser checks', () => {
  for (const path of ['.github/workflows/web-ci.yml', '.github/workflows/web-browser.yml']) {
    const workflow = read(path);
    assert.match(workflow, /\n  push:\n    branches: \[[^\n\]]*\bweb\b[^\n\]]*\]/, path);
    assert.match(workflow, /working-directory: web/);
  }
});

test('isolated staging has no scheduled jobs and leaves production jobs alone', () => {
  const staging = JSON.parse(read('web/vercel.staging.json'));
  const live = JSON.parse(read('web/vercel.json'));
  assert.deepEqual(staging.crons ?? [], []);
  assert.ok(live.crons.some((job: { path: string }) => job.path === '/api/site-scan'));
});

test('the web version selector and CI agree on Node 24', () => {
  assert.equal(read('web/.nvmrc').trim(), '24');
  assert.equal(JSON.parse(read('web/package.json')).engines.node, '24.x');
  for (const path of ['.github/workflows/web-ci.yml', '.github/workflows/web-browser.yml']) {
    assert.match(read(path), /node-version: 24/);
  }
});

test('a manual signed-in fixture refuses production, unconfigured and malformed targets', () => {
  const stage = 'https://studio-desk-staging.vercel.app';
  const cookie = 'sb-test-auth-token=synthetic';
  assert.deepEqual(parseStagingFixture(cookie, stage), { name: 'sb-test-auth-token', value: 'synthetic', origin: stage });
  for (const origin of [undefined, 'https://own-studio-desk.vercel.app', stage + '.example.org', stage + '/security']) {
    assert.equal(parseStagingFixture(cookie, origin), null);
  }
  for (const invalid of [undefined, 'token', 'token=two parts', 'token=value;']) {
    assert.equal(parseStagingFixture(invalid, stage), null);
  }
});

test('the code-only rollout branch runs CI without deploying to the connected Vercel project', () => {
  const config = JSON.parse(read('web/vercel.json'));
  assert.deepEqual(config.git.deploymentEnabled, { 'own/studio-desk-rollout': false, 'own/desk-v2-*': false });
  assert.match(read('.github/workflows/web-browser.yml'), /branches: \[web, 'own\/studio-desk-rollout'\]/);
  assert.match(read('.github/workflows/web-ci.yml'), /'own\/\*\*'/);
});
