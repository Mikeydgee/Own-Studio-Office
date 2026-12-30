import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const verifierSource = path.join(repoRoot, 'ops', 'verify-release.mjs');
const baselineName = '20261218085500_owner_saved_client_search.sql';
const rolloutName = '20261219000000_rollout_helpers.sql';
const candidateSha = 'a'.repeat(40);
const liveSha = 'b'.repeat(40);
const migrationFiles = {
  [baselineName]: 'select 1;\n',
  [rolloutName]: 'select 2;\n'
};
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');
const migrationHashes = Object.fromEntries(
  Object.entries(migrationFiles).map(([name, text]) => [name, hashOf(text)])
);
const tempDirs: string[] = [];

after(() => {
  for (const root of tempDirs) rmSync(root, { recursive: true, force: true });
});

function allFlags(mode: string): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: 28 }, (_, index) => [`F${String(index + 1).padStart(2, '0')}`, mode])
  );
}

function baseManifest(): Record<string, unknown> {
  return {
    version: 1,
    productionBranch: 'own/followup-release',
    commit: candidateSha,
    liveSha,
    parentDeployment: 'dpl_live',
    candidateDeployment: 'dpl_candidate',
    promotionHold: false,
    promotionDecision: 'approved for test',
    baselineMigration: baselineName,
    appliedMigrations: { ...migrationHashes },
    waivedMigrations: {},
    migrations: { ...migrationHashes },
    flagDefaults: allFlags('off'),
    productionFlags: allFlags('off'),
    testReports: ['web/tests/rollout-f01.test.ts'],
    signOff: {
      releaseLead: 'John',
      reviewer: 'Alex',
      approvedAt: '2026-12-17T00:00:00.000Z',
      status: 'approved'
    }
  };
}

function makeFixture(manifest: Record<string, unknown>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'release-gate-'));
  tempDirs.push(root);
  mkdirSync(path.join(root, 'ops'), { recursive: true });
  mkdirSync(path.join(root, 'web', 'supabase', 'migrations'), { recursive: true });
  copyFileSync(verifierSource, path.join(root, 'ops', 'verify-release.mjs'));
  for (const [name, content] of Object.entries(migrationFiles)) {
    writeFileSync(path.join(root, 'web', 'supabase', 'migrations', name), content);
  }
  writeFileSync(path.join(root, 'ops', 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return root;
}

function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string> = { NODE_ENV: process.env.NODE_ENV ?? 'test' };
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/^STUDIO_F\d+_MODE$/.test(key) || key.startsWith('RELEASE_')) continue;
    env[key] = value;
  }
  return { ...env, ...extra } as NodeJS.ProcessEnv;
}

function runVerifier(root: string, args: string[] = [], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [path.join(root, 'ops', 'verify-release.mjs'), '--json', ...args], {
    encoding: 'utf8',
    env: cleanEnv(env)
  });
  const body = result.stdout.trim() ? JSON.parse(result.stdout) : null;
  return { status: result.status, body, stderr: result.stderr };
}

function errorText(body: { errors: string[] }): string {
  return body.errors.join('\n');
}

test('release verifier accepts an approved, applied, flag-matched release', () => {
  const result = runVerifier(makeFixture(baseManifest()));
  assert.equal(result.status, 0);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.errors.length, 0);
});

test('release verifier exits non-zero for pending sign-off or a missing approval time', () => {
  const pending = baseManifest();
  pending.signOff = { releaseLead: 'John', reviewer: 'Alex', approvedAt: null, status: 'pending' };
  const pendingResult = runVerifier(makeFixture(pending));
  assert.notEqual(pendingResult.status, 0);
  assert.equal(pendingResult.body.ok, false);
  assert.match(errorText(pendingResult.body), /sign_off_not_approved:/);
  assert.match(errorText(pendingResult.body), /sign_off_approved_at_missing:/);
});

test('release verifier rejects unapplied migrations unless explicitly waived', () => {
  const unapplied = baseManifest();
  delete (unapplied.appliedMigrations as Record<string, string>)[rolloutName];
  const unappliedResult = runVerifier(makeFixture(unapplied));
  assert.notEqual(unappliedResult.status, 0);
  assert.ok((unappliedResult.body.errors as string[]).some(
    (error) => error.startsWith('unapplied_migration:') && error.includes(rolloutName)
  ));

  const waived = baseManifest();
  delete (waived.appliedMigrations as Record<string, string>)[rolloutName];
  waived.waivedMigrations = {
    [rolloutName]: { reason: 'not needed for pilot', approvedBy: 'Owner', approvedAt: '2026-12-17T00:00:00.000Z' }
  };
  const waivedResult = runVerifier(makeFixture(waived));
  assert.equal(waivedResult.status, 0);
  assert.equal(waivedResult.body.ok, true);
});

test('release verifier rejects environment flag drift and a promotion hold', () => {
  const directMismatch = runVerifier(makeFixture(baseManifest()), [], { STUDIO_F02_MODE: 'live' });
  assert.notEqual(directMismatch.status, 0);
  assert.match(errorText(directMismatch.body), /env_flag_mismatch: F02 env=live manifest=off\./);

  const jsonMismatch = runVerifier(makeFixture(baseManifest()), [], { RELEASE_ENV_FLAGS: JSON.stringify(allFlags('off')) });
  assert.equal(jsonMismatch.status, 0, 'matching JSON flags pass');

  const recorded = baseManifest();
  recorded.productionFlags = { ...allFlags('off'), F03: 'live' };
  const recordedResult = runVerifier(makeFixture(recorded));
  assert.notEqual(recordedResult.status, 0);
  assert.match(errorText(recordedResult.body), /env_flag_mismatch: F03 production=live manifest=off\./);

  const missing = runVerifier(makeFixture(baseManifest()), ['--check-env-flags']);
  assert.notEqual(missing.status, 0);
  assert.match(errorText(missing.body), /env_flags_missing:/);

  const missingByEnv = runVerifier(makeFixture(baseManifest()), [], { RELEASE_CHECK_ENV_FLAGS: '1' });
  assert.notEqual(missingByEnv.status, 0);
  assert.match(errorText(missingByEnv.body), /env_flags_missing:/);

  const emptyJson = runVerifier(makeFixture(baseManifest()), [], {
    RELEASE_CHECK_ENV_FLAGS: '1',
    RELEASE_ENV_FLAGS: ''
  });
  assert.notEqual(emptyJson.status, 0);
  assert.match(errorText(emptyJson.body), /env_flags_missing:/);

  const held = baseManifest();
  held.promotionHold = true;
  const heldResult = runVerifier(makeFixture(held));
  assert.notEqual(heldResult.status, 0);
  assert.match(errorText(heldResult.body), /promotion_held:/);
});

test('release verifier write mode preserves the hold and release records while updating the commit', () => {
  const manifest = { ...baseManifest(), promotionHold: true, promotionDecision: 'held for owner approval' };
  const root = makeFixture(manifest);
  const nextSha = 'c'.repeat(40);
  const result = runVerifier(root, ['--write'], { RELEASE_CANDIDATE_SHA: nextSha });
  assert.notEqual(result.status, 0, 'the hold still fails verification after writing');
  assert.match(errorText(result.body), /promotion_held:/);
  const written = JSON.parse(readFileSync(path.join(root, 'ops', 'release-manifest.json'), 'utf8'));
  assert.equal(written.commit, nextSha);
  assert.equal(written.productionBranch, 'own/followup-release');
  assert.equal(written.candidateDeployment, 'dpl_candidate');
  assert.equal(written.promotionHold, true);
  assert.equal(written.promotionDecision, 'held for owner approval');
  assert.deepEqual(written.productionFlags, allFlags('off'));
  assert.deepEqual(written.waivedMigrations, {});
});
