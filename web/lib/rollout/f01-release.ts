/**
 * F01 — one production release line.
 * Pure, deterministic release verification. Git/network/DB work stays in the
 * CLI (ops/verify-release.mjs); callers pass ancestry and schema facts in.
 */

export const RELEASE_FEATURES = [
  'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10',
  'F11', 'F12', 'F13', 'F14', 'F15', 'F16', 'F17', 'F18', 'F19', 'F20',
  'F21', 'F22', 'F23', 'F24', 'F25', 'F26', 'F27', 'F28'
] as const;
export type ReleaseFeature = typeof RELEASE_FEATURES[number];
export type FlagMode = 'off' | 'shadow' | 'pilot' | 'live';
export const FLAG_MODES: readonly FlagMode[] = ['off', 'shadow', 'pilot', 'live'];

export const BASELINE_MIGRATION = '20261218085500_owner_saved_client_search.sql';
export const BASELINE_LIVE_SHA = 'bc8ac733e9d063d6d4c99c39a21646018b1fec18';

export interface ReleaseSignOff {
  releaseLead: string;
  reviewer: string;
  approvedAt?: string | null;
  status?: string;
}

export interface MigrationWaiver {
  reason: string;
  approvedBy: string;
  approvedAt: string;
}

export interface ReleaseManifest {
  version: 1;
  productionBranch?: string;
  commit: string;
  liveSha: string;
  parentDeployment: string;
  candidateDeployment?: string;
  promotionHold?: boolean;
  promotionDecision?: string;
  baselineMigration: string;
  appliedMigrations: Record<string, string>;
  waivedMigrations?: Record<string, MigrationWaiver>;
  migrations: Record<string, string>;
  flagDefaults: Record<ReleaseFeature, FlagMode>;
  productionFlags?: Record<ReleaseFeature, FlagMode>;
  testReports: string[];
  signOff: ReleaseSignOff;
  schemaHashes?: Record<string, string>;
}

export interface ReleaseDrift {
  code: string;
  message: string;
  path?: string;
  expected?: string;
  actual?: string;
}

export interface ReleaseVerification {
  ok: boolean;
  manifest: ReleaseManifest | null;
  drift: ReleaseDrift[];
  drifts: ReleaseDrift[];
  driftList: string[];
  errors: string[];
}

export interface ReleaseAncestry {
  isDescendant?: boolean;
  mergeBase?: string | null;
  candidateSha?: string;
  liveSha?: string;
}

export type MigrationHashInput = Record<string, string> | Array<{ name: string; hash: string }>;

export interface ReleaseManifestInput {
  version?: number;
  productionBranch?: string;
  commit?: string;
  liveSha?: string;
  parentDeployment?: string | { id?: string; url?: string };
  candidateDeployment?: string;
  promotionHold?: boolean;
  promotionDecision?: string | null;
  baselineMigration?: string;
  appliedMigrations?: MigrationHashInput;
  waivedMigrations?: Record<string, unknown> | null;
  migrations?: MigrationHashInput;
  flagDefaults?: Record<string, string>;
  productionFlags?: Record<string, string> | null;
  testReports?: string[];
  signOff?: Partial<ReleaseSignOff>;
  schemaHashes?: Record<string, string>;
  [key: string]: unknown;
}

export interface ReleaseContext {
  manifest?: ReleaseManifestInput | null;
  appliedMigrations?: Record<string, string> | Array<{ name: string; hash: string }> | null;
  liveMigrations?: Record<string, string> | Array<{ name: string; hash: string }> | null;
  baselineMigrations?: Record<string, string> | Array<{ name: string; hash: string }> | null;
  migrations?: Record<string, string> | Array<{ name: string; hash: string }> | null;
  baselineMigration?: string;
  baselineMigrationName?: string;
  productionBranch?: string;
  candidateDeployment?: string;
  promotionHold?: boolean;
  promotionDecision?: string | null;
  flagDefaults?: Record<string, string> | null;
  productionFlags?: Record<string, string> | null;
  envFlags?: Record<string, string> | null;
  requireEnvFlags?: boolean;
  waivedMigrations?: Record<string, unknown> | null;
  testReports?: string[] | null;
  signOff?: Partial<ReleaseSignOff> | null;
  parentDeployment?: string | { id?: string; url?: string } | null;
  isDescendant?: boolean;
  descendant?: boolean;
  ancestry?: ReleaseAncestry | null;
  candidateSchema?: Record<string, string> | null;
  liveSchema?: Record<string, string> | null;
  appliedSchema?: Record<string, string> | null;
  expectedSchema?: Record<string, string> | null;
  schemaHashes?: Record<string, string> | null;
  now?: string | Date;
  [key: string]: unknown;
}

type MigrationInput = MigrationHashInput | null | undefined;

function basename(value: string): string {
  return value.replace(/\\/g, '/').split('/').pop() ?? value;
}

function isSha(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{7,40}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value));
}

function normalizeMigrationMap(input: MigrationInput): Record<string, string> | null {
  if (input === null || input === undefined) return null;
  const out: Record<string, string> = {};
  if (Array.isArray(input)) {
    for (const entry of input) {
      if (!entry || typeof entry.name !== 'string' || typeof entry.hash !== 'string') return null;
      out[basename(entry.name)] = entry.hash.toLowerCase();
    }
  } else if (isRecord(input)) {
    for (const [name, hash] of Object.entries(input)) {
      if (typeof hash !== 'string') return null;
      out[basename(name)] = hash.toLowerCase();
    }
  } else {
    return null;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

function normalizeSchemaMap(input: unknown): Record<string, string> | null {
  if (input === null || input === undefined) return null;
  if (!isRecord(input)) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== 'string') return null;
    out[key] = value.toLowerCase();
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

function looksLikeMigrations(input: unknown): boolean {
  if (!isRecord(input)) return false;
  const keys = Object.keys(input);
  return keys.length > 0 && keys.some((key) => key.endsWith('.sql') || key.includes('/migrations/'));
}

function normalizeFlagMap(
  input: unknown,
  codes: { invalidObject: string; unknown: string; invalid: string },
  invalidObjectMessage: string
): {
  flags: Record<ReleaseFeature, FlagMode>;
  drift: ReleaseDrift[];
} {
  const flags = Object.fromEntries(RELEASE_FEATURES.map((feature) => [feature, 'off'])) as Record<ReleaseFeature, FlagMode>;
  const drift: ReleaseDrift[] = [];
  if (input === null || input === undefined) return { flags, drift };
  if (!isRecord(input)) {
    drift.push({ code: codes.invalidObject, message: invalidObjectMessage });
    return { flags, drift };
  }
  for (const [key, raw] of Object.entries(input)) {
    if (!(RELEASE_FEATURES as readonly string[]).includes(key)) {
      drift.push({ code: codes.unknown, path: key, message: `Unknown feature flag ${key}.` });
      continue;
    }
    const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!(FLAG_MODES as readonly string[]).includes(value)) {
      drift.push({
        code: codes.invalid, path: key, actual: String(raw),
        message: `Flag ${key} must be one of off, shadow, pilot or live.`
      });
      continue;
    }
    flags[key as ReleaseFeature] = value as FlagMode;
  }
  return { flags, drift };
}

function normalizeFlagDefaults(input: unknown): {
  flags: Record<ReleaseFeature, FlagMode>;
  drift: ReleaseDrift[];
} {
  return normalizeFlagMap(
    input,
    { invalidObject: 'flag_defaults_invalid', unknown: 'unknown_flag', invalid: 'invalid_flag_default' },
    'Flag defaults must be an object.'
  );
}

function normalizeParentDeployment(input: unknown): string | null {
  if (typeof input === 'string' && input.trim().length > 0) return input.trim();
  if (isRecord(input)) {
    const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : null;
    const url = typeof input.url === 'string' && input.url.trim() ? input.url.trim() : null;
    if (id) return id;
    if (url) return url;
  }
  return null;
}

function normalizeSignOff(input: unknown): { signOff: ReleaseSignOff | null; drift: ReleaseDrift[] } {
  const drift: ReleaseDrift[] = [];
  if (input === null || input === undefined) {
    drift.push({ code: 'sign_off_missing', message: 'Release sign-off is required.' });
    return { signOff: null, drift };
  }
  if (!isRecord(input)) {
    drift.push({ code: 'sign_off_invalid', message: 'Release sign-off must be an object.' });
    return { signOff: null, drift };
  }
  const leadRaw = input.releaseLead ?? input.lead ?? input.approvedBy;
  const reviewerRaw = input.reviewer ?? input.independentReviewer ?? input.secondReviewer;
  const lead = typeof leadRaw === 'string' ? leadRaw.trim() : '';
  const reviewer = typeof reviewerRaw === 'string' ? reviewerRaw.trim() : '';
  if (!lead) drift.push({ code: 'sign_off_incomplete', path: 'signOff.releaseLead', message: 'Release lead is required.' });
  if (!reviewer) drift.push({ code: 'sign_off_incomplete', path: 'signOff.reviewer', message: 'Independent reviewer is required.' });
  if (lead && reviewer && lead.toLowerCase() === reviewer.toLowerCase()) {
    drift.push({ code: 'reviewer_not_independent', message: 'Release lead and reviewer must be different people.' });
  }
  const approvedAt = typeof input.approvedAt === 'string' && input.approvedAt.trim()
    ? input.approvedAt.trim() : null;
  const status = typeof input.status === 'string' && input.status.trim()
    ? input.status.trim().toLowerCase() : 'pending';
  if (status !== 'approved') {
    drift.push({ code: 'sign_off_not_approved', path: 'signOff.status', message: 'Release sign-off status must be approved.' });
  }
  if (!isValidTimestamp(approvedAt)) {
    drift.push({ code: 'sign_off_approved_at_missing', path: 'signOff.approvedAt', message: 'Release sign-off approvedAt must be a valid timestamp.' });
  }
  if (drift.length > 0) return { signOff: null, drift };
  return { signOff: { releaseLead: lead, reviewer, approvedAt, status }, drift };
}

function normalizeWaivedMigrations(
  input: unknown,
  migrations: Record<string, string> | null,
  drift: ReleaseDrift[]
): Record<string, MigrationWaiver> {
  const waived: Record<string, MigrationWaiver> = {};
  if (input === null || input === undefined) return waived;
  if (!isRecord(input)) {
    drift.push({ code: 'waived_migrations_invalid', message: 'waivedMigrations must be an object.' });
    return waived;
  }
  for (const [rawName, rawWaiver] of Object.entries(input)) {
    const name = basename(rawName);
    if (migrations && !(name in migrations)) {
      drift.push({ code: 'unknown_waived_migration', path: name, message: `Waived migration ${name} is not present in the candidate.` });
      continue;
    }
    if (!isRecord(rawWaiver)) {
      drift.push({ code: 'invalid_migration_waiver', path: name, message: `Waiver for ${name} must be an object.` });
      continue;
    }
    const reason = typeof rawWaiver.reason === 'string' ? rawWaiver.reason.trim() : '';
    const approvedBy = typeof rawWaiver.approvedBy === 'string' ? rawWaiver.approvedBy.trim() : '';
    const approvedAt = typeof rawWaiver.approvedAt === 'string' ? rawWaiver.approvedAt.trim() : '';
    if (!reason || !approvedBy || !isValidTimestamp(approvedAt)) {
      drift.push({
        code: 'invalid_migration_waiver', path: name,
        message: `Waiver for ${name} needs reason, approvedBy and a valid approvedAt.`
      });
      continue;
    }
    waived[name] = { reason, approvedBy, approvedAt };
  }
  return Object.fromEntries(Object.entries(waived).sort(([a], [b]) => a.localeCompare(b)));
}

function compareSchema(
  expected: Record<string, string> | null,
  actual: Record<string, string> | null,
  drift: ReleaseDrift[]
): void {
  if (!expected || !actual) return;
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  for (const key of keys) {
    if (expected[key] !== actual[key]) {
      drift.push({
        code: 'schema_drift', path: key, expected: expected[key], actual: actual[key],
        message: `Schema hash drift for ${key}.`
      });
    }
  }
}

/**
 * Verify a candidate release against the live release and migration/schema hashes.
 * Returns a manifest only when every check passes; otherwise returns the drift list.
 */
export function verifyRelease(
  candidateSha: string,
  liveSha: string,
  schemaHashes?: Record<string, string> | null,
  context: ReleaseContext = {}
): ReleaseVerification {
  const drift: ReleaseDrift[] = [];
  const manifestInput: ReleaseManifestInput = isRecord(context.manifest) ? context.manifest : {};
  const add = (item: ReleaseDrift) => drift.push(item);

  const candidate = typeof candidateSha === 'string' ? candidateSha.trim().toLowerCase() : '';
  const live = typeof liveSha === 'string' ? liveSha.trim().toLowerCase() : '';
  const manifestCommitRaw = manifestInput.commit;
  const manifestLiveRaw = manifestInput.liveSha;

  if (!candidate && typeof manifestCommitRaw !== 'string') {
    add({ code: 'commit_missing', message: 'Candidate commit SHA is required.' });
  } else if (candidate && !isSha(candidate)) {
    add({ code: 'commit_invalid', message: 'Candidate commit SHA is not a valid Git SHA.' });
  }
  if (typeof manifestCommitRaw === 'string' && isSha(manifestCommitRaw.trim())) {
    const manifestCommit = manifestCommitRaw.trim().toLowerCase();
    if (candidate && manifestCommit !== candidate) {
      add({
        code: 'commit_mismatch', path: 'commit', expected: candidate, actual: manifestCommit,
        message: 'Manifest commit does not match the candidate SHA.'
      });
    }
  } else if (manifestCommitRaw !== undefined && manifestCommitRaw !== null) {
    add({ code: 'commit_invalid', path: 'commit', message: 'Manifest commit is not a valid Git SHA.' });
  }
  const commit = candidate || (typeof manifestCommitRaw === 'string' ? manifestCommitRaw.trim().toLowerCase() : '');

  if (!live && typeof manifestLiveRaw !== 'string') {
    add({ code: 'live_sha_missing', message: 'Live commit SHA is required.' });
  } else if (live && !isSha(live)) {
    add({ code: 'live_sha_invalid', message: 'Live commit SHA is not a valid Git SHA.' });
  }
  if (typeof manifestLiveRaw === 'string' && isSha(manifestLiveRaw.trim())) {
    const manifestLive = manifestLiveRaw.trim().toLowerCase();
    if (live && manifestLive !== live) {
      add({
        code: 'live_sha_mismatch', path: 'liveSha', expected: live, actual: manifestLive,
        message: 'Manifest live SHA does not match the live release SHA.'
      });
    }
  } else if (manifestLiveRaw !== undefined && manifestLiveRaw !== null) {
    add({ code: 'live_sha_invalid', path: 'liveSha', message: 'Manifest live SHA is not a valid Git SHA.' });
  }
  const liveCommit = live || (typeof manifestLiveRaw === 'string' ? manifestLiveRaw.trim().toLowerCase() : '');

  // Ancestry: explicit false or a merge base that is not the live commit is drift.
  const ancestry = isRecord(context.ancestry) ? context.ancestry : null;
  const descendant = context.isDescendant ?? context.descendant ?? ancestry?.isDescendant ?? true;
  if (descendant === false) {
    add({ code: 'non_descendant_release', message: 'Candidate is not a descendant of the live release.' });
  }
  if (ancestry) {
    if (typeof ancestry.candidateSha === 'string' && candidate
      && ancestry.candidateSha.trim().toLowerCase() !== candidate) {
      add({ code: 'ancestry_subject_mismatch', path: 'ancestry.candidateSha', message: 'Ancestry candidate SHA does not match.' });
    }
    if (typeof ancestry.liveSha === 'string' && live
      && ancestry.liveSha.trim().toLowerCase() !== live) {
      add({ code: 'ancestry_subject_mismatch', path: 'ancestry.liveSha', message: 'Ancestry live SHA does not match.' });
    }
    if (typeof ancestry.mergeBase === 'string' && ancestry.mergeBase.trim() && liveCommit) {
      const mergeBase = ancestry.mergeBase.trim().toLowerCase();
      const matches = mergeBase === liveCommit || liveCommit.startsWith(mergeBase) || mergeBase.startsWith(liveCommit);
      if (!matches) {
        add({
          code: 'non_descendant_release', path: 'ancestry.mergeBase', expected: liveCommit, actual: mergeBase,
          message: 'Merge base is not the live commit; candidate is not a descendant.'
        });
      }
    }
  }

  // Migration maps: third argument may be migration hashes or schema hashes.
  const thirdIsMigrations = looksLikeMigrations(schemaHashes);
  const contextMigrations = normalizeMigrationMap(context.migrations);
  const manifestMigrations = normalizeMigrationMap(manifestInput.migrations);
  const thirdMigrations = thirdIsMigrations ? normalizeMigrationMap(schemaHashes) : null;
  const migrations = contextMigrations ?? thirdMigrations ?? manifestMigrations;
  if (!migrations || Object.keys(migrations).length === 0) {
    add({ code: 'migrations_missing', message: 'Migration hashes are required.' });
  } else if (manifestMigrations && contextMigrations
    && JSON.stringify(manifestMigrations) !== JSON.stringify(contextMigrations)) {
    add({ code: 'manifest_migration_mismatch', message: 'Manifest migration hashes do not match the candidate migration hashes.' });
  } else if (manifestMigrations && thirdMigrations
    && JSON.stringify(manifestMigrations) !== JSON.stringify(thirdMigrations)) {
    add({ code: 'manifest_migration_mismatch', message: 'Manifest migration hashes do not match the candidate migration hashes.' });
  }

  const appliedInput = context.appliedMigrations ?? context.liveMigrations ?? context.baselineMigrations
    ?? manifestInput.appliedMigrations;
  const applied = normalizeMigrationMap(appliedInput);
  if (appliedInput !== undefined && appliedInput !== null && !applied) {
    add({ code: 'applied_migrations_invalid', message: 'Applied migration hashes are invalid.' });
  }

  const baselineRaw = context.baselineMigration ?? context.baselineMigrationName
    ?? (typeof manifestInput.baselineMigration === 'string' ? manifestInput.baselineMigration : undefined)
    ?? BASELINE_MIGRATION;
  const baselineMigration = typeof baselineRaw === 'string' && baselineRaw.trim()
    ? basename(baselineRaw.trim()) : BASELINE_MIGRATION;
  if (migrations && !(baselineMigration in migrations)) {
    add({
      code: 'missing_baseline_migration', path: baselineMigration,
      message: `Baseline migration ${baselineMigration} is missing from the candidate.`
    });
  }

  if (applied) {
    for (const [name, hash] of Object.entries(applied)) {
      if (!migrations || !(name in migrations)) {
        add({
          code: name === baselineMigration ? 'missing_baseline_migration' : 'missing_applied_migration',
          path: name, expected: hash,
          message: `Applied migration ${name} is missing from the candidate.`
        });
      } else if (migrations[name] !== hash) {
        add({
          code: 'modified_applied_migration', path: name, expected: hash, actual: migrations[name],
          message: `Applied migration ${name} was modified.`
        });
      }
    }
  }

  const waivedInput = context.waivedMigrations ?? manifestInput.waivedMigrations;
  const waivedMigrations = normalizeWaivedMigrations(waivedInput, migrations, drift);
  const appliedNames = new Set(applied ? Object.keys(applied) : []);
  if (migrations) {
    if (applied && !(baselineMigration in applied)) {
      add({
        code: 'baseline_migration_not_applied', path: baselineMigration,
        message: `Baseline migration ${baselineMigration} must be recorded in appliedMigrations.`
      });
    }
    for (const name of Object.keys(waivedMigrations)) {
      if (appliedNames.has(name)) {
        add({
          code: 'migration_waiver_conflict', path: name,
          message: `Migration ${name} is both applied and waived.`
        });
      }
      if (name === baselineMigration) {
        add({
          code: 'baseline_migration_waived', path: name,
          message: `Baseline migration ${baselineMigration} cannot be waived.`
        });
      }
    }
    for (const name of Object.keys(migrations)) {
      if (!appliedNames.has(name) && !(name in waivedMigrations)) {
        add({
          code: 'unapplied_migration', path: name,
          message: `Migration ${name} is not recorded as applied or explicitly waived.`
        });
      }
    }
  }

  // Schema drift: compare expected/live schema hashes with candidate schema hashes.
  const thirdSchema = !thirdIsMigrations && schemaHashes ? normalizeSchemaMap(schemaHashes) : null;
  const candidateSchema = normalizeSchemaMap(context.candidateSchema ?? context.schemaHashes ?? thirdSchema);
  const expectedSchema = normalizeSchemaMap(
    context.liveSchema ?? context.appliedSchema ?? context.expectedSchema
    ?? manifestInput.schemaHashes
  );
  if ((context.candidateSchema !== undefined && candidateSchema === null)
    || (context.liveSchema !== undefined && expectedSchema === null)) {
    add({ code: 'schema_hashes_invalid', message: 'Schema hashes must be a map of strings.' });
  }
  compareSchema(expectedSchema, candidateSchema, drift);

  // Flag modes: productionFlags records the environment; envFlags is an optional live check.
  const flagInput = context.flagDefaults ?? manifestInput.flagDefaults;
  const { flags, drift: flagDrift } = normalizeFlagDefaults(flagInput);
  drift.push(...flagDrift);
  const productionFlagInput = context.productionFlags ?? manifestInput.productionFlags;
  let productionFlags: Record<ReleaseFeature, FlagMode> | null = null;
  if (productionFlagInput === undefined || productionFlagInput === null) {
    add({
      code: 'production_flags_missing', path: 'productionFlags',
      message: 'Production flag modes are required.'
    });
  } else {
    const normalized = normalizeFlagMap(
      productionFlagInput,
      { invalidObject: 'production_flags_invalid', unknown: 'unknown_production_flag', invalid: 'invalid_production_flag' },
      'Production flags must be an object.'
    );
    productionFlags = normalized.flags;
    drift.push(...normalized.drift);
    for (const feature of RELEASE_FEATURES) {
      if (productionFlags[feature] !== flags[feature]) {
        add({
          code: 'env_flag_mismatch', path: feature, expected: flags[feature], actual: productionFlags[feature],
          message: `Production flag ${feature} is ${productionFlags[feature]} but manifest expects ${flags[feature]}.`
        });
      }
    }
  }
  const envFlagsInput = context.envFlags;
  if (envFlagsInput !== undefined && envFlagsInput !== null) {
    const normalizedEnv = normalizeFlagMap(
      envFlagsInput,
      { invalidObject: 'env_flags_invalid', unknown: 'unknown_env_flag', invalid: 'invalid_env_flag' },
      'Environment flags must be an object.'
    );
    drift.push(...normalizedEnv.drift);
    for (const feature of RELEASE_FEATURES) {
      if (normalizedEnv.flags[feature] !== flags[feature]) {
        add({
          code: 'env_flag_mismatch', path: feature, expected: flags[feature], actual: normalizedEnv.flags[feature],
          message: `Environment flag ${feature} is ${normalizedEnv.flags[feature]} but manifest expects ${flags[feature]}.`
        });
      }
      if (productionFlags && normalizedEnv.flags[feature] !== productionFlags[feature]) {
        add({
          code: 'production_flags_drift', path: feature, expected: productionFlags[feature], actual: normalizedEnv.flags[feature],
          message: `Environment flag ${feature} is ${normalizedEnv.flags[feature]} but productionFlags records ${productionFlags[feature]}.`
        });
      }
    }
  } else if (context.requireEnvFlags === true) {
    add({
      code: 'env_flags_missing',
      message: 'Environment flag comparison was requested but envFlags were not provided.'
    });
  }

  // Release identity, production branch, deployment record and promotion hold.
  const productionBranchRaw = context.productionBranch ?? manifestInput.productionBranch;
  const productionBranch = typeof productionBranchRaw === 'string' ? productionBranchRaw.trim() : '';
  if (!productionBranch) {
    add({ code: 'production_branch_missing', path: 'productionBranch', message: 'Production branch is required.' });
  }
  const candidateDeploymentRaw = context.candidateDeployment ?? manifestInput.candidateDeployment;
  const candidateDeployment = typeof candidateDeploymentRaw === 'string' ? candidateDeploymentRaw.trim() : '';
  if (!candidateDeployment) {
    add({ code: 'candidate_deployment_missing', path: 'candidateDeployment', message: 'Candidate deployment is required.' });
  }
  const holdRaw = context.promotionHold ?? manifestInput.promotionHold;
  if (holdRaw !== undefined && typeof holdRaw !== 'boolean') {
    add({ code: 'promotion_hold_invalid', path: 'promotionHold', message: 'promotionHold must be a boolean.' });
  } else if (holdRaw === true) {
    add({ code: 'promotion_held', path: 'promotionHold', message: 'Promotion is held pending owner approval.' });
  }
  const decisionRaw = context.promotionDecision ?? manifestInput.promotionDecision;
  if (decisionRaw !== undefined && decisionRaw !== null
    && (typeof decisionRaw !== 'string' || decisionRaw.trim().length === 0)) {
    add({ code: 'promotion_decision_invalid', path: 'promotionDecision', message: 'promotionDecision must be a non-empty string when present.' });
  }

  // Required manifest fields.
  const parentInput = context.parentDeployment ?? manifestInput.parentDeployment;
  const parentDeployment = normalizeParentDeployment(parentInput);
  if (parentInput === undefined || parentInput === null) {
    add({ code: 'parent_deployment_missing', message: 'Parent deployment is required.' });
  } else if (!parentDeployment) {
    add({ code: 'parent_deployment_invalid', message: 'Parent deployment must be a non-empty id or URL.' });
  }

  const reportsInput = context.testReports ?? manifestInput.testReports;
  let testReports: string[] = [];
  if (reportsInput === undefined || reportsInput === null) {
    add({ code: 'test_reports_missing', message: 'Test report paths are required.' });
  } else if (!Array.isArray(reportsInput) || reportsInput.some((item) => typeof item !== 'string' || item.trim().length === 0)) {
    add({ code: 'test_reports_invalid', message: 'Test reports must be an array of non-empty paths.' });
  } else {
    testReports = reportsInput.map((item) => item.trim());
  }

  const signOffInput = context.signOff ?? manifestInput.signOff;
  const { signOff, drift: signOffDrift } = normalizeSignOff(signOffInput);
  drift.push(...signOffDrift);

  const ok = drift.length === 0;
  if (!ok || !migrations || !parentDeployment || !signOff) {
    const driftList = drift.map((item) => `${item.code}: ${item.message}`);
    return { ok: false, manifest: null, drift, drifts: drift, driftList, errors: driftList };
  }

  const manifest: ReleaseManifest = {
    version: 1,
    productionBranch,
    candidateDeployment,
    promotionHold: holdRaw === true,
    ...(typeof decisionRaw === 'string' && decisionRaw.trim() ? { promotionDecision: decisionRaw.trim() } : {}),
    commit,
    liveSha: liveCommit,
    parentDeployment,
    baselineMigration,
    appliedMigrations: applied ?? {},
    waivedMigrations,
    migrations,
    flagDefaults: flags,
    ...(productionFlags ? { productionFlags } : {}),
    testReports,
    signOff
  };
  if (candidateSchema) manifest.schemaHashes = candidateSchema;
  return { ok: true, manifest, drift: [], drifts: [], driftList: [], errors: [] };
}

export function verifyReleaseManifest(
  candidateSha: string,
  liveSha: string,
  schemaHashes?: Record<string, string> | null,
  context: ReleaseContext = {}
): ReleaseManifest | ReleaseDrift[] {
  const result = verifyRelease(candidateSha, liveSha, schemaHashes, context);
  return result.ok && result.manifest ? result.manifest : result.drift;
}
