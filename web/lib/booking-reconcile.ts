import type { BookingApiProblem } from './booking-api-contract.ts';

export const BOOKING_RECONCILE_DEFAULT_LIMIT = 25;
export const BOOKING_RECONCILE_MAX_LIMIT = 50;
export const BOOKING_RECONCILE_STATUSES = ['pending', 'confirmed', 'cancelled'] as const;

export interface BookingReconcileCursor {
  updatedAt: string;
  id: string;
  snapshot: string;
}

export interface BookingReconcileQuery {
  limit: number;
  from: string | null;
  to: string | null;
  status: string[] | null;
  updatedSince: string | null;
  cursor: BookingReconcileCursor | null;
}

export interface BookingReconcilePage {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
  snapshot: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const cursorTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function isoDate(value: string) {
  if (!timestamp.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/**
 * Keep the exact Postgres timestamp text, including microseconds. Converting to
 * a JavaScript Date truncates to milliseconds and can make a cursor repeat the
 * page it came from.
 */
function cursorDate(value: string) {
  return cursorTimestamp.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}

function queryTimestamp(search: URLSearchParams, name: string):
  { ok: true; value: string | null } | { ok: false; problem: BookingApiProblem } {
  const raw = search.get(name);
  if (raw === null || raw.trim() === '') return { ok: true, value: null };
  const value = isoDate(raw.trim());
  if (!value) {
    return {
      ok: false,
      problem: { field: name, message: `Use an ISO 8601 UTC timestamp with a Z suffix, such as 2026-12-12T10:00:00.000Z.` }
    };
  }
  return { ok: true, value };
}

function validUuid(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

/** Opaque, URL-safe cursor. It carries the row key and the fixed page snapshot. */
export function encodeBookingCursor(cursor: BookingReconcileCursor) {
  return Buffer.from(JSON.stringify({
    v: 1, u: cursor.updatedAt, i: cursor.id, s: cursor.snapshot
  }), 'utf8').toString('base64url');
}

export function decodeBookingCursor(value: string): BookingReconcileCursor | null {
  if (!value || value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  if (row.v !== 1) return null;
  const updatedAt = typeof row.u === 'string' ? cursorDate(row.u) : null;
  const snapshot = typeof row.s === 'string' ? cursorDate(row.s) : null;
  if (!updatedAt || !snapshot || !validUuid(row.i)) return null;
  if (Date.parse(updatedAt) > Date.parse(snapshot)) return null;
  return { updatedAt, id: row.i, snapshot };
}

/**
 * Parse and bound a reconciliation list request. Unknown parameters are
 * ignored. A page snapshot is fixed by the first request and carried only by
 * the opaque cursor, so a caller cannot widen it on a later page.
 */
export function parseBookingReconcileQuery(search: URLSearchParams):
  { ok: true; query: BookingReconcileQuery } | { ok: false; problem: BookingApiProblem } {
  const rawLimit = search.get('limit');
  let limit = BOOKING_RECONCILE_DEFAULT_LIMIT;
  if (rawLimit !== null && rawLimit !== '') {
    if (!/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > BOOKING_RECONCILE_MAX_LIMIT) {
      return {
        ok: false,
        problem: { field: 'limit', message: `Use a page size between 1 and ${BOOKING_RECONCILE_MAX_LIMIT}.` }
      };
    }
    limit = Number(rawLimit);
  }

  const from = queryTimestamp(search, 'from');
  if (!from.ok) return from;
  const to = queryTimestamp(search, 'to');
  if (!to.ok) return to;
  if (from.value && to.value && Date.parse(to.value) < Date.parse(from.value)) {
    return {
      ok: false,
      problem: { field: 'to', message: 'The end of the start-time window must be on or after the start.' }
    };
  }

  const updatedSince = queryTimestamp(search, 'updated_since');
  if (!updatedSince.ok) return updatedSince;

  const requestedStatuses = search.getAll('status').flatMap((value) => value.split(',')).map((value) => value.trim());
  let status: string[] | null = null;
  if (requestedStatuses.length) {
    if (requestedStatuses.some((value) => !value)) {
      return { ok: false, problem: { field: 'status', message: 'Use pending, confirmed or cancelled.' } };
    }
    const clean = [...new Set(requestedStatuses)];
    if (clean.some((value) => !(BOOKING_RECONCILE_STATUSES as readonly string[]).includes(value))) {
      return { ok: false, problem: { field: 'status', message: 'Use pending, confirmed or cancelled.' } };
    }
    status = clean;
  }

  const rawCursor = search.get('cursor');
  const cursor = rawCursor === null || rawCursor === '' ? null : decodeBookingCursor(rawCursor);
  if (rawCursor && !cursor) {
    return { ok: false, problem: { field: 'cursor', message: 'Use the next_cursor value from the previous page.' } };
  }

  return {
    ok: true,
    query: {
      limit,
      from: from.value,
      to: to.value,
      status,
      updatedSince: updatedSince.value,
      cursor
    }
  };
}

/**
 * Build the public page metadata. The SQL page returns one extra row so a
 * full walk can report `has_more` without an extra count.
 */
export function bookingReconcilePage(
  rows: { id: string; updated_at: string; snapshot: string }[],
  limit: number,
  fallbackSnapshot: string
): BookingReconcilePage {
  const hasMore = rows.length > limit;
  const visible = rows.slice(0, limit);
  const last = visible[visible.length - 1];
  return {
    limit,
    hasMore,
    nextCursor: hasMore && last
      ? encodeBookingCursor({ updatedAt: last.updated_at, id: last.id, snapshot: last.snapshot })
      : null,
    snapshot: visible[0]?.snapshot ?? fallbackSnapshot
  };
}
