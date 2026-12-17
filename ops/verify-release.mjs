#!/usr/bin/env node
/**
 * F01 release manifest gate.
 * No dependencies, no network. Run from anywhere:
 *   node ops/verify-release.mjs
 *   node ops/verify-release.mjs --json
 *   node ops/verify-release.mjs --write
 *   RELEASE_CHECK_ENV_FLAGS=1 RELEASE_ENV_FLAGS_FILE=flags.json node ops/verify-release.mjs
 *
 * Verification requires an approved sign-off with approvedAt, every migration
 * recorded as applied or explicitly waived, productionFlags matching
 * flagDefaults, an actual environment comparison when requested or supplied,
 * and promotionHold cleared by the owner.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'ops', 'release-manifest.json');
const MIGRATIONS_DIR = path.join(ROOT, 'web', 'supabase', 'migrations');
const SCHEMA_HASHES_PATH = path.join(ROOT, 'ops', 'schema-hashes.json');

const FEATURES = [
  'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10',
  'F11', 'F12', 'F13', 'F14', 'F15', 'F16', 'F17', 'F18', 'F19', 'F20',
  'F21', 'F22', 'F23', 'F24', 'F25', 'F26', 'F27', 'F28'
];
const MODES = ['off', 'shadow', 'pilot', 'live'];
const BASELINE_MIGRATION = '20261218085500_owner_saved_client_search.sql';
const BASELINE_LIVE_SHA = 'bc8ac733e9d063d6d4c99c39a21646018b1fec18';
const DEFAULT_PRODUCTION_BRANCH = 'own/followup-release';
const DEFAULT_TEST_REPORTS = [
  'web/tests/rollout-f01.test.ts',
  'web/tests/rollout-f02-f12.test.ts',
  'web/tests/rollout-f13-f20.test.ts',
  'web/tests/rollout-f21-f28.test.ts',
  'web/tests/rollout-db.test.ts',
  'web/tests/security.test.ts'
];
const DEFAULT_SIGN_OFF = {
  releaseLead: 'John',
  reviewer: 'Independent reviewer',
  approvedAt: null,
  status: 'pending'
};
const FLAG_DEFAULT_CODES = {
  invalidObject: 'flag_defaults_invalid',
  invalidObjectMessage: 'Flag defaults must be an object.',
  unknown: 'unknown_flag',
  invalid: 'invalid_flag_default'
};
const PRODUCTION_FLAG_CODES = {
  invalidObject: 'production_flags_invalid',
  invalidObjectMessage: 'Production flags must be an object.',
  unknown: 'unknown_production_flag',
  invalid: 'invalid_production_flag'
};
const ENV_FLAG_CODES = {
  invalidObject: 'env_flags_invalid',
  invalidObjectMessage: 'Environment flags must be an object.',
  unknown: 'unknown_env_flag',
  invalid: 'invalid_env_flag'
};

const args = new Set(process.argv.slice(2));
const writeMode = args.has('--write');
const jsonMode = args.has('--json');
const requireAncestry = process.env.RELEASE_REQUIRE_ANCESTRY === '1';
const envFlagCheckRequested = args.has('--check-env-flags') || process.env.RELEASE_CHECK_ENV_FLAGS === '1';

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSha(value) {
  return typeof value === 'string' && /^[0-9a-f]{7,40}$/i.test(value);
}

function isValidTimestamp(value) {
  return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value));
}

function basename(value) {
  return value.replace(/\\/g, '/').split('/').pop() ?? value;
}

function listMigrations() {
  if (!existsSync(MIGRATIONS_DIR)) return {};
  const out = {};
  for (const name of readdirSync(MIGRATIONS_DIR).filter((entry) => entry.endsWith('.sql')).sort()) {
    out[name] = sha256File(path.join(MIGRATIONS_DIR, name));
  }
  return out;
}

function git(argsList) {
  const result = spawnSync('git', argsList, { cwd: ROOT, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
    error: result.error ?? null
  };
}

function gitHead() {
  const result = git(['rev-parse', 'HEAD']);
  return result.status === 0 && isSha(result.stdout) ? result.stdout.toLowerCase() : null;
}

function candidateFromEnvOrGit() {
  const envSha = process.env.RELEASE_CANDIDATE_SHA || process.env.GITHUB_SHA;
  if (envSha && isSha(envSha.trim())) return envSha.trim().toLowerCase();
  return gitHead();
}

function normalizeFlagMap(input, errors, codes) {
  const flags = Object.fromEntries(FEATURES.map((feature) => [feature, 'off']));
  if (input === undefined || input === null) return flags;
  if (!isRecord(input)) {
    errors.push(`${codes.invalidObject}: ${codes.invalidObjectMessage}`);
    return flags;
  }
  for (const [key, raw] of Object.entries(input)) {
    if (!FEATURES.includes(key)) {
      errors.push(`${codes.unknown}: Unknown feature flag ${key}.`);
      continue;
    }
    const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!MODES.includes(value)) {
      errors.push(`${codes.invalid}: Flag ${key} must be one of off, shadow, pilot or live.`);
      continue;
    }
    flags[key] = value;
  }
  return flags;
}

function normalizeParentDeployment(input) {
  if (typeof input === 'string' && input.trim()) return input.trim();
  if (isRecord(input)) {
    if (typeof input.id === 'string' && input.id.trim()) return input.id.trim();
    if (typeof input.url === 'string' && input.url.trim()) return input.url.trim();
  }
  return null;
}

function validateSignOff(input, errors, { requireApproved = false } = {}) {
  if (!isRecord(input)) {
    errors.push('sign_off_missing: Release sign-off is required.');
    return null;
  }
  const leadRaw = input.releaseLead ?? input.lead ?? input.approvedBy;
  const reviewerRaw = input.reviewer ?? input.independentReviewer ?? input.secondReviewer;
  const lead = typeof leadRaw === 'string' ? leadRaw.trim() : '';
  const reviewer = typeof reviewerRaw === 'string' ? reviewerRaw.trim() : '';
  if (!lead) errors.push('sign_off_incomplete: Release lead is required.');
  if (!reviewer) errors.push('sign_off_incomplete: Independent reviewer is required.');
  if (lead && reviewer && lead.toLowerCase() === reviewer.toLowerCase()) {
    errors.push('reviewer_not_independent: Release lead and reviewer must be different people.');
  }
  const status = typeof input.status === 'string' && input.status.trim()
    ? input.status.trim().toLowerCase() : 'pending';
  const approvedAt = typeof input.approvedAt === 'string' && input.approvedAt.trim()
    ? input.approvedAt.trim() : null;
  if (requireApproved) {
    if (status !== 'approved') {
      errors.push('sign_off_not_approved: Release sign-off status must be approved.');
    }
    if (!isValidTimestamp(approvedAt)) {
      errors.push('sign_off_approved_at_missing: Release sign-off approvedAt must be a valid timestamp.');
    }
  }
  if (!lead || !reviewer || lead.toLowerCase() === reviewer.toLowerCase()) return null;
  return { releaseLead: lead, reviewer, approvedAt, status };
}

function normalizeWaivedMigrations(input, current, errors) {
  const waivers = {};
  if (input === undefined || input === null) return waivers;
  if (!isRecord(input)) {
    errors.push('waived_migrations_invalid: waivedMigrations must be an object.');
    return waivers;
  }
  for (const [rawName, rawWaiver] of Object.entries(input)) {
    const name = basename(rawName);
    if (!(name in current)) {
      errors.push(`unknown_waived_migration: Waived migration ${name} is not present in the candidate.`);
      continue;
    }
    if (!isRecord(rawWaiver)) {
      errors.push(`invalid_migration_waiver: Waiver for ${name} must be an object.`);
      continue;
    }
    const reason = typeof rawWaiver.reason === 'string' ? rawWaiver.reason.trim() : '';
    const approvedBy = typeof rawWaiver.approvedBy === 'string' ? rawWaiver.approvedBy.trim() : '';
    const approvedAt = typeof rawWaiver.approvedAt === 'string' ? rawWaiver.approvedAt.trim() : '';
    if (!reason || !approvedBy || !isValidTimestamp(approvedAt)) {
      errors.push(`invalid_migration_waiver: Waiver for ${name} needs reason, approvedBy and a valid approvedAt.`);
      continue;
    }
    waivers[name] = { reason, approvedBy, approvedAt };
  }
  return Object.fromEntries(Object.entries(waivers).sort(([a], [b]) => a.localeCompare(b)));
}

function readEnvFlagSource(errors) {
  const directKeys = FEATURES.map((feature) => `STUDIO_${feature}_MODE`);
  const hasDirect = directKeys.some((key) => Object.prototype.hasOwnProperty.call(process.env, key));
  const jsonRaw = process.env.RELEASE_ENV_FLAGS;
  const filePath = process.env.RELEASE_ENV_FLAGS_FILE;
  const hasJson = typeof jsonRaw === 'string' && jsonRaw.trim().length > 0;
  const hasFile = typeof filePath === 'string' && filePath.trim().length > 0;
  if (!hasDirect && !hasJson && !hasFile) return { provided: false, flags: null };

  const raw = {};
  for (const feature of FEATURES) {
    const key = `STUDIO_${feature}_MODE`;
    if (process.env[key] !== undefined) raw[feature] = process.env[key];
  }
  const mergeObject = (input, label) => {
    if (!isRecord(input)) {
      errors.push(`env_flags_invalid: ${label} must be a JSON object.`);
      return;
    }
    for (const [key, value] of Object.entries(input)) {
      const feature = key.startsWith('STUDIO_') && key.endsWith('_MODE') ? key.slice(7, -5) : key;
      raw[feature] = value;
    }
  };
  if (hasJson) {
    try {
      mergeObject(JSON.parse(jsonRaw), 'RELEASE_ENV_FLAGS');
    } catch (error) {
      errors.push(`env_flags_invalid: RELEASE_ENV_FLAGS is not valid JSON: ${error.message}`);
    }
  }
  if (hasFile) {
    const resolved = path.resolve(process.cwd(), filePath.trim());
    if (!existsSync(resolved)) {
      errors.push(`env_flags_file_missing: ${filePath.trim()} does not exist.`);
    } else {
      try {
        mergeObject(JSON.parse(readFileSync(resolved, 'utf8')), filePath.trim());
      } catch (error) {
        errors.push(`env_flags_invalid: ${filePath.trim()} is not valid JSON: ${error.message}`);
      }
    }
  }
  return { provided: true, flags: normalizeFlagMap(raw, errors, ENV_FLAG_CODES) };
}

function readManifest() {
  if (!existsSync(MANIFEST_PATH)) return null;
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  } catch (error) {
    throw new Error(`ops/release-manifest.json is not valid JSON: ${error.message}`);
  }
}

function writeManifest(manifest) {
  mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function buildManifestForWrite(existing) {
  const errors = [];
  const current = listMigrations();
  if (Object.keys(current).length === 0) {
    return { manifest: null, errors: ['migrations_missing: No SQL migrations found.'] };
  }
  const baselineMigration = typeof existing?.baselineMigration === 'string' && existing.baselineMigration.trim()
    ? basename(existing.baselineMigration.trim()) : BASELINE_MIGRATION;
  if (!(baselineMigration in current)) {
    errors.push(`missing_baseline_migration: Baseline migration ${baselineMigration} is missing.`);
  }
  const liveSha = typeof existing?.liveSha === 'string' && isSha(existing.liveSha)
    ? existing.liveSha.toLowerCase() : BASELINE_LIVE_SHA;
  const commit = candidateFromEnvOrGit();
  if (!commit) errors.push('commit_missing: Cannot resolve candidate commit SHA.');

  let appliedMigrations;
  if (isRecord(existing?.appliedMigrations) && Object.keys(existing.appliedMigrations).length > 0) {
    appliedMigrations = {};
    for (const [rawName, rawHash] of Object.entries(existing.appliedMigrations)) {
      const name = basename(rawName);
      if (typeof rawHash !== 'string') {
        errors.push(`applied_migrations_invalid: Applied migration ${name} has a non-string hash.`);
        continue;
      }
      const hash = rawHash.toLowerCase();
      if (!(name in current)) {
        errors.push(`missing_applied_migration: Applied migration ${name} is missing from the candidate.`);
        continue;
      }
      if (current[name] !== hash) {
        errors.push(`modified_applied_migration: Applied migration ${name} was modified.`);
        continue;
      }
      appliedMigrations[name] = hash;
    }
    appliedMigrations = Object.fromEntries(Object.entries(appliedMigrations).sort(([a], [b]) => a.localeCompare(b)));
  } else {
    appliedMigrations = Object.fromEntries(
      Object.entries(current).filter(([name]) => name <= baselineMigration)
    );
  }

  const waivedMigrations = normalizeWaivedMigrations(existing?.waivedMigrations, current, errors);
  for (const name of Object.keys(waivedMigrations)) {
    if (name in appliedMigrations) {
      errors.push(`migration_waiver_conflict: Migration ${name} is both applied and waived.`);
    }
    if (name === baselineMigration) {
      errors.push(`baseline_migration_waived: Baseline migration ${baselineMigration} cannot be waived.`);
    }
  }

  const flagDefaults = normalizeFlagMap(existing?.flagDefaults, errors, FLAG_DEFAULT_CODES);
  let productionFlags;
  if (existing === null) {
    productionFlags = { ...flagDefaults };
  } else if (existing.productionFlags === undefined || existing.productionFlags === null) {
    errors.push('production_flags_missing: Record productionFlags from the production environment.');
    productionFlags = { ...flagDefaults };
  } else {
    productionFlags = normalizeFlagMap(existing.productionFlags, errors, PRODUCTION_FLAG_CODES);
  }

  let productionBranch;
  if (existing === null) {
    productionBranch = DEFAULT_PRODUCTION_BRANCH;
  } else if (typeof existing.productionBranch === 'string' && existing.productionBranch.trim()) {
    productionBranch = existing.productionBranch.trim();
  } else {
    errors.push('production_branch_missing: Manifest productionBranch is required.');
    productionBranch = DEFAULT_PRODUCTION_BRANCH;
  }

  let candidateDeployment = null;
  const deploymentFromEnv = (process.env.RELEASE_CANDIDATE_DEPLOYMENT || process.env.VERCEL_DEPLOYMENT_ID || '').trim();
  if (deploymentFromEnv) {
    candidateDeployment = deploymentFromEnv;
  } else if (existing === null) {
    candidateDeployment = null;
  } else if (typeof existing.candidateDeployment === 'string' && existing.candidateDeployment.trim()) {
    candidateDeployment = existing.candidateDeployment.trim();
  } else {
    errors.push('candidate_deployment_missing: Manifest candidateDeployment is required.');
  }

  let promotionHold = false;
  if (existing !== null && existing.promotionHold !== undefined) {
    if (typeof existing.promotionHold !== 'boolean') {
      errors.push('promotion_hold_invalid: promotionHold must be a boolean.');
    } else {
      promotionHold = existing.promotionHold;
    }
  }
  let promotionDecision = null;
  if (existing !== null && existing.promotionDecision !== undefined && existing.promotionDecision !== null) {
    if (typeof existing.promotionDecision !== 'string' || !existing.promotionDecision.trim()) {
      errors.push('promotion_decision_invalid: promotionDecision must be a non-empty string when present.');
    } else {
      promotionDecision = existing.promotionDecision.trim();
    }
  }

  let testReports;
  if (existing === null) {
    testReports = [...DEFAULT_TEST_REPORTS];
  } else if (Array.isArray(existing.testReports)
    && existing.testReports.length > 0
    && existing.testReports.every((item) => typeof item === 'string' && item.trim())) {
    testReports = existing.testReports.map((item) => item.trim());
  } else {
    errors.push('test_reports_missing: Test report paths are required.');
    testReports = [];
  }
  let signOff;
  if (existing === null) {
    signOff = { ...DEFAULT_SIGN_OFF };
  } else {
    signOff = validateSignOff(existing.signOff, errors);
  }
  const parentDeployment = normalizeParentDeployment(existing?.parentDeployment)
    ?? `own-studio-desk@${liveSha}`;
  if (existing !== null && !normalizeParentDeployment(existing?.parentDeployment)) {
    errors.push('parent_deployment_missing: Parent deployment is required.');
  }

  if (errors.length > 0) return { manifest: null, errors };
  const manifest = {
    version: 1,
    productionBranch,
    commit,
    liveSha,
    parentDeployment,
    candidateDeployment,
    promotionHold,
    ...(promotionDecision ? { promotionDecision } : {}),
    baselineMigration,
    appliedMigrations,
    waivedMigrations,
    migrations: current,
    flagDefaults,
    productionFlags,
    testReports,
    signOff
  };
  if (isRecord(existing?.schemaHashes)) manifest.schemaHashes = existing.schemaHashes;
  return { manifest, errors: [] };
}

function verifyManifest(manifest, current, envFlags = { provided: false, flags: null }) {
  const errors = [];
  const warnings = [];
  if (!isRecord(manifest)) {
    return { errors: ['manifest_invalid: ops/release-manifest.json must be a JSON object.'], warnings };
  }
  if (manifest.version !== 1) errors.push('manifest_version_invalid: Manifest version must be 1.');
  const commit = typeof manifest.commit === 'string' ? manifest.commit.trim().toLowerCase() : '';
  const liveSha = typeof manifest.liveSha === 'string' ? manifest.liveSha.trim().toLowerCase() : '';
  if (!isSha(commit)) errors.push('commit_invalid: Manifest commit is missing or not a Git SHA.');
  if (!isSha(liveSha)) errors.push('live_sha_invalid: Manifest liveSha is missing or not a Git SHA.');

  const envCandidate = process.env.RELEASE_CANDIDATE_SHA || process.env.GITHUB_SHA;
  if (envCandidate && isSha(envCandidate.trim()) && commit && envCandidate.trim().toLowerCase() !== commit) {
    errors.push(`commit_mismatch: Manifest commit ${commit} does not match candidate ${envCandidate.trim().toLowerCase()}.`);
  }
  const envLive = process.env.RELEASE_LIVE_SHA;
  if (envLive && isSha(envLive.trim()) && liveSha && envLive.trim().toLowerCase() !== liveSha) {
    errors.push(`live_sha_mismatch: Manifest liveSha ${liveSha} does not match live ${envLive.trim().toLowerCase()}.`);
  }

  const parentDeployment = normalizeParentDeployment(manifest.parentDeployment);
  if (!parentDeployment) errors.push('parent_deployment_missing: Parent deployment is required.');
  if (typeof manifest.productionBranch !== 'string' || !manifest.productionBranch.trim()) {
    errors.push('production_branch_missing: Manifest productionBranch is required.');
  }
  if (typeof manifest.candidateDeployment !== 'string' || !manifest.candidateDeployment.trim()) {
    errors.push('candidate_deployment_missing: Manifest candidateDeployment is required.');
  }
  if (manifest.promotionHold !== undefined && typeof manifest.promotionHold !== 'boolean') {
    errors.push('promotion_hold_invalid: promotionHold must be a boolean.');
  } else if (manifest.promotionHold === true) {
    errors.push('promotion_held: Promotion is held pending owner approval; clear promotionHold only after the release gate passes.');
  }
  if (manifest.promotionDecision !== undefined && manifest.promotionDecision !== null
    && (typeof manifest.promotionDecision !== 'string' || !manifest.promotionDecision.trim())) {
    errors.push('promotion_decision_invalid: promotionDecision must be a non-empty string when present.');
  }

  const baselineMigration = typeof manifest.baselineMigration === 'string' && manifest.baselineMigration.trim()
    ? basename(manifest.baselineMigration.trim()) : BASELINE_MIGRATION;
  if (!(baselineMigration in current)) {
    errors.push(`missing_baseline_migration: Baseline migration ${baselineMigration} is missing from the working tree.`);
  }
  if (!isRecord(manifest.migrations)) {
    errors.push('migrations_missing: Manifest migrations must be an object.');
  } else {
    const manifestMigrations = {};
    for (const [rawName, rawHash] of Object.entries(manifest.migrations)) {
      const name = basename(rawName);
      if (typeof rawHash !== 'string') {
        errors.push(`migrations_invalid: Migration ${name} has a non-string hash.`);
        continue;
      }
      manifestMigrations[name] = rawHash.toLowerCase();
    }
    if (!(baselineMigration in manifestMigrations)) {
      errors.push(`missing_baseline_migration: Baseline migration ${baselineMigration} is missing from the manifest.`);
    }
    for (const [name, hash] of Object.entries(current)) {
      if (!(name in manifestMigrations)) {
        errors.push(`unmanifested_migration: Migration ${name} is not recorded in the manifest.`);
      } else if (manifestMigrations[name] !== hash) {
        errors.push(`migration_hash_mismatch: Migration ${name} hash does not match the manifest.`);
      }
    }
    for (const [name, hash] of Object.entries(manifestMigrations)) {
      if (!(name in current)) {
        errors.push(`missing_migration_file: Manifest migration ${name} is missing from the working tree.`);
      } else if (current[name] !== hash) {
        errors.push(`migration_hash_mismatch: Migration ${name} hash does not match the manifest.`);
      }
    }
    const appliedNames = new Set();
    if (isRecord(manifest.appliedMigrations)) {
      for (const [rawName, rawHash] of Object.entries(manifest.appliedMigrations)) {
        const name = basename(rawName);
        if (typeof rawHash !== 'string') {
          errors.push(`applied_migrations_invalid: Applied migration ${name} has a non-string hash.`);
          continue;
        }
        appliedNames.add(name);
        const hash = rawHash.toLowerCase();
        if (!(name in current)) {
          errors.push(`missing_applied_migration: Applied migration ${name} is missing from the working tree.`);
        } else if (current[name] !== hash) {
          errors.push(`modified_applied_migration: Applied migration ${name} was modified.`);
        }
        if (name in manifestMigrations && manifestMigrations[name] !== hash) {
          errors.push(`modified_applied_migration: Manifest migration ${name} differs from the applied hash.`);
        }
      }
      if (!appliedNames.has(baselineMigration)) {
        errors.push(`baseline_migration_not_applied: Baseline migration ${baselineMigration} must be recorded in appliedMigrations.`);
      }
    } else {
      errors.push('applied_migrations_missing: Manifest appliedMigrations must be an object.');
    }
    const waivedMigrations = normalizeWaivedMigrations(manifest.waivedMigrations, current, errors);
    for (const name of Object.keys(waivedMigrations)) {
      if (appliedNames.has(name)) {
        errors.push(`migration_waiver_conflict: Migration ${name} is both applied and waived.`);
      }
      if (name === baselineMigration) {
        errors.push(`baseline_migration_waived: Baseline migration ${baselineMigration} cannot be waived.`);
      }
    }
    if (isRecord(manifest.appliedMigrations)) {
      for (const name of Object.keys(current)) {
        if (!appliedNames.has(name) && !(name in waivedMigrations)) {
          errors.push(`unapplied_migration: Migration ${name} is not recorded as applied or explicitly waived.`);
        }
      }
    }
  }

  const flagDefaults = normalizeFlagMap(manifest.flagDefaults, errors, FLAG_DEFAULT_CODES);
  let productionFlags = null;
  if (manifest.productionFlags === undefined || manifest.productionFlags === null) {
    errors.push('production_flags_missing: Manifest productionFlags is required to compare the production environment.');
  } else {
    productionFlags = normalizeFlagMap(manifest.productionFlags, errors, PRODUCTION_FLAG_CODES);
    for (const feature of FEATURES) {
      if (productionFlags[feature] !== flagDefaults[feature]) {
        errors.push(`env_flag_mismatch: ${feature} production=${productionFlags[feature]} manifest=${flagDefaults[feature]}.`);
      }
    }
  }
  if (envFlags.provided) {
    const actual = envFlags.flags ?? normalizeFlagMap(null, errors, ENV_FLAG_CODES);
    for (const feature of FEATURES) {
      if (actual[feature] !== flagDefaults[feature]) {
        errors.push(`env_flag_mismatch: ${feature} env=${actual[feature]} manifest=${flagDefaults[feature]}.`);
      }
      if (productionFlags && actual[feature] !== productionFlags[feature]) {
        errors.push(`production_flags_drift: ${feature} env=${actual[feature]} recorded=${productionFlags[feature]}.`);
      }
    }
  } else if (envFlagCheckRequested) {
    errors.push('env_flags_missing: Environment flag comparison was requested but no STUDIO_Fxx_MODE variables, RELEASE_ENV_FLAGS or RELEASE_ENV_FLAGS_FILE were provided.');
  }

  if (!Array.isArray(manifest.testReports) || manifest.testReports.length === 0
    || manifest.testReports.some((item) => typeof item !== 'string' || !item.trim())) {
    errors.push('test_reports_missing: Test report paths are required.');
  }
  validateSignOff(manifest.signOff, errors, { requireApproved: true });

  // Git ancestry check when Git history is available.
  const gitRepo = git(['rev-parse', '--is-inside-work-tree']);
  if (gitRepo.status === 0 && gitRepo.stdout === 'true' && isSha(commit) && isSha(liveSha)) {
    const hasCandidate = git(['cat-file', '-e', `${commit}^{commit}`]).status === 0;
    const hasLive = git(['cat-file', '-e', `${liveSha}^{commit}`]).status === 0;
    if (!hasCandidate || !hasLive) {
      const message = `ancestry_unverified: Cannot resolve ${!hasCandidate ? 'candidate' : 'live'} commit in local Git history.`;
      if (requireAncestry) errors.push(message);
      else warnings.push(message);
    } else {
      const ancestor = git(['merge-base', '--is-ancestor', liveSha, commit]);
      if (ancestor.status === 1) {
        errors.push(`non_descendant_release: Candidate ${commit} is not a descendant of live ${liveSha}.`);
      } else if (ancestor.status !== 0) {
        const message = `ancestry_unverified: git merge-base failed: ${ancestor.stderr || 'unknown error'}.`;
        if (requireAncestry) errors.push(message);
        else warnings.push(message);
      }
    }
  } else {
    const message = 'ancestry_unverified: Git history is not available.';
    if (requireAncestry) errors.push(message);
    else warnings.push(message);
  }

  // Optional schema hash comparison when ops/schema-hashes.json is supplied.
  if (isRecord(manifest.schemaHashes) && existsSync(SCHEMA_HASHES_PATH)) {
    try {
      const currentSchema = JSON.parse(readFileSync(SCHEMA_HASHES_PATH, 'utf8'));
      if (isRecord(currentSchema)) {
        const keys = new Set([...Object.keys(manifest.schemaHashes), ...Object.keys(currentSchema)]);
        for (const key of [...keys].sort()) {
          if (String(manifest.schemaHashes[key] ?? '').toLowerCase() !== String(currentSchema[key] ?? '').toLowerCase()) {
            errors.push(`schema_drift: Schema hash drift for ${key}.`);
          }
        }
      }
    } catch (error) {
      errors.push(`schema_hashes_invalid: ops/schema-hashes.json is not valid JSON: ${error.message}`);
    }
  }

  return { errors, warnings };
}

function printResult(errors, warnings, manifest) {
  if (jsonMode) {
    console.log(JSON.stringify({ ok: errors.length === 0, errors, warnings, manifest: errors.length === 0 ? manifest : null }, null, 2));
    return;
  }
  for (const warning of warnings) console.error(`warning: ${warning}`);
  if (errors.length > 0) {
    console.error('Release manifest drift:');
    for (const error of errors) console.error(`- ${error}`);
    return;
  }
  console.log(`Release manifest verified: ${manifest.commit} (live ${manifest.liveSha}, ${Object.keys(manifest.migrations).length} migrations, ${Object.keys(manifest.appliedMigrations).length} applied).`);
}

let exitCode = 0;
try {
  const current = listMigrations();
  let manifest;
  if (writeMode) {
    const existing = readManifest();
    const built = buildManifestForWrite(existing);
    if (built.errors.length > 0) {
      printResult(built.errors, [], null);
      process.exit(1);
    }
    manifest = built.manifest;
    writeManifest(manifest);
  } else {
    manifest = readManifest();
    if (!manifest) {
      printResult(['manifest_missing: ops/release-manifest.json is missing. Run node ops/verify-release.mjs --write.'], [], null);
      process.exit(1);
    }
  }
  const envErrors = [];
  const envSource = readEnvFlagSource(envErrors);
  const { errors, warnings } = verifyManifest(manifest, current, envSource);
  const allErrors = [...envErrors, ...errors];
  printResult(allErrors, warnings, manifest);
  if (allErrors.length > 0) exitCode = 1;
} catch (error) {
  console.error(`Release verification failed: ${error.message}`);
  exitCode = 1;
}
process.exit(exitCode);
