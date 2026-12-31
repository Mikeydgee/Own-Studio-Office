import { isIsoDate, isIsoDateTime, londonDate, safeText, sha256 } from './shared.ts';

export interface AssetRightRecord {
  id?: string;
  assetId?: string | null;
  assetHash: string;
  projectId?: string | null;
  purpose: string;
  channel: string | string[];
  grantorRef?: string | null;
  licenceRef?: string | null;
  evidenceRef?: string | null;
  allowedFrom?: string | null;
  allowedUntil?: string | null;
  revokedAt?: string | null;
  state?: 'available' | 'withdrawn' | 'revoked' | 'expired' | 'conflict' | string | null;
  version?: number;
  attribution?: string | null;
  locationGranularity?: string | null;
  blanketGrant?: boolean;
  conflict?: boolean;
  licenceExpiresOn?: string | null;
}

export interface DerivativeRecord {
  id?: string;
  parentId?: string | null;
  parentAssetHash?: string | null;
  projectId?: string | null;
  assetHash: string;
  metadataStripped: boolean;
  flags?: string[];
  reviewState: 'draft' | 'review' | 'approved' | 'rejected' | 'revoked' | 'blocked';
  approvedBy?: string | null;
  crop?: string | null;
  caption?: string | null;
  attribution?: string | null;
  locationDisclosure?: string | null;
  rightsVersion?: string | null;
}

export interface AuthoriseUseResult {
  allowed: boolean;
  code: 'allowed' | 'invalid_input' | 'no_rights' | 'rights_withdrawn' | 'rights_expired' | 'rights_not_yet_valid' | 'rights_incomplete' | 'rights_conflict' | 'rights_ambiguous' | 'use_not_permitted' | 'derivative_not_approved';
  reason: string;
  grantRef: string | null;
  right: AssetRightRecord | null;
  attribution: string | null;
  allowedUntil: string | null;
  locationGranularity: string | null;
  basis: 'exact' | 'blanket' | null;
  derivativeApproved: boolean | null;
}

function asDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (isIsoDateTime(value)) return londonDate(value);
  return null;
}

function asInstant(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (isIsoDateTime(value)) return value;
  if (isIsoDate(value)) return `${value}T12:00:00.000Z`;
  return null;
}

function channelsOf(right: AssetRightRecord): string[] {
  const raw = Array.isArray(right.channel) ? right.channel : String(right.channel ?? '').split(',');
  return raw.map((value) => value.trim().toLowerCase()).filter(Boolean);
}

function matchesScope(scope: string, allowed: string[]): { match: boolean; blanket: boolean } {
  const value = scope.trim().toLowerCase();
  if (allowed.includes(value)) return { match: true, blanket: false };
  if (allowed.includes('*') || allowed.includes('all') || allowed.includes('any')) return { match: true, blanket: true };
  return { match: false, blanket: false };
}

/**
 * F25 — Authorise one intended use of an asset. Default deny.
 * Requires documented, specific, unexpired and unwithdrawn permission for the
 * purpose and channel. Missing, ambiguous or conflicting rights are unavailable.
 */
export function authoriseUse(
  assetHash: string,
  purpose: string,
  channel: string,
  asOf: string | Date,
  context: { rights?: AssetRightRecord[]; derivative?: DerivativeRecord | null; derivatives?: DerivativeRecord[] } = {}
): AuthoriseUseResult {
  const deny = (code: AuthoriseUseResult['code'], reason: string, extra: Partial<AuthoriseUseResult> = {}): AuthoriseUseResult => ({
    allowed: false, code, reason, grantRef: null, right: null, attribution: null, allowedUntil: null,
    locationGranularity: null, basis: null, derivativeApproved: null, ...extra
  });
  const hash = typeof assetHash === 'string' ? assetHash.trim().toLowerCase() : '';
  const use = typeof purpose === 'string' ? purpose.trim().toLowerCase() : '';
  const destination = typeof channel === 'string' ? channel.trim().toLowerCase() : '';
  const today = asOf instanceof Date ? (Number.isFinite(asOf.getTime()) ? londonDate(asOf) : null) : asDate(asOf);
  if (!hash || !use || !destination || !today) return deny('invalid_input', 'invalid_asset_or_use');

  const derivative = context.derivative ?? null;
  if (derivative) {
    const derivativeHash = typeof derivative.assetHash === 'string' ? derivative.assetHash.trim().toLowerCase() : '';
    if (derivativeHash !== hash) return deny('derivative_not_approved', 'derivative_hash_mismatch');
    if (!derivative.metadataStripped) return deny('derivative_not_approved', 'derivative_metadata_not_removed');
    if (derivative.reviewState !== 'approved' || !safeText(derivative.approvedBy, 120)) {
      return deny('derivative_not_approved', 'derivative_not_approved');
    }
  }

  const rights = context.rights ?? [];
  let rightHash = hash;
  let candidates = rights.filter((row) => typeof row.assetHash === 'string' && row.assetHash.trim().toLowerCase() === hash);
  if (!candidates.length && derivative?.parentAssetHash) {
    rightHash = derivative.parentAssetHash.trim().toLowerCase();
    candidates = rights.filter((row) => typeof row.assetHash === 'string' && row.assetHash.trim().toLowerCase() === rightHash);
  }
  if (!candidates.length) return deny('no_rights', 'no_documented_permission', { derivativeApproved: derivative ? true : null });

  const unavailableReasons = new Set<string>();
  const active: AssetRightRecord[] = [];
  for (const right of candidates) {
    const state = String(right.state ?? 'available').toLowerCase();
    if (right.conflict || state === 'conflict') { unavailableReasons.add('rights_conflict'); continue; }
    const revokedAt = asInstant(right.revokedAt);
    if (right.revokedAt && (!revokedAt || londonDate(revokedAt) <= today) || ['withdrawn', 'revoked', 'expired'].includes(state)) {
      unavailableReasons.add(state === 'expired' ? 'rights_expired' : 'rights_withdrawn');
      continue;
    }
    const from = asDate(right.allowedFrom);
    const until = asDate(right.allowedUntil ?? right.licenceExpiresOn);
    const evidence = safeText(right.evidenceRef, 300);
    const grantor = safeText(right.grantorRef, 200);
    const licence = safeText(right.licenceRef, 200);
    if (!from || !until || until < from || !evidence || (!grantor && !licence)) {
      unavailableReasons.add('rights_incomplete');
      continue;
    }
    if (until < today) { unavailableReasons.add('rights_expired'); continue; }
    if (from > today) { unavailableReasons.add('rights_not_yet_valid'); continue; }
    const purposeMatch = matchesScope(use, [String(right.purpose ?? '').trim().toLowerCase()]);
    const channelMatch = matchesScope(destination, channelsOf(right));
    if (!purposeMatch.match || !channelMatch.match) { unavailableReasons.add('use_not_permitted'); continue; }
    const blanket = purposeMatch.blanket || channelMatch.blanket;
    if (blanket && (!right.blanketGrant && right.blanketGrant !== undefined || !licence || !evidence)) {
      unavailableReasons.add('rights_incomplete');
      continue;
    }
    active.push(right);
  }

  if (!active.length) {
    const priority: AuthoriseUseResult['code'][] = ['rights_conflict', 'rights_withdrawn', 'rights_expired', 'rights_not_yet_valid', 'rights_incomplete', 'use_not_permitted'];
    const chosen = priority.find((code) => unavailableReasons.has(code)) ?? 'use_not_permitted';
    return deny(chosen, chosen, { derivativeApproved: derivative ? true : null });
  }

  const maxVersion = Math.max(...active.map((row) => Number.isSafeInteger(row.version) ? row.version! : 1));
  const latest = active.filter((row) => (Number.isSafeInteger(row.version) ? row.version! : 1) === maxVersion);
  if (latest.length > 1) {
    return deny('rights_ambiguous', 'multiple_conflicting_grants', { derivativeApproved: derivative ? true : null });
  }
  const right = latest[0];
  const purposeBlanket = matchesScope(use, [String(right.purpose ?? '').trim().toLowerCase()]).blanket;
  const channelBlanket = matchesScope(destination, channelsOf(right)).blanket;
  return {
    allowed: true, code: 'allowed', reason: 'documented_permission',
    grantRef: safeText(right.id, 200) ?? `grant:${sha256({ hash: rightHash, purpose: right.purpose, channel: right.channel, evidence: right.evidenceRef }).slice(0, 24)}`,
    right, attribution: safeText(right.attribution, 300),
    allowedUntil: asDate(right.allowedUntil ?? right.licenceExpiresOn),
    locationGranularity: safeText(right.locationGranularity, 120),
    basis: purposeBlanket || channelBlanket ? 'blanket' : 'exact',
    derivativeApproved: derivative ? true : null
  };
}

export interface DerivativeParent {
  id?: string | null;
  assetHash: string;
  projectId?: string | null;
  metadata?: Record<string, unknown> | null;
  visualFlags?: string[];
  hasPeople?: boolean;
  hasPaperwork?: boolean;
  hasAddresses?: boolean;
  hasReflections?: boolean;
  crop?: string | null;
  caption?: string | null;
  attribution?: string | null;
  locationDisclosure?: string | null;
}

export interface PrepareDerivativeOptions {
  metadataStripped?: boolean;
  derivativeHash?: string;
  flags?: string[];
  review?: {
    approved?: boolean;
    approvedBy?: string | null;
    crop?: string | null;
    caption?: string | null;
    attribution?: string | null;
    locationDisclosure?: string | null;
    rights?: AssetRightRecord[];
    asOf?: string | Date;
    purpose?: string;
    channel?: string;
  } | null;
}

/** Prepare a private derivative with metadata removed and visual-review flags. */
export function prepareDerivative(parent: DerivativeParent, options: PrepareDerivativeOptions = {}) {
  if (!parent || typeof parent.assetHash !== 'string' || !parent.assetHash.trim()) {
    return { ok: false as const, reason: 'invalid_parent' };
  }
  const hash = parent.assetHash.trim().toLowerCase();
  const flags = new Set<string>();
  for (const flag of [...(parent.visualFlags ?? []), ...(options.flags ?? [])]) {
    const clean = safeText(flag, 60);
    if (clean) flags.add(clean.toLowerCase());
  }
  if (parent.hasPeople) flags.add('people');
  if (parent.hasPaperwork) flags.add('paperwork');
  if (parent.hasAddresses) flags.add('addresses');
  if (parent.hasReflections) flags.add('reflections');
  const metadataKeys = Object.keys(parent.metadata ?? {}).map((key) => key.toLowerCase());
  if (metadataKeys.some((key) => /address|postcode|gps|latitude|longitude|phone|email/.test(key))) flags.add('addresses');
  if (metadataKeys.some((key) => /people|face|person/.test(key))) flags.add('people');
  const visualFlags = [...flags].sort();
  const review = options.review;
  const missing: string[] = [];
  const crop = safeText(review?.crop, 300);
  const caption = safeText(review?.caption, 1000);
  const attribution = typeof review?.attribution === 'string' ? safeText(review.attribution, 300) ?? '' : '';
  const locationDisclosure = typeof review?.locationDisclosure === 'string' ? safeText(review.locationDisclosure, 120) ?? '' : '';
  if (!crop) missing.push('crop');
  if (!caption) missing.push('caption');
  if (typeof review?.attribution !== 'string') missing.push('attribution');
  if (typeof review?.locationDisclosure !== 'string') missing.push('location_disclosure');
  if (!safeText(review?.approvedBy, 120)) missing.push('approved_by');
  let rightsCleared: boolean | null = null;
  let rightsRef: string | null = null;
  if (review?.rights) {
    if (!review.asOf || !review.purpose || !review.channel) missing.push('rights_check_context');
    else {
      const decision = authoriseUse(hash, review.purpose, review.channel, review.asOf, { rights: review.rights });
      rightsCleared = decision.allowed;
      rightsRef = decision.grantRef;
      if (!decision.allowed) missing.push(decision.code);
    }
  }
  const approved = Boolean(review?.approved) && missing.length === 0 && (rightsCleared !== false);
  const derivativeHash = safeText(options.derivativeHash, 128)?.toLowerCase()
    ?? sha256({ parentId: parent.id ?? null, parentAssetHash: hash, metadataStripped: true, crop, caption, attribution, locationDisclosure }).slice(0, 64);
  const derivative: DerivativeRecord = {
    id: `der:${derivativeHash.slice(0, 24)}`,
    parentId: parent.id ?? null,
    parentAssetHash: hash,
    projectId: parent.projectId ?? null,
    assetHash: derivativeHash,
    metadataStripped: true,
    flags: visualFlags,
    reviewState: approved ? 'approved' : 'review',
    approvedBy: approved ? safeText(review?.approvedBy, 120) : null,
    crop: crop ?? null,
    caption: caption ?? null,
    attribution: attribution || null,
    locationDisclosure: locationDisclosure || null
  };
  return {
    ok: true as const,
    derivative,
    canProceed: approved,
    flags: visualFlags,
    requiredVisualReview: visualFlags.length > 0,
    missing,
    rightsGrantRef: rightsRef,
    metadataStripped: true
  };
}

export interface WithdrawableItem {
  id: string;
  assetHash?: string;
  assetHashes?: string[];
  derivativeHash?: string;
  url?: string | null;
  channel?: string | null;
  state?: string | null;
  destinationId?: string | null;
  receiptRef?: string | null;
}

export interface WithdrawPermissionResult {
  ok: boolean;
  code: 'withdrawn' | 'already_withdrawn' | 'not_found' | 'invalid_input';
  rightId: string | null;
  assetHash: string | null;
  revokedAt: string | null;
  updatedRight: AssetRightRecord | null;
  frozenDrafts: string[];
  frozenScheduled: string[];
  invalidatedUrls: string[];
  takedownTasks: Array<{ key: string; destinationId: string | null; url: string | null; action: 'takedown'; status: 'open' | 'existing'; taskRef: string | null }>;
  affectedAssets: string[];
  reason: string | null;
  replayed: boolean;
}

/**
 * Withdraw permission from the same record. Freezes drafts and scheduled posts,
 * invalidates access URLs and opens one takedown task per live destination.
 */
export function withdrawPermission(
  rightId: string,
  asOf: string | Date,
  context: {
    rights?: AssetRightRecord[];
    drafts?: WithdrawableItem[];
    scheduled?: WithdrawableItem[];
    scheduledPosts?: WithdrawableItem[];
    liveDestinations?: WithdrawableItem[];
    accessUrls?: string[];
    reason?: string;
    existingTasks?: Array<{ key: string; id?: string; taskRef?: string }>;
  } = {}
): WithdrawPermissionResult {
  const empty: WithdrawPermissionResult = {
    ok: false, code: 'invalid_input', rightId: null, assetHash: null, revokedAt: null, updatedRight: null,
    frozenDrafts: [], frozenScheduled: [], invalidatedUrls: [], takedownTasks: [], affectedAssets: [], reason: null, replayed: false
  };
  if (typeof rightId !== 'string' || !rightId.trim()) return empty;
  const today = asOf instanceof Date ? (Number.isFinite(asOf.getTime()) ? londonDate(asOf) : null) : asDate(asOf);
  const instant = asOf instanceof Date ? (Number.isFinite(asOf.getTime()) ? asOf.toISOString() : null) : asInstant(asOf);
  if (!today || !instant) return empty;
  const right = (context.rights ?? []).find((row) => row.id === rightId);
  if (!right) return { ...empty, ok: false, code: 'not_found', rightId };
  const assetHash = right.assetHash;
  const alreadyRevoked = Boolean(right.revokedAt) || ['withdrawn', 'revoked'].includes(String(right.state ?? '').toLowerCase());
  if (alreadyRevoked) {
    return {
      ...empty, ok: true, code: 'already_withdrawn', rightId, assetHash,
      revokedAt: asInstant(right.revokedAt) ?? right.revokedAt ?? null,
      updatedRight: right, affectedAssets: [assetHash], replayed: true, reason: safeText(context.reason, 200)
    };
  }
  const matches = (item: WithdrawableItem) => {
    const hashes = new Set([item.assetHash, item.derivativeHash, ...(item.assetHashes ?? [])].filter(Boolean).map((value) => String(value).toLowerCase()));
    return hashes.has(assetHash.toLowerCase());
  };
  const drafts = (context.drafts ?? []).filter(matches);
  const scheduled = [...(context.scheduled ?? []), ...(context.scheduledPosts ?? [])].filter(matches);
  const live = (context.liveDestinations ?? []).filter(matches);
  const existing = new Map((context.existingTasks ?? []).map((task) => [task.key, task.taskRef ?? task.id ?? null]));
  const takedownTasks = live.map((destination) => {
    const key = `takedown:${rightId}:${destination.destinationId ?? destination.id ?? destination.url ?? 'destination'}`;
    const existingRef = existing.get(key) ?? null;
    return {
      key, destinationId: destination.destinationId ?? destination.id ?? null,
      url: safeText(destination.url, 500) ?? null, action: 'takedown' as const,
      status: existingRef ? 'existing' as const : 'open' as const, taskRef: existingRef
    };
  });
  const urls = new Set<string>();
  for (const item of [...drafts, ...scheduled, ...live]) if (safeText(item.url, 500)) urls.add(item.url!);
  for (const url of context.accessUrls ?? []) if (safeText(url, 500)) urls.add(url);
  const updatedRight: AssetRightRecord = {
    ...right, revokedAt: instant, state: 'withdrawn', version: (right.version ?? 1) + 1
  };
  return {
    ok: true, code: 'withdrawn', rightId, assetHash, revokedAt: instant, updatedRight,
    frozenDrafts: drafts.map((item) => item.id), frozenScheduled: scheduled.map((item) => item.id),
    invalidatedUrls: [...urls].sort(), takedownTasks,
    affectedAssets: [assetHash, ...live.map((item) => item.derivativeHash ?? item.assetHash).filter((value): value is string => Boolean(value))].filter((value, index, list) => list.indexOf(value) === index),
    reason: safeText(context.reason, 200), replayed: false
  };
}
