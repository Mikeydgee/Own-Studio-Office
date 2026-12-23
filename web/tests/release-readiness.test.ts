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

test('the release hold disables Vercel auto-deploys and runs browser and CI checks', () => {
  const config = JSON.parse(read('web/vercel.json'));
  assert.deepEqual(config.git.deploymentEnabled, {
    'own/studio-desk-rollout': false,
    'own/desk-v2-*': false,
    'own/followup-release': false
  });
  assert.match(read('.github/workflows/web-browser.yml'), /branches: \[web, 'own\/studio-desk-rollout', 'own\/followup-release'\]/);
  assert.match(read('.github/workflows/web-ci.yml'), /'own\/\*\*'/);
  assert.match(read('.github/workflows/web-ci.yml'), /refs\/heads\/own\/followup-release/);
});

test('the CI release gate fails closed when the production env flag variable is missing', () => {
  const workflow = read('.github/workflows/web-ci.yml');
  assert.match(workflow, /RELEASE_CHECK_ENV_FLAGS: '1'/);
  assert.doesNotMatch(workflow, /RELEASE_ENV_FLAGS_JSON\s*!=\s*''/);
  assert.match(workflow, /RELEASE_ENV_FLAGS: \$\{\{ vars\.RELEASE_ENV_FLAGS_JSON \}\}/);
  assert.match(workflow, /if \[ -z "\$RELEASE_ENV_FLAGS" \]; then/);
  assert.match(workflow, /Repository variable RELEASE_ENV_FLAGS_JSON is missing or empty\./);
});

test('the release manifest records the approved rollout and promoted deployments', () => {
  const manifest = JSON.parse(read('ops/release-manifest.json'));
  assert.equal(manifest.productionBranch, 'main');
  assert.equal(manifest.commit, '49b9bd32f9182e0fbb49ac209490e27a4e88de66');
  assert.equal(manifest.liveSha, '49b9bd32f9182e0fbb49ac209490e27a4e88de66');
  assert.equal(manifest.parentDeployment, 'dpl_H4TvTEquKUE4DoE5WEMmpufkAVA9');
  assert.equal(manifest.candidateDeployment, 'dpl_BjvgQ7DXMgqksEY27RRrAD9566Tt');
  assert.equal(manifest.promotionHold, false);
  assert.match(manifest.promotionDecision, /promoted/);
  assert.equal(manifest.signOff.status, 'approved');
  assert.equal(manifest.signOff.reviewer, 'Mike Grant');
  assert.notEqual(manifest.signOff.reviewer, manifest.signOff.releaseLead);
  assert.ok(Number.isFinite(Date.parse(manifest.signOff.approvedAt)));
  assert.deepEqual(manifest.productionFlags, manifest.flagDefaults);
  assert.deepEqual(manifest.waivedMigrations, {});
  for (const name of Object.keys(manifest.migrations).filter((entry) => entry.startsWith('20261219') || entry.startsWith('20261223'))) {
    assert.equal(manifest.appliedMigrations[name], manifest.migrations[name], name);
  }
  assert.equal(manifest.appliedMigrations['20261223000100_response_deadline_alerts.sql'],
    '7cbfbe201194ec02bb1f6b7a9b35498c965d2f5c2eb9f6ff3cd88da45fad989b');
  assert.equal(manifest.appliedMigrations['20261223000200_booking_attribution.sql'],
    'cd8dca7eb15169db42c8c12df1beceb1eb74778470a33f27d6c81413e9a21201');
  assert.equal(manifest.appliedMigrations['20261223000300_cron_rollout_reliability.sql'],
    'a99d1c683a60e25b47f57215f161f3dd4ae54299c60855fb1f990282d3f3a474');
  assert.equal(manifest.appliedMigrations['20261223000400_usage_reservation_cleanup.sql'],
    'a9fbbd3cf8a8cd3dcd98176e302c19d90b3148718480d2a72ec570db47ea50e9');
});
