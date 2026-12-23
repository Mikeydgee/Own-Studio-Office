import { WorkerTimeoutError } from '../worker-health.ts';
import { clampPageSize, isIsoDateTime, safeText, sha256 } from './shared.ts';

export interface SyncRow {
  id: string;
  updatedAt?: string | null;
  receivedAt?: string | null;
  deleted?: boolean;
  skipReason?: string | null;
  data?: Record<string, unknown>;
}

export interface SyncChange {
  key: string;
  action: 'upsert' | 'close';
  id: string;
  updatedAt: string | null;
  data?: Record<string, unknown>;
}

export interface SyncCheckpoint {
  source: string;
  cursor: string | null;
  scanEpoch: string;
  highWater: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastErrorCode: string | null;
  pagesProcessed: number;
  revision: number;
  completeness: 'complete' | 'partial' | 'unknown';
}

export interface SyncContext {
  rows?: SyncRow[];
  newReceipts?: SyncRow[];
  previous?: Partial<SyncCheckpoint> | null;
  fail?: boolean;
  errorCode?: string;
  pageSize?: number;
  now?: string | Date;
  seenKeys?: string[];
  existingCycles?: ReminderCycle[];
}

export interface SyncPageResult {
  ok: boolean;
  source: string;
  scanEpoch: string;
  changes: SyncChange[];
  nextCursor: string | null;
  completeness: 'complete' | 'partial' | 'unknown';
  checkpoint: SyncCheckpoint;
  skipped: Array<{ id: string; reason: string }>;
  duplicates: string[];
  highWater: string | null;
  hasMore: boolean;
  errorCode?: string;
}

/**
 * Read one bounded keyset page. On any partial/failed read the previous cursor
 * stays unchanged and completeness is reported as partial (never inferred).
 */
export function syncPage(source: string, cursor: string | null | undefined, epoch: string, context: SyncContext = {}): SyncPageResult {
  const cleanSource = safeText(source, 100) ?? '';
  const previous = context.previous ?? null;
  const previousCursor = previous?.cursor ?? (typeof cursor === 'string' && cursor ? cursor : null);
  const scanEpoch = safeText(epoch, 100) ?? safeText(previous?.scanEpoch, 100) ?? '';
  const nowDate = context.now === undefined ? new Date() : new Date(context.now);
  const nowIso = Number.isFinite(nowDate.getTime()) ? nowDate.toISOString() : new Date(0).toISOString();
  const pageSize = clampPageSize(context.pageSize, 100);
  const events = Array.isArray(context.rows) ? context.rows : [];
  const newReceipts = Array.isArray(context.newReceipts) ? context.newReceipts : [];

  if (!cleanSource || !scanEpoch) {
    return {
      ok: false, source: cleanSource, scanEpoch, changes: [], nextCursor: previousCursor,
      completeness: 'unknown',
      checkpoint: {
        source: cleanSource, cursor: previousCursor, scanEpoch, highWater: previous?.highWater ?? null,
        lastAttemptAt: nowIso, lastSuccessAt: previous?.lastSuccessAt ?? null, lastErrorCode: 'invalid_request',
        pagesProcessed: previous?.pagesProcessed ?? 0, revision: previous?.revision ?? 1, completeness: 'unknown'
      },
      skipped: [], duplicates: [], highWater: previous?.highWater ?? null, hasMore: false, errorCode: 'invalid_request'
    };
  }

  if (context.fail) {
    const errorCode = safeText(context.errorCode, 80) ?? 'page_read_failed';
    return {
      ok: false, source: cleanSource, scanEpoch, changes: [], nextCursor: previousCursor,
      completeness: 'partial',
      checkpoint: {
        source: cleanSource, cursor: previousCursor, scanEpoch, highWater: previous?.highWater ?? null,
        lastAttemptAt: nowIso, lastSuccessAt: previous?.lastSuccessAt ?? null, lastErrorCode: errorCode,
        pagesProcessed: previous?.pagesProcessed ?? 0, revision: previous?.revision ?? 1, completeness: 'partial'
      },
      skipped: [], duplicates: [], highWater: previous?.highWater ?? null, hasMore: false, errorCode
    };
  }

  const seen = new Set<string>(context.seenKeys ?? []);
  const skipped: Array<{ id: string; reason: string }> = [];
  const duplicates: string[] = [];
  const incoming = [...newReceipts, ...events].filter((row): row is SyncRow => Boolean(row && typeof row.id === 'string' && row.id.length <= 200));
  const valid = incoming.filter((row) => {
    const stamp = isIsoDateTime(row.updatedAt) ? row.updatedAt : isIsoDateTime(row.receivedAt) ? row.receivedAt : '';
    const versionedKey = `${cleanSource}:${row.id}:${stamp}`;
    const legacyKey = `${cleanSource}:${row.id}`;
    if (seen.has(versionedKey) || (seen.has(legacyKey) && !stamp)) {
      duplicates.push(row.id);
      return false;
    }
    seen.add(versionedKey);
    return true;
  });

  const newRows = valid.filter((row) => newReceipts.some((receipt) => receipt.id === row.id));
  const remaining = valid.filter((row) => !newRows.includes(row));
  const afterCursor = remaining
    .filter((row) => !previousCursor || row.id > previousCursor)
    .sort((a, b) => a.id.localeCompare(b.id));
  const newPage = newRows.slice(0, pageSize);
  const slots = Math.max(0, pageSize - newPage.length);
  const page = [...newPage, ...afterCursor.slice(0, slots)];
  const hasMore = newRows.length > newPage.length || afterCursor.length > slots;
  const cursorRows = page.filter((row) => !newRows.includes(row));
  const nextCursor = cursorRows.length
    ? cursorRows[cursorRows.length - 1].id
    : (page.length ? previousCursor : null);

  const changes: SyncChange[] = [];
  let highWater = previous?.highWater ?? null;
  for (const row of page) {
    if (row.skipReason) {
      skipped.push({ id: row.id, reason: safeText(row.skipReason, 100) ?? 'skipped' });
    }
    const stamp = isIsoDateTime(row.updatedAt) ? row.updatedAt : isIsoDateTime(row.receivedAt) ? row.receivedAt : null;
    if (stamp && (!highWater || stamp > highWater)) highWater = stamp;
    changes.push({
      key: `${cleanSource}:${row.id}:${stamp ?? ''}`,
      action: row.deleted ? 'close' : 'upsert',
      id: row.id,
      updatedAt: stamp,
      data: row.data
    });
  }

  const checkpoint: SyncCheckpoint = {
    source: cleanSource,
    cursor: nextCursor,
    scanEpoch,
    highWater,
    lastAttemptAt: nowIso,
    lastSuccessAt: nowIso,
    lastErrorCode: null,
    pagesProcessed: (previous?.pagesProcessed ?? 0) + (page.length ? 1 : 0),
    revision: (previous?.revision ?? 0) + 1,
    completeness: hasMore ? 'partial' : 'complete'
  };

  return {
    ok: true, source: cleanSource, scanEpoch, changes, nextCursor,
    completeness: checkpoint.completeness, checkpoint, skipped,
    duplicates: [...new Set(duplicates)], highWater, hasMore
  };
}

/**
 * BQ-18: walk one source with a keyset cursor until complete or the page cap.
 * A failed page keeps the previous cursor and marks the checkpoint partial.
 * Every saved page advances the cursor, so rows past the first page are reached.
 */
export async function runSyncSource(
  source: string,
  previous: Partial<SyncCheckpoint> | null,
  readPage: (afterId: string | null, limit: number) => Promise<SyncRow[]>,
  saveCheckpoint: (checkpoint: SyncCheckpoint) => Promise<void>,
  options: {
    pageSize?: number; maxPages?: number; now?: () => string;
    deadline?: number; nowMs?: () => number;
  } = {}
): Promise<{ rowsProcessed: number; pages: number; checkpoint: SyncCheckpoint; complete: boolean; changes: SyncChange[] }> {
  const pageSize = clampPageSize(options.pageSize, 100);
  const maxPages = Math.max(1, options.maxPages ?? 20);
  const nowIso = options.now ?? (() => new Date().toISOString());
  const nowMs = options.nowMs ?? Date.now;
  const state: SyncCheckpoint = {
    source, scanEpoch: '', highWater: null, lastAttemptAt: null, lastSuccessAt: null,
    lastErrorCode: null, pagesProcessed: 0, revision: 0, completeness: 'unknown',
    ...previous,
    cursor: typeof previous?.cursor === 'string' && previous.cursor ? previous.cursor : null
  };
  state.scanEpoch = safeText(previous?.scanEpoch, 100) ?? nowIso();
  const baseline = { ...state };
  const changes: SyncChange[] = [];
  let pages = 0;
  let complete = false;
  let checkpoint = baseline;
  for (let index = 0; index < maxPages; index += 1) {
    if (options.deadline !== undefined && nowMs() >= options.deadline) {
      throw new WorkerTimeoutError('Rollout sync reached its time budget');
    }
    let rows: SyncRow[];
    try {
      rows = await readPage(checkpoint.cursor, pageSize);
    } catch (error) {
      const failed: SyncCheckpoint = {
        ...checkpoint, lastAttemptAt: nowIso(), lastSuccessAt: checkpoint.lastSuccessAt,
        lastErrorCode: error instanceof WorkerTimeoutError ? 'timeout' : 'page_read_failed',
        completeness: 'partial'
      };
      await saveCheckpoint(failed);
      throw error;
    }
    const page = syncPage(source, checkpoint.cursor, checkpoint.scanEpoch, {
      rows, previous: checkpoint, now: nowIso(), pageSize
    });
    if (!page.ok) {
      await saveCheckpoint(page.checkpoint);
      throw new Error('Rollout sync page failed');
    }
    changes.push(...page.changes);
    pages += 1;
    const lastId = rows.length ? rows[rows.length - 1].id : null;
    if (rows.length < pageSize) {
      checkpoint = {
        ...page.checkpoint, cursor: null, completeness: 'complete', lastErrorCode: null
      };
      complete = true;
    } else {
      checkpoint = {
        ...page.checkpoint, cursor: lastId ?? checkpoint.cursor, completeness: 'partial', lastErrorCode: null
      };
    }
    await saveCheckpoint(checkpoint);
    if (complete) break;
  }
  return { rowsProcessed: changes.length, pages, checkpoint, complete, changes };
}

export type ReminderCycleState = 'open' | 'sent' | 'closed' | 'suppressed' | 'snoozed' | 'archived';

export interface ReminderCycle {
  id?: string;
  sourceKind: string;
  sourceId: string;
  reason: string;
  evidenceVersion: string;
  state: ReminderCycleState;
  followupId?: string | null;
  snoozedUntil?: string | null;
  lastContactAt?: string | null;
  archiveReason?: string | null;
}

export interface ReminderCandidate {
  sourceKind: string;
  sourceId: string;
  reason: string;
  evidenceVersion: string;
  followupId?: string | null;
  suppressed?: boolean;
  suppressionReason?: string | null;
  closed?: boolean;
  snoozedUntil?: string | null;
  newerContactAt?: string | null;
  existingLiveRowId?: string;
}

export interface ReminderPlan {
  upsert: ReminderCycle[];
  unchanged: ReminderCycle[];
  suppressed: ReminderCycle[];
  archive: ReminderCycle[];
  skipped: string[];
}

export function reminderCycleKey(sourceKind: string, sourceId: string, reason: string, evidenceVersion: string): string {
  return `${sourceKind}:${sourceId}:${reason}:${evidenceVersion}`;
}

/** Re-evaluate cycles without duplicating obligations or colliding with legacy rows. */
export function planReminderCycles(
  candidates: ReminderCandidate[],
  existing: ReminderCycle[] = [],
  options: { asOf?: string; seenKeys?: string[] } = {}
): ReminderPlan {
  const asOf = isIsoDateTime(options.asOf) ? options.asOf : new Date().toISOString();
  const asOfDate = asOf.slice(0, 10);
  const byKey = new Map<string, ReminderCycle>();
  const seen = new Set<string>(options.seenKeys ?? []);
  for (const cycle of existing) {
    byKey.set(reminderCycleKey(cycle.sourceKind, cycle.sourceId, cycle.reason, cycle.evidenceVersion), cycle);
  }
  const bySource = new Map<string, ReminderCycle[]>();
  for (const cycle of existing) {
    const key = `${cycle.sourceKind}:${cycle.sourceId}:${cycle.reason}`;
    bySource.set(key, [...(bySource.get(key) ?? []), cycle]);
  }
  const upsert: ReminderCycle[] = [];
  const unchanged: ReminderCycle[] = [];
  const suppressed: ReminderCycle[] = [];
  const archive: ReminderCycle[] = [];
  const skipped: string[] = [];

  for (const candidate of candidates) {
    if (!safeText(candidate.sourceKind, 40) || !safeText(candidate.sourceId, 160) || !safeText(candidate.reason, 80)) {
      skipped.push('invalid_candidate');
      continue;
    }
    const evidenceVersion = safeText(candidate.evidenceVersion, 120) ?? '0';
    const key = reminderCycleKey(candidate.sourceKind, candidate.sourceId, candidate.reason, evidenceVersion);
    const existingExact = byKey.get(key);
    const existingExactId = existingExact?.id;
    const existingExactFollowupId = existingExact?.followupId;
    const sourceKey = `${candidate.sourceKind}:${candidate.sourceId}:${candidate.reason}`;
    const older = (bySource.get(sourceKey) ?? []).filter((cycle) => cycle.evidenceVersion !== evidenceVersion && cycle.state === 'open');
    const shouldSuppress = Boolean(candidate.suppressed || candidate.closed || candidate.newerContactAt);
    const wake = candidate.snoozedUntil && candidate.snoozedUntil > asOfDate;

    if (existingExact) {
      if (shouldSuppress && existingExact.state === 'open') {
        const archived = { ...existingExact, state: 'archived' as const, archiveReason: candidate.suppressionReason ?? 'newer_evidence' };
        archive.push(archived);
        byKey.set(key, archived);
      } else if (wake && existingExact.state === 'open') {
        unchanged.push(existingExact);
      } else {
        unchanged.push(existingExact);
      }
      seen.add(key);
      continue;
    }

    for (const old of older) {
      const oldKey = reminderCycleKey(old.sourceKind, old.sourceId, old.reason, old.evidenceVersion);
      const archived = { ...old, state: 'archived' as const, archiveReason: 'superseded_by_new_evidence' };
      if (!archive.some((item) => reminderCycleKey(item.sourceKind, item.sourceId, item.reason, item.evidenceVersion) === oldKey)) {
        archive.push(archived);
      }
      byKey.set(oldKey, archived);
    }

    const cycle: ReminderCycle = {
      id: existingExactId ?? (candidate.existingLiveRowId ?? sha256(key).slice(0, 24)),
      sourceKind: candidate.sourceKind,
      sourceId: candidate.sourceId,
      reason: candidate.reason,
      evidenceVersion,
      state: shouldSuppress ? 'suppressed' : wake ? 'snoozed' : 'open',
      followupId: candidate.followupId ?? existingExactFollowupId ?? null,
      snoozedUntil: candidate.snoozedUntil ?? null,
      lastContactAt: candidate.newerContactAt ?? null,
      archiveReason: shouldSuppress ? (candidate.suppressionReason ?? (candidate.closed ? 'closed' : 'newer_contact')) : null
    };
    byKey.set(key, cycle);
    seen.add(key);
    if (cycle.state === 'suppressed') suppressed.push(cycle);
    else upsert.push(cycle);
  }

  return { upsert, unchanged, suppressed, archive, skipped };
}

/** Days waiting is always calculated against the latest confirmed outbound evidence. */
export function daysWaiting(latestConfirmedOutboundAt: string | null | undefined, queuedQuoteAt: string | null | undefined, asOf: string): number | null {
  const evidence = isIsoDateTime(latestConfirmedOutboundAt) ? latestConfirmedOutboundAt : null;
  if (!evidence) return null;
  if (queuedQuoteAt && isIsoDateTime(queuedQuoteAt) && queuedQuoteAt > evidence) {
    // A queued quote is pending, not a sent quote.
    return null;
  }
  const start = Date.parse(`${evidence.slice(0, 10)}T12:00:00Z`);
  const end = Date.parse(`${asOf.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86_400_000);
}

export function isSyncStale(lastSuccessAt: string | null | undefined, asOf: string | Date, maxMinutes = 15): boolean {
  if (!isIsoDateTime(lastSuccessAt)) return true;
  const now = asOf instanceof Date ? asOf.getTime() : Date.parse(asOf);
  return !Number.isFinite(now) || now - Date.parse(lastSuccessAt) > maxMinutes * 60_000;
}
