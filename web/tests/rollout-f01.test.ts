import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyRelease,
  verifyReleaseManifest,
  BASELINE_MIGRATION,
  RELEASE_FEATURES,
  type ReleaseContext
} from '../lib/rollout/f01-release.ts';

const CANDIDATE = 'a'.repeat(40);
const LIVE = 'b'.repeat(40);
const BASELINE_HASH = '1'.repeat(64);
const NEW_HASH = '2'.repeat(64);
const MIGRATIONS = {
  [BASELINE_MIGRATION]: BASELINE_HASH,
  '20261219000000_rollout_helpers.sql': NEW_HASH
};
const APPLIED = { [BASELINE_MIGRATION]: BASELINE_HASH };

function baseContext(): ReleaseContext {
  return {
    manifest: {
      commit: CANDIDATE,
      liveSha: LIVE,
      parentDeployment: 'own-studio-desk@live',
      baselineMigration: BASELINE_MIGRATION,
      appliedMigrations: APPLIED,
      migrations: MIGRATIONS,
      flagDefaults: { F01: 'live', F02: 'pilot' },
      testReports: ['web/tests/rollout-f01.test.ts'],
      signOff: {
        releaseLead: 'John',
        reviewer: 'Alex',
        approvedAt: '2026-12-16T00:00:00.000Z',
        status: 'approved'
      }
    },
    appliedMigrations: APPLIED,
    migrations: MIGRATIONS,
    isDescendant: true
  };
}

function codes(result: ReturnType<typeof verifyRelease>): string[] {
  return result.drift.map((item) => item.code);
}

test('F01 accepts a valid descendant release and returns the manifest shape', () => {
  const result = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, baseContext());
  assert.equal(result.ok, true);
  assert.equal(result.drift.length, 0);
  assert.ok(result.manifest);
  const manifest = result.manifest!;
  assert.equal(manifest.version, 1);
  assert.equal(manifest.commit, CANDIDATE);
  assert.equal(manifest.liveSha, LIVE);
  assert.equal(manifest.parentDeployment, 'own-studio-desk@live');
  assert.equal(manifest.baselineMigration, BASELINE_MIGRATION);
  assert.deepEqual(manifest.migrations, MIGRATIONS);
  assert.deepEqual(manifest.appliedMigrations, APPLIED);
  assert.equal(manifest.flagDefaults.F01, 'live');
  assert.equal(manifest.flagDefaults.F02, 'pilot');
  assert.equal(manifest.flagDefaults.F03, 'off');
  assert.equal(Object.keys(manifest.flagDefaults).length, RELEASE_FEATURES.length);
  assert.deepEqual(manifest.testReports, ['web/tests/rollout-f01.test.ts']);
  assert.equal(manifest.signOff.releaseLead, 'John');
  assert.equal(manifest.signOff.reviewer, 'Alex');
  assert.equal(manifest.signOff.status, 'approved');
});

test('F01 is deterministic for the same inputs', () => {
  const first = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, baseContext());
  const second = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, baseContext());
  assert.deepEqual(first, second);
});

test('F01 rejects a missing baseline migration', () => {
  const context = baseContext();
  const withoutBaseline = { '20261219000000_rollout_helpers.sql': NEW_HASH };
  context.migrations = withoutBaseline;
  context.appliedMigrations = {};
  context.manifest = { ...context.manifest!, migrations: withoutBaseline, appliedMigrations: {} };
  const result = verifyRelease(CANDIDATE, LIVE, withoutBaseline, context);
  assert.equal(result.ok, false);
  assert.equal(result.manifest, null);
  assert.ok(codes(result).includes('missing_baseline_migration'));
});

test('F01 rejects modified applied SQL', () => {
  const context = baseContext();
  const changed = { ...MIGRATIONS, [BASELINE_MIGRATION]: 'f'.repeat(64) };
  context.migrations = changed;
  context.manifest = { ...context.manifest!, migrations: changed };
  const result = verifyRelease(CANDIDATE, LIVE, changed, context);
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes('modified_applied_migration'));
  assert.ok(result.drift.some((item) => item.path === BASELINE_MIGRATION));
});

test('F01 rejects a non-descendant release', () => {
  const context = baseContext();
  context.isDescendant = false;
  const result = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, context);
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes('non_descendant_release'));

  const mergeBaseContext = baseContext();
  mergeBaseContext.ancestry = { isDescendant: true, mergeBase: 'c'.repeat(40) };
  const mergeBaseResult = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, mergeBaseContext);
  assert.equal(mergeBaseResult.ok, false);
  assert.ok(codes(mergeBaseResult).includes('non_descendant_release'));
});

test('F01 rejects missing required manifest fields', () => {
  const noSignOff = baseContext();
  delete (noSignOff.manifest as Record<string, unknown>).signOff;
  assert.ok(codes(verifyRelease(CANDIDATE, LIVE, MIGRATIONS, noSignOff)).includes('sign_off_missing'));

  const noParent = baseContext();
  delete (noParent.manifest as Record<string, unknown>).parentDeployment;
  assert.ok(codes(verifyRelease(CANDIDATE, LIVE, MIGRATIONS, noParent)).includes('parent_deployment_missing'));

  const noReports = baseContext();
  delete (noReports.manifest as Record<string, unknown>).testReports;
  assert.ok(codes(verifyRelease(CANDIDATE, LIVE, MIGRATIONS, noReports)).includes('test_reports_missing'));

  const noMigrations = baseContext();
  delete (noMigrations.manifest as Record<string, unknown>).migrations;
  noMigrations.migrations = null;
  assert.ok(codes(verifyRelease(CANDIDATE, LIVE, null, noMigrations)).includes('migrations_missing'));
});

test('F01 rejects invalid flag defaults and unknown flags', () => {
  const invalid = baseContext();
  invalid.manifest = { ...invalid.manifest!, flagDefaults: { F01: 'on' } };
  const invalidResult = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, invalid);
  assert.equal(invalidResult.ok, false);
  assert.ok(codes(invalidResult).includes('invalid_flag_default'));

  const unknown = baseContext();
  unknown.manifest = { ...unknown.manifest!, flagDefaults: { F99: 'live' } };
  const unknownResult = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, unknown);
  assert.equal(unknownResult.ok, false);
  assert.ok(codes(unknownResult).includes('unknown_flag'));
});

test('F01 rejects schema drift and accepts matching schema hashes', () => {
  const context = baseContext();
  context.liveSchema = { 'public.studio_projects': 'a'.repeat(64), 'public.studio_tasks': 'b'.repeat(64) };
  context.candidateSchema = { 'public.studio_projects': 'a'.repeat(64), 'public.studio_tasks': 'c'.repeat(64) };
  const result = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, context);
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes('schema_drift'));
  assert.ok(result.drift.some((item) => item.path === 'public.studio_tasks'));

  const matching = baseContext();
  matching.liveSchema = { 'public.studio_projects': 'a'.repeat(64) };
  matching.candidateSchema = { 'public.studio_projects': 'a'.repeat(64) };
  const matchingResult = verifyRelease(CANDIDATE, LIVE, MIGRATIONS, matching);
  assert.equal(matchingResult.ok, true);
  assert.deepEqual(matchingResult.manifest?.schemaHashes, matching.candidateSchema);
});

test('F01 rejects commit mismatch and missing sign-off reviewer', () => {
  const mismatch = baseContext();
  mismatch.manifest = { ...mismatch.manifest!, commit: 'c'.repeat(40) };
  assert.ok(codes(verifyRelease(CANDIDATE, LIVE, MIGRATIONS, mismatch)).includes('commit_mismatch'));

  const sameReviewer = baseContext();
  sameReviewer.manifest = {
    ...sameReviewer.manifest!,
    signOff: { releaseLead: 'John', reviewer: 'john' }
  };
  assert.ok(codes(verifyRelease(CANDIDATE, LIVE, MIGRATIONS, sameReviewer)).includes('reviewer_not_independent'));
});

test('F01 verifyReleaseManifest returns the manifest or the drift list', () => {
  const ok = verifyReleaseManifest(CANDIDATE, LIVE, MIGRATIONS, baseContext());
  assert.ok(!Array.isArray(ok));
  assert.equal((ok as { commit: string }).commit, CANDIDATE);

  const bad = baseContext();
  bad.isDescendant = false;
  const drift = verifyReleaseManifest(CANDIDATE, LIVE, MIGRATIONS, bad);
  assert.ok(Array.isArray(drift));
  assert.ok((drift as Array<{ code: string }>).some((item) => item.code === 'non_descendant_release'));
});
