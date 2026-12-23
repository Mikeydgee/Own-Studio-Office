import { createHash, timingSafeEqual } from 'node:crypto';
import { rateLimitHeaders, type RateLimitState } from './api-idempotency.ts';

export const MAIL_API_TOKEN_ENV = 'STUDIO_MAIL_API_TOKEN';
export type MailApiAuth = 'ok' | 'missing' | 'invalid' | 'not_configured';

/** Scopes an owner can grant to a mail API token on the shared API token table. */
export const MAIL_API_SCOPES = {
  'mail:read': {
    label: 'Read the mail queue',
    detail: 'List approved outbox rows, delivery status and retry state.'
  },
  'mail:retry': {
    label: 'Retry approved email',
    detail: 'Queue another send attempt for one approved outbox row.'
  }
} as const;
export type MailApiScope = keyof typeof MAIL_API_SCOPES;
export const MAIL_API_SCOPE_NAMES = Object.keys(MAIL_API_SCOPES) as MailApiScope[];
export const isMailApiScope = (value: string): value is MailApiScope => Object.hasOwn(MAIL_API_SCOPES, value);

export const MAIL_API_TOKEN_RATE_LIMIT = 120;
export const MAIL_API_IP_RATE_LIMIT = 30;

export interface MailApiDb {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export function mailApiBearer(request: Request): string | null {
  const header = (request.headers.get('authorization') ?? '').trim();
  const match = /^Bearer[ \t]+(.+)$/i.exec(header);
  return match?.[1]?.trim() || null;
}

export function mailApiTokenMatches(given: string, expected: string): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Legacy environment token check, kept for existing integrations. */
export function mailApiAuth(request: Request, token = process.env[MAIL_API_TOKEN_ENV]): MailApiAuth {
  const expected = token?.trim();
  if (!expected) return 'not_configured';
  const given = mailApiBearer(request);
  if (!given) return 'missing';
  return mailApiTokenMatches(given, expected) ? 'ok' : 'invalid';
}

export function mailApiIpBucket(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')?.trim() || 'unknown';
  return `mail-ip:${createHash('sha256').update(forwarded).digest('hex').slice(0, 32)}`;
}

function mailApiTokenBucket(tokenId: string | null, legacyToken: string | null): string {
  if (tokenId) return `mail-token:${tokenId}`;
  return `mail-env:${createHash('sha256').update(legacyToken ?? '').digest('hex').slice(0, 16)}`;
}

function mailApiRoute(request: Request) {
  let route = new URL(request.url).pathname;
  if (!/^\/[A-Za-z0-9/_-]{1,160}$/.test(route)) route = '/api/v1/mail/queue';
  return route;
}

interface ResolvedToken {
  token_id: string;
  token_name: string;
  scopes: string[];
}

interface LimitWindow {
  bucket: string;
  limit: number;
  prefix: 'x-ratelimit' | 'x-ip-ratelimit';
}

export interface MailApiDeps<Db> {
  db: Db;
  /** Optional legacy shared secret. Empty disables the legacy path. */
  envToken?: string | null;
  ipLimit?: number;
  tokenLimit?: number;
  now?: () => number;
}

async function readRateState(db: MailApiDb, bucket: string, limit: number): Promise<RateLimitState | null> {
  try {
    const { data, error } = await db.rpc('studio_api_rate_state', { p_bucket: bucket, p_limit: limit });
    if (error) return null;
    return (data as RateLimitState[] | null)?.[0] ?? null;
  } catch {
    return null;
  }
}

async function recordRequest(
  db: MailApiDb, request: Request, tokenId: string | null, hint: string | null, status: number, bucket: string
) {
  try {
    await db.rpc('studio_api_record_request', {
      p_token: tokenId, p_hint: hint, p_route: mailApiRoute(request),
      p_method: request.method === 'POST' ? 'POST' : 'GET', p_status: status, p_bucket: bucket
    });
  } catch {
    // Activity is best effort. The request result is still returned.
  }
}

function applyWindowHeaders(response: Response, window: LimitWindow, state: RateLimitState | null, now: number) {
  if (!state) return;
  const headers = rateLimitHeaders(window.limit, state, now);
  for (const [name, value] of Object.entries(headers)) {
    response.headers.set(`${window.prefix}${name.slice('x-ratelimit'.length)}`, value);
  }
  if (response.status === 429 && window.prefix === 'x-ratelimit') {
    response.headers.set('retry-after', headers['x-ratelimit-reset'] ??
      response.headers.get('retry-after') ?? '60');
  }
}

/**
 * BQ-24 / SEC-06: authenticate one mail API request, enforce the address and
 * token rate windows, check the token scope, run the handler and record the
 * outcome. Owner-issued tokens are hashed on the shared API token table; the
 * legacy STUDIO_MAIL_API_TOKEN secret still works with the same limits and is
 * treated as a full mail scope. Every refusal is a neutral JSON error.
 */
export async function handleMailApi<Db>(
  request: Request,
  scope: MailApiScope,
  handler: (context: { db: Db; tokenId: string | null; tokenName: string | null; legacy: boolean }) => Promise<Response>,
  deps: MailApiDeps<Db>
): Promise<Response> {
  const db = deps.db as unknown as MailApiDb;
  const now = deps.now ?? Date.now;
  const ipLimit = deps.ipLimit ?? MAIL_API_IP_RATE_LIMIT;
  const tokenLimit = deps.tokenLimit ?? MAIL_API_TOKEN_RATE_LIMIT;
  const ipWindow: LimitWindow = { bucket: mailApiIpBucket(request), limit: ipLimit, prefix: 'x-ip-ratelimit' };
  const raw = mailApiBearer(request);
  const envToken = (deps.envToken ?? '').trim();
  const legacy = Boolean(envToken && raw && mailApiTokenMatches(raw, envToken));
  const hint = raw && /^studio_[a-f0-9]{8}/.test(raw) ? raw.slice(0, 15) : null;

  const finish = async (response: Response, tokenId: string | null, bucket: string, windows: LimitWindow[]) => {
    await recordRequest(db, request, tokenId, hint, response.status, bucket);
    for (const window of windows) {
      const state = await readRateState(db, window.bucket, window.limit);
      applyWindowHeaders(response, window, state, now());
    }
    return response;
  };

  const ipState = await readRateState(db, ipWindow.bucket, ipWindow.limit);
  if (!ipState) {
    return mailApiError(503, 'database_error', 'The mail API could not check the request.');
  }
  if (!ipState.allowed) {
    const response = mailApiError(429, 'rate_limited', 'Too many requests. Try again later.', { 'retry-after': '60' });
    const label: LimitWindow = { ...ipWindow, prefix: 'x-ratelimit' };
    return finish(response, null, ipWindow.bucket, [label, ipWindow]);
  }
  if (!raw) {
    const response = mailApiError(401, 'missing_token',
      'Send a valid bearer token in the Authorization header.', { 'www-authenticate': 'Bearer' });
    const label: LimitWindow = { ...ipWindow, prefix: 'x-ratelimit' };
    return finish(response, null, ipWindow.bucket, [label]);
  }

  let tokenId: string | null = null;
  let tokenName: string | null = null;
  let tokenScopes: string[] = [];
  let tokenWindow: LimitWindow;
  if (legacy) {
    tokenWindow = { bucket: mailApiTokenBucket(null, envToken), limit: tokenLimit, prefix: 'x-ratelimit' };
  } else {
    let resolved: ResolvedToken | null = null;
    try {
      const { data, error } = await db.rpc('studio_api_token_resolve', { p_token: raw });
      if (error) {
        const response = mailApiError(500, 'database_error', 'The mail API could not check the token.');
        return finish(response, null, ipWindow.bucket, [{ ...ipWindow, prefix: 'x-ratelimit' }]);
      }
      resolved = (data as ResolvedToken[] | null)?.[0] ?? null;
    } catch {
      const response = mailApiError(500, 'database_error', 'The mail API could not check the token.');
      return finish(response, null, ipWindow.bucket, [{ ...ipWindow, prefix: 'x-ratelimit' }]);
    }
    if (!resolved) {
      const response = mailApiError(401, 'invalid_token', 'The token is unknown, revoked or expired.',
        { 'www-authenticate': 'Bearer' });
      return finish(response, null, ipWindow.bucket, [{ ...ipWindow, prefix: 'x-ratelimit' }]);
    }
    tokenId = resolved.token_id;
    tokenName = resolved.token_name;
    tokenScopes = Array.isArray(resolved.scopes) ? resolved.scopes : [];
    tokenWindow = { bucket: mailApiTokenBucket(tokenId, null), limit: tokenLimit, prefix: 'x-ratelimit' };
  }

  const windows: LimitWindow[] = [tokenWindow, ipWindow];
  const tokenState = await readRateState(db, tokenWindow.bucket, tokenWindow.limit);
  if (!tokenState) {
    const response = mailApiError(503, 'database_error', 'The mail API could not check the rate limit.');
    return finish(response, tokenId, tokenWindow.bucket, [tokenWindow, ipWindow]);
  }
  if (!tokenState.allowed) {
    const response = mailApiError(429, 'rate_limited', 'Too many requests for this token. Try again later.', { 'retry-after': '60' });
    return finish(response, tokenId, tokenWindow.bucket, windows);
  }

  if (!legacy && !tokenScopes.includes(scope)) {
    const response = mailApiError(403, 'insufficient_scope', `This token needs the ${scope} scope.`,
      { 'x-studio-required-scope': scope });
    return finish(response, tokenId, tokenWindow.bucket, windows);
  }

  let response: Response;
  try {
    response = await handler({ db: deps.db, tokenId, tokenName, legacy });
  } catch {
    response = mailApiError(500, 'server_error', 'The mail request could not be processed.');
  }
  return finish(response, tokenId, tokenWindow.bucket, windows);
}

export const QUEUE_STATUSES = ['queued', 'sending', 'sent', 'attention'] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

export function parseQueueQuery(url: URL): { status?: QueueStatus; limit: number } | { error: string } {
  const status = url.searchParams.get('status');
  if (status && !QUEUE_STATUSES.includes(status as QueueStatus)) {
    return { error: `The status filter must be one of ${QUEUE_STATUSES.join(', ')}.` };
  }
  const parsedStatus = status ? (status as QueueStatus) : undefined;
  const raw = url.searchParams.get('limit');
  if (raw === null || raw === '') return { status: parsedStatus, limit: 50 };
  const limit = /^\d{1,3}$/.test(raw) ? Number(raw) : 0;
  if (limit < 1 || limit > 100) return { error: 'The limit must be a whole number from 1 to 100.' };
  return { status: parsedStatus, limit };
}

export function parseIdempotencyKey(value: string | null): { key?: string } | { error: string } {
  if (value === null || value === '') return {};
  if (!/^[\x21-\x7e]{8,200}$/.test(value)) {
    return { error: 'The Idempotency-Key header must be 8 to 200 printable characters with no spaces.' };
  }
  return { key: value };
}

export interface QueueRow {
  id: string;
  recipient: string;
  subject: string;
  status: string;
  attempts: number;
  failure_reason: string | null;
  provider_id: string | null;
  approved_at: string;
  claimed_at: string | null;
  sent_at: string | null;
  task_id: string | null;
  question_id: string | null;
  followup_id: string | null;
  quote_document_id: string | null;
  delivery_status: string | null;
  delivery_event_at: string | null;
}

export function mailApiRow(row: QueueRow) {
  return {
    id: row.id,
    recipient: row.recipient,
    subject: row.subject,
    status: row.status,
    attempts: row.attempts,
    failure_reason: row.failure_reason,
    provider_id: row.provider_id,
    approved_at: row.approved_at,
    claimed_at: row.claimed_at,
    sent_at: row.sent_at,
    task_id: row.task_id,
    question_id: row.question_id,
    followup_id: row.followup_id,
    quote_document_id: row.quote_document_id,
    delivery_status: row.delivery_status,
    delivery_event_at: row.delivery_event_at
  };
}

export function retryRefusal(status: string) {
  switch (status) {
    case 'sent':
      return { status: 409, code: 'already_sent', message: 'This email is already sent. No second copy was sent.' };
    case 'sending':
      return { status: 409, code: 'in_flight', message: 'This email is being sent now. No second copy was sent.' };
    case 'queued':
      return {
        status: 409, code: 'not_ready',
        message: 'This email is still queued for its first attempt. Try again if it needs attention.'
      };
    default:
      return {
        status: 409, code: 'owner_unavailable',
        message: 'The approving owner is disabled or missing. An owner must restore access before this email can be retried.'
      };
  }
}

export function mailApiError(status: number, code: string, message: string, headers: Record<string, string> = {}) {
  return Response.json({ error: { code, message } }, {
    status, headers: { 'cache-control': 'no-store', ...headers }
  });
}
