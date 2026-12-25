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
  assert.equal(manifest.commit, '2c2d1b2dcd2c76fe45d3eaefbfeff68d451037cd');
  assert.equal(manifest.liveSha, '2c2d1b2dcd2c76fe45d3eaefbfeff68d451037cd');
  assert.equal(manifest.parentDeployment, 'dpl_CKBodktLa4fb8SAkoDi6Apbw1JAG');
  assert.equal(manifest.candidateDeployment, 'dpl_6ZyW3rwvk93pmzAueEwsDJCkCsHs');
  assert.equal(manifest.promotionHold, false);
  assert.match(manifest.promotionDecision, /promoted/);
  assert.equal(manifest.signOff.status, 'approved');
  assert.equal(manifest.signOff.reviewer, 'Mike Grant');
  assert.notEqual(manifest.signOff.reviewer, manifest.signOff.releaseLead);
  assert.ok(Number.isFinite(Date.parse(manifest.signOff.approvedAt)));
  assert.deepEqual(manifest.productionFlags, manifest.flagDefaults);
  assert.deepEqual(manifest.waivedMigrations, {});
  for (const name of Object.keys(manifest.migrations).filter((entry) => entry.startsWith('20261219') || entry.startsWith('20261223') || entry.startsWith('20261224') || entry.startsWith('20261225'))) {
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
  assert.equal(manifest.appliedMigrations['20261223010100_booking_closures.sql'],
    '3ac4ce00c7d03a078fc67a01a2a5c2eaea5490abf4bda92fbc80c16911a9b0cf');
  assert.equal(manifest.appliedMigrations['20261223010200_booking_token_hash.sql'],
    '78c65a911a0bc962f0ec63d4ad61085422b47f8c0768e1978521f2177791d33c');
  assert.equal(manifest.appliedMigrations['20261223010400_booking_reschedule_service.sql'],
    '0d5e578559ee46260a49099ab6dfbe89828dec5eecff06bf82f55919647c715c');
  assert.equal(manifest.appliedMigrations['20261223020100_client_link_audit_soft_revoke.sql'],
    'f06497d6f49cf7eac1d73d720a441dc76b14df2c4223233975b511f14f73d626');
  assert.equal(manifest.appliedMigrations['20261223020200_client_decision_notices.sql'],
    'c64903ac9e9ae2a467789bbd86d709b6eda985565f2cc1f5f343ca5b6615e5b2');
  assert.equal(manifest.appliedMigrations['20261223030100_variation_impact_wiring.sql'],
    'bf2d22fc1627d9cc9c806d0ae614cd02604564986775e7c0d696eeaaaf915e69');
  assert.equal(manifest.appliedMigrations['20261223030200_content_evidence.sql'],
    'bfbd2735f1aa2617d6c12f9ae579cadeee9a2ca15cb5f6dd051a4634d26e64c4');
  assert.equal(manifest.appliedMigrations['20261223030300_enquiry_source_ingest.sql'],
    '2e21fa433eeb5db976f9a87e61940cf9c476d2a5988d61f444aae476382fae88');
  assert.equal(manifest.appliedMigrations['20261223040100_legacy_session_gate.sql'],
    'ff01d5c8baf72cc0eb3aaa82bff962f41b9de30c1bf230f86b04b27adcb92f2d');
  assert.equal(manifest.appliedMigrations['20261223040200_mail_api_scopes.sql'],
    '298edc7651b5b585ad654a2852948e881d88085cb20971a84c93c9ddabe797cb');
  assert.equal(manifest.appliedMigrations['20261224000000_chat_followup_kind.sql'],
    '975a6d2dd2e424ba38154790ffc5e1e18765b2d903b73714288872f45f6479c6');
  assert.equal(manifest.appliedMigrations['20261224010000_chat_followup_reads.sql'],
    '2c5e89acdd2db6c1e3f0ac4ebf797beaf1529ba9e146f7cb9afdccccb636955f');
  assert.equal(manifest.appliedMigrations['20261225000000_chat_suggestions.sql'],
    '873057ceb92fdbe7b8e26dbbab90d857674efc8c71483d75935d119db7f47111');
  assert.equal(manifest.appliedMigrations['20261225010000_memory_reply_undo.sql'],
    'ccf992f566141083a626c843e74cf72d5d024875baf8729e6f0412bdd786b364');
});
