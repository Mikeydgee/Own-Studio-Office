/**
 * Shared read-health helpers for rollout loaders.
 * A loader must pass its query results through these helpers so an error or a
 * capped page turns into `unavailable`/`capped` instead of empty data.
 */
export interface QueryResult<T> {
  data: T[] | null;
  error?: unknown;
}

export interface SingleQueryResult<T> {
  data: T | null;
  error?: unknown;
}

export interface ReadOutcome<T> {
  rows: T[];
  unavailable: boolean;
  capped: boolean;
}

/** Read a list query, keeping read errors and row-limit overflow visible. */
export function readRows<T>(result: QueryResult<T> | null | undefined, limit?: number): ReadOutcome<T> {
  const rows = Array.isArray(result?.data) ? result!.data as T[] : [];
  const unavailable = Boolean(result?.error) || !result || !Array.isArray(result?.data);
  const capped = Boolean(limit && rows.length >= limit);
  return { rows, unavailable, capped };
}

/** Read a single-row query. A missing row is not an error; a failed read is. */
export function readOne<T>(result: SingleQueryResult<T> | null | undefined): { row: T | null; unavailable: boolean } {
  return {
    row: result?.data ?? null,
    unavailable: Boolean(result?.error) || !result
  };
}

/** True when any query failed or hit its row cap. */
export function anyUnhealthy(...outcomes: Array<{ unavailable?: boolean; capped?: boolean }>): boolean {
  return outcomes.some((outcome) => Boolean(outcome.unavailable || outcome.capped));
}
