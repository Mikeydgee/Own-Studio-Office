import { timingSafeEqual } from 'node:crypto';

export const MAIL_API_TOKEN_ENV = 'STUDIO_MAIL_API_TOKEN';
export type MailApiAuth = 'ok' | 'missing' | 'invalid' | 'not_configured';

export function mailApiAuth(request: Request, token = process.env.STUDIO_MAIL_API_TOKEN): MailApiAuth {
  const expected = token?.trim();
  if (!expected) return 'not_configured';
  const header = (request.headers.get('authorization') ?? '').trim();
  const match = /^Bearer[ \t]+(.+)$/i.exec(header);
  if (!match) return 'missing';
  const given = Buffer.from(match[1].trim(), 'utf8');
  const secret = Buffer.from(expected, 'utf8');
  return given.length === secret.length && timingSafeEqual(given, secret) ? 'ok' : 'invalid';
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
