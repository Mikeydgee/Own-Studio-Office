import { createHash } from 'node:crypto';
import { API_VERSION } from './api-tokens.ts';
import { bookingApiError } from './booking-api-contract.ts';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_KEY_MAX = 255;
const visibleKey = /^[\x21-\x7e]+$/;

export type IdempotencyKey =
  | { present: false }
  | { present: true; key: string }
  | { present: true; problem: string };

/** Read and validate an optional Idempotency-Key without touching the body. */
export function readIdempotencyKey(request: Request): IdempotencyKey {
  const value = request.headers.get(IDEMPOTENCY_KEY_HEADER);
  if (value === null) return { present: false };
  if (!value || value.length > IDEMPOTENCY_KEY_MAX || !visibleKey.test(value)) {
    return {
      present: true,
      problem: `Use an Idempotency-Key between 1 and ${IDEMPOTENCY_KEY_MAX} visible characters.`
    };
  }
  return { present: true, key: value };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort().map((key) =>
      `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Hash the effective request payload, not its formatting. JSON object key
 * order and whitespace do not change the hash; any changed value does.
 */
export function idempotencyPayloadHash(raw: string) {
  const trimmed = raw.trim();
  let value = trimmed;
  if (trimmed) {
    try {
      value = `json:${canonical(JSON.parse(trimmed))}`;
    } catch {
      // Invalid JSON still needs a stable replay identity.
    }
  }
  return createHash('sha256').update(value).digest('hex');
}

export interface RateLimitState {
  allowed: boolean;
  remaining: number;
  reset_at: string;
}

export interface IdempotencyRow {
  outcome: string;
  response_status: number | null;
  response_body: string | null;
  response_location: string | null;
}

export interface IdempotencyDraft {
  token: string;
  key: string;
  method: string;
  route: string;
  hash: string;
}

export interface IdempotencyStore {
  begin(draft: IdempotencyDraft): Promise<IdempotencyRow | null>;
  finish(draft: IdempotencyDraft, status: number, body: string, location: string | null): Promise<boolean>;
  clear(draft: IdempotencyDraft): Promise<boolean>;
}

function replayResponse(row: IdempotencyRow) {
  if (!row.response_body || row.response_status === null) {
    return bookingApiError(503, 'database_error', 'The saved API response could not be replayed.');
  }
  return new Response(row.response_body, {
    status: row.response_status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-studio-api-version': API_VERSION,
      'idempotency-replayed': 'true',
      ...(row.response_location ? { location: row.response_location } : {})
    }
  });
}

/**
 * Run one mutation through an owner-scoped idempotency store. A replay returns
 * the saved status and body and never calls `run`, so booking and outbox side
 * effects happen once. The caller supplies the store so this stays testable.
 */
export async function withIdempotentReplay(
  request: Request, token: string, store: IdempotencyStore, run: () => Promise<Response>
): Promise<Response> {
  const read = readIdempotencyKey(request);
  if (!read.present) return run();
  if ('problem' in read) {
    return bookingApiError(400, 'invalid_idempotency_key', read.problem, 'idempotency-key');
  }

  const draft: IdempotencyDraft = {
    token,
    key: read.key,
    method: request.method,
    route: new URL(request.url).pathname,
    hash: idempotencyPayloadHash(await request.clone().text())
  };
  const row = await store.begin(draft);
  if (!row || row.outcome === 'invalid') {
    return bookingApiError(503, 'database_error', 'The request idempotency record could not be read.');
  }
  if (row.outcome === 'conflict') {
    return bookingApiError(409, 'idempotency_conflict',
      'This Idempotency-Key was already used for a different request.', 'idempotency-key');
  }
  if (row.outcome === 'pending') {
    return bookingApiError(409, 'idempotency_in_progress',
      'This request is still being processed. Retry with the same key after one second.', undefined,
      { 'retry-after': '1' });
  }
  if (row.outcome === 'replay') return replayResponse(row);
  if (row.outcome !== 'new') {
    return bookingApiError(503, 'database_error', 'The request idempotency record could not be started.');
  }

  try {
    const response = await run();
    if (response.status < 500) {
      await store.finish(draft, response.status, await response.clone().text(), response.headers.get('location'));
    } else {
      await store.clear(draft);
    }
    return response;
  } catch (error) {
    await store.clear(draft);
    throw error;
  }
}

/** Turn the limiter's window state into truthful response headers. */
export function rateLimitHeaders(limit: number, state: RateLimitState, now = Date.now()) {
  const resetAt = Date.parse(state.reset_at);
  const reset = Number.isFinite(resetAt)
    ? Math.min(60, Math.max(0, Math.ceil((resetAt - now) / 1000)))
    : 60;
  return {
    'x-ratelimit-limit': String(limit),
    'x-ratelimit-remaining': String(Math.max(0, state.remaining)),
    'x-ratelimit-reset': String(reset)
  };
}
