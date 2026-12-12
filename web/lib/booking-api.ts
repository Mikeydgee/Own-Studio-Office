import 'server-only';
import { createHash } from 'node:crypto';
import {
  API_IP_RATE_LIMIT, API_TOKEN_PATTERN, API_TOKEN_RATE_LIMIT, bearerToken, hasScope,
  tokenHint, type ApiScope
} from './api-tokens';
import {
  rateLimitHeaders, withIdempotentReplay, type IdempotencyDraft, type IdempotencyRow,
  type IdempotencyStore, type RateLimitState
} from './api-idempotency';
import { bookingApiError } from './booking-api-contract';
import { workerConfigured } from './config';
import { systemClient } from './supabase';

type StudioDb = ReturnType<typeof systemClient>;

interface ResolvedToken {
  token_id: string;
  token_name: string;
  owner_id: string;
  scopes: string[];
}

export interface BookingApiContext {
  db: StudioDb;
  tokenId: string;
  tokenName: string;
  ownerId: string;
  scopes: string[];
}

export interface BookingApiOptions {
  idempotency?: boolean;
}

function ipBucket(request: Request) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')?.trim() || 'unknown';
  const hash = createHash('sha256').update(forwarded).digest('hex').slice(0, 32);
  return `ip:${hash}`;
}

async function rateState(db: StudioDb, bucket: string, limit: number): Promise<RateLimitState | null> {
  const { data, error } = await db.rpc('studio_api_rate_state', { p_bucket: bucket, p_limit: limit });
  if (error) return null;
  const row = (data as RateLimitState[] | null)?.[0];
  return row ?? null;
}

async function record(
  db: StudioDb, request: Request, tokenId: string | null, hint: string | null,
  status: number, bucket: string
) {
  let route = new URL(request.url).pathname;
  if (!/^\/[A-Za-z0-9/_-]{1,160}$/.test(route)) route = '/api/v1';
  const method = request.method === 'POST' ? 'POST' : 'GET';
  try {
    await db.rpc('studio_api_record_request', {
      p_token: tokenId, p_hint: hint, p_route: route, p_method: method, p_status: status, p_bucket: bucket
    });
  } catch {
    // Activity is best effort. The request result is still returned.
  }
}

interface LimitWindow {
  bucket: string;
  limit: number;
  prefix: 'x-ratelimit' | 'x-ip-ratelimit';
}

/**
 * Record the status, then read each enforced window again. Authenticated
 * requests report both the token and address windows so neither limit is
 * hidden. The standard x-ratelimit headers describe the window that applies
 * to the request; x-ip-ratelimit always describes the address window.
 */
async function finalize(
  db: StudioDb, request: Request, response: Response,
  tokenId: string | null, hint: string | null, recordBucket: string, windows: LimitWindow[]
) {
  await record(db, request, tokenId, hint, response.status, recordBucket);
  for (const window of windows) {
    const state = await rateState(db, window.bucket, window.limit);
    if (!state) continue;
    const headers = rateLimitHeaders(window.limit, state);
    for (const [name, value] of Object.entries(headers)) {
      response.headers.set(`${window.prefix}${name.slice('x-ratelimit'.length)}`, value);
    }
    if (response.status === 429 && window.prefix === 'x-ratelimit') {
      response.headers.set('retry-after', headers['x-ratelimit-reset']);
    }
  }
  return response;
}

/**
 * Authenticate one `/api/v1` request, enforce the token scope and rate limit,
 * run the handler and record the final status. Every refusal is a JSON error
 * with no client data and `cache-control: no-store`.
 *
 * A mutating booking route can opt into token-scoped idempotency. The handler
 * does not run on a replay, so a retry cannot create a second row or webhook.
 * A null scope accepts any valid live token (the health check).
 */
export async function withBookingApi(
  request: Request, scope: ApiScope | null, handler: (context: BookingApiContext) => Promise<Response>,
  options: BookingApiOptions = {}
) {
  if (!workerConfigured()) {
    return bookingApiError(503, 'database_not_configured', 'The booking API is not configured on the server.');
  }

  const db = systemClient();
  const token = bearerToken(request);
  const hint = tokenHint(token);
  const ip = ipBucket(request);

  if (!token || !API_TOKEN_PATTERN.test(token)) {
    const ipState = await rateState(db, ip, API_IP_RATE_LIMIT);
    if (!ipState) {
      return bookingApiError(503, 'database_error', 'The booking API could not check the request.');
    }
    const response = ipState.allowed
      ? bookingApiError(401, token ? 'invalid_token' : 'missing_token',
        'Send a valid bearer token in the Authorization header.', undefined,
        { 'www-authenticate': 'Bearer' })
      : bookingApiError(429, 'rate_limited', 'Too many requests. Try again later.', undefined,
        { 'retry-after': '60' });
    return finalize(db, request, response, null, hint, ip, [
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ratelimit' }
    ]);
  }

  const ipState = await rateState(db, ip, API_IP_RATE_LIMIT);
  if (!ipState) {
    return bookingApiError(503, 'database_error', 'The booking API could not check the request.');
  }
  if (!ipState.allowed) {
    const response = bookingApiError(429, 'rate_limited', 'Too many requests. Try again later.', undefined,
      { 'retry-after': '60' });
    return finalize(db, request, response, null, hint, ip, [
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ratelimit' }
    ]);
  }

  const { data, error } = await db.rpc('studio_api_token_resolve', { p_token: token });
  if (error) {
    const response = bookingApiError(500, 'database_error', 'The booking API could not resolve the token.');
    return finalize(db, request, response, null, hint, ip, [
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ratelimit' }
    ]);
  }
  const resolved = (data as ResolvedToken[] | null)?.[0];
  if (!resolved) {
    const response = bookingApiError(401, 'invalid_token',
      'The token is unknown, revoked or expired.', undefined, { 'www-authenticate': 'Bearer' });
    return finalize(db, request, response, null, hint, ip, [
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ratelimit' }
    ]);
  }

  const bucket = `token:${resolved.token_id}`;
  const tokenState = await rateState(db, bucket, API_TOKEN_RATE_LIMIT);
  if (!tokenState) {
    const response = bookingApiError(503, 'database_error', 'The booking API could not check the rate limit.');
    return finalize(db, request, response, resolved.token_id, hint, bucket, [
      { bucket, limit: API_TOKEN_RATE_LIMIT, prefix: 'x-ratelimit' }
    ]);
  }
  if (!tokenState.allowed) {
    const response = bookingApiError(429, 'rate_limited', 'Too many requests for this token. Try again later.', undefined,
      { 'retry-after': '60' });
    return finalize(db, request, response, resolved.token_id, hint, bucket, [
      { bucket, limit: API_TOKEN_RATE_LIMIT, prefix: 'x-ratelimit' },
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ip-ratelimit' }
    ]);
  }

  if (scope && !hasScope(resolved.scopes, scope)) {
    const response = bookingApiError(403, 'insufficient_scope',
      `This token needs the ${scope} scope.`, undefined, { 'x-studio-required-scope': scope });
    return finalize(db, request, response, resolved.token_id, hint, bucket, [
      { bucket, limit: API_TOKEN_RATE_LIMIT, prefix: 'x-ratelimit' },
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ip-ratelimit' }
    ]);
  }

  const context = {
    db, tokenId: resolved.token_id, tokenName: resolved.token_name,
    ownerId: resolved.owner_id, scopes: resolved.scopes
  };
  const store: IdempotencyStore = {
    begin: async (draft: IdempotencyDraft) => {
      const { data, error } = await db.rpc('studio_api_idempotency_begin', {
        p_owner: context.ownerId, p_token: context.tokenId, p_key: draft.key,
        p_method: draft.method, p_route: draft.route, p_hash: draft.hash
      });
      return error ? null : ((data as IdempotencyRow[] | null)?.[0] ?? null);
    },
    finish: async (draft, status, body, location) => {
      const { error } = await db.rpc('studio_api_idempotency_finish', {
        p_owner: context.ownerId, p_key: draft.key, p_status: status,
        p_body: body, p_location: location
      });
      return !error;
    },
    clear: async (draft) => {
      const { error } = await db.rpc('studio_api_idempotency_clear', {
        p_owner: context.ownerId, p_key: draft.key
      });
      return !error;
    }
  };
  try {
    const response = options.idempotency && request.method === 'POST'
      ? await withIdempotentReplay(request, context.tokenId, store, () => handler(context))
      : await handler(context);
    return finalize(db, request, response, resolved.token_id, hint, bucket, [
      { bucket, limit: API_TOKEN_RATE_LIMIT, prefix: 'x-ratelimit' },
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ip-ratelimit' }
    ]);
  } catch {
    const response = bookingApiError(500, 'server_error', 'The booking could not be processed.');
    return finalize(db, request, response, resolved.token_id, hint, bucket, [
      { bucket, limit: API_TOKEN_RATE_LIMIT, prefix: 'x-ratelimit' },
      { bucket: ip, limit: API_IP_RATE_LIMIT, prefix: 'x-ip-ratelimit' }
    ]);
  }
}
