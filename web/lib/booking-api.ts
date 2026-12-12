import 'server-only';
import { createHash } from 'node:crypto';
import {
  API_IP_RATE_LIMIT, API_TOKEN_PATTERN, API_TOKEN_RATE_LIMIT, bearerToken, hasScope,
  tokenHint, type ApiScope
} from './api-tokens';
import { bookingApiError } from './booking-api-contract';
import { workerConfigured } from './config';
import { systemClient } from './supabase';

type StudioDb = ReturnType<typeof systemClient>;

interface ResolvedToken {
  token_id: string;
  token_name: string;
  scopes: string[];
}

export interface BookingApiContext {
  db: StudioDb;
  tokenId: string;
  tokenName: string;
  scopes: string[];
}

function ipBucket(request: Request) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')?.trim() || 'unknown';
  const hash = createHash('sha256').update(forwarded).digest('hex').slice(0, 32);
  return `ip:${hash}`;
}

async function allowed(db: StudioDb, bucket: string, limit: number) {
  const { data, error } = await db.rpc('studio_api_rate_ok', { p_bucket: bucket, p_limit: limit });
  return error ? null : data === true;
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

/**
 * Authenticate one `/api/v1/bookings` request, enforce the token scope and rate
 * limit, run the handler and record the final status. Every refusal is a JSON
 * error with no client data and `cache-control: no-store`.
 */
export async function withBookingApi(
  request: Request, scope: ApiScope, handler: (context: BookingApiContext) => Promise<Response>
) {
  if (!workerConfigured()) {
    return bookingApiError(503, 'database_not_configured', 'The booking API is not configured on the server.');
  }

  const db = systemClient();
  const token = bearerToken(request);
  const hint = tokenHint(token);
  const ip = ipBucket(request);

  if (!token || !API_TOKEN_PATTERN.test(token)) {
    const ipAllowed = await allowed(db, ip, API_IP_RATE_LIMIT);
    if (ipAllowed === null) {
      return bookingApiError(503, 'database_error', 'The booking API could not check the request.');
    }
    if (!ipAllowed) {
      await record(db, request, null, hint, 429, ip);
      return bookingApiError(429, 'rate_limited', 'Too many requests. Try again in one minute.', undefined,
        { 'retry-after': '60' });
    }
    await record(db, request, null, hint, 401, ip);
    return bookingApiError(401, token ? 'invalid_token' : 'missing_token',
      'Send a valid bearer token in the Authorization header.', undefined,
      { 'www-authenticate': 'Bearer' });
  }

  const ipAllowed = await allowed(db, ip, API_IP_RATE_LIMIT);
  if (ipAllowed === null) {
    return bookingApiError(503, 'database_error', 'The booking API could not check the request.');
  }
  if (!ipAllowed) {
    await record(db, request, null, hint, 429, ip);
    return bookingApiError(429, 'rate_limited', 'Too many requests. Try again in one minute.', undefined,
      { 'retry-after': '60' });
  }

  const { data, error } = await db.rpc('studio_api_token_resolve', { p_token: token });
  if (error) {
    await record(db, request, null, hint, 500, ip);
    return bookingApiError(500, 'database_error', 'The booking API could not resolve the token.');
  }
  const resolved = (data as ResolvedToken[] | null)?.[0];
  if (!resolved) {
    await record(db, request, null, hint, 401, ip);
    return bookingApiError(401, 'invalid_token',
      'The token is unknown, revoked or expired.', undefined, { 'www-authenticate': 'Bearer' });
  }

  const bucket = `token:${resolved.token_id}`;
  const tokenAllowed = await allowed(db, bucket, API_TOKEN_RATE_LIMIT);
  if (tokenAllowed === null) {
    await record(db, request, resolved.token_id, hint, 503, bucket);
    return bookingApiError(503, 'database_error', 'The booking API could not check the rate limit.');
  }
  if (!tokenAllowed) {
    await record(db, request, resolved.token_id, hint, 429, bucket);
    return bookingApiError(429, 'rate_limited', 'Too many requests for this token. Try again in one minute.', undefined,
      { 'retry-after': '60' });
  }

  if (!hasScope(resolved.scopes, scope)) {
    await record(db, request, resolved.token_id, hint, 403, bucket);
    return bookingApiError(403, 'insufficient_scope',
      `This token needs the ${scope} scope.`, undefined, { 'x-studio-required-scope': scope });
  }

  try {
    const response = await handler({
      db, tokenId: resolved.token_id, tokenName: resolved.token_name, scopes: resolved.scopes
    });
    await record(db, request, resolved.token_id, hint, response.status, bucket);
    return response;
  } catch {
    await record(db, request, resolved.token_id, hint, 500, bucket);
    return bookingApiError(500, 'server_error', 'The booking could not be processed.');
  }
}
