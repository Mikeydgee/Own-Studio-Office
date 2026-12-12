import { sendApprovedMail, type ClaimedMail } from '../../../../../../../lib/approved-mail';
import { outboundProblem } from '../../../../../../../lib/config';
import {
  mailApiAuth, mailApiError, mailApiRow, parseIdempotencyKey, retryRefusal, type QueueRow
} from '../../../../../../../lib/mail-api';
import { systemClient } from '../../../../../../../lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = 'id,recipient,subject,status,attempts,failure_reason,provider_id,approved_at,claimed_at,sent_at,task_id,question_id,followup_id,quote_document_id,delivery_status,delivery_event_at';
const NO_STORE = { 'cache-control': 'no-store' };

interface Attempt {
  attempt_id: string;
  attempt_mail: string;
  attempt_state: string;
  attempt_status: number | null;
  attempt_body: Record<string, unknown> | null;
  attempt_created: boolean;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = mailApiAuth(request);
  if (auth === 'not_configured') {
    return mailApiError(503, 'api_not_configured', 'The mail API token is not set on the server.');
  }
  if (auth !== 'ok') {
    return mailApiError(401, auth === 'missing' ? 'missing_token' : 'invalid_token',
      'Send a valid bearer token in the Authorization header.', { 'www-authenticate': 'Bearer' });
  }

  const { id } = await params;
  if (!UUID.test(id)) return mailApiError(422, 'invalid_id', 'The queue id must be a UUID.');

  const key = parseIdempotencyKey(request.headers.get('idempotency-key'));
  if ('error' in key) return mailApiError(422, 'invalid_idempotency_key', key.error);

  const problem = outboundProblem();
  if (problem) return mailApiError(503, 'send_not_configured', problem);

  const db = systemClient();
  let attempt: Attempt | null = null;
  if (key.key) {
    const { data, error } = await db.rpc('studio_api_begin_retry', { mail: id, idem: key.key });
    if (error) return mailApiError(500, 'database_error', 'The retry could not be claimed. Try again.');
    attempt = (data?.[0] ?? null) as Attempt | null;
    if (!attempt?.attempt_id) return mailApiError(500, 'database_error', 'The retry could not be claimed. Try again.');
    if (!attempt.attempt_created) {
      if (attempt.attempt_mail !== id) {
        return mailApiError(409, 'idempotency_conflict', 'This idempotency key is already used for a different email.');
      }
      if (attempt.attempt_state === 'completed') {
        return Response.json({ ...(attempt.attempt_body ?? {}), replayed: true }, {
          status: attempt.attempt_status ?? 200, headers: NO_STORE
        });
      }
      return mailApiError(409, 'idempotency_in_progress',
        'A retry with this idempotency key is already in progress. Wait for it to finish.');
    }
  }

  async function finish(status: number, body: Record<string, unknown>) {
    if (!attempt) return;
    try {
      await db.rpc('studio_api_finish_retry', { attempt: attempt.attempt_id, result_status: status, payload: body });
    } catch {
      // The mail row still holds the real outcome. A later replay can use it.
    }
  }

  const { data, error } = await db.rpc('studio_api_claim_mail', { mail: id });
  if (error) {
    const body = { error: { code: 'database_error', message: 'The retry could not be claimed. Try again.' } };
    await finish(500, body);
    return Response.json(body, { status: 500, headers: NO_STORE });
  }

  const claimed = data?.[0] as ClaimedMail | undefined;
  if (!claimed) {
    const { data: row } = await db.from('studio_outbox').select('id,status,provider_id').eq('id', id).maybeSingle();
    const verdict = row ? retryRefusal(row.status) : {
      status: 404, code: 'not_found', message: 'No queue row has that id.'
    };
    const body = { error: { code: verdict.code, message: verdict.message } };
    await finish(verdict.status, body);
    return Response.json(body, { status: verdict.status, headers: NO_STORE });
  }

  let sent = false;
  try {
    sent = await sendApprovedMail({ mail: claimed });
  } catch {
    sent = false;
  }

  const { data: row } = await db.from('studio_outbox').select(FIELDS).eq('id', id).maybeSingle();
  if (!row) {
    const body = { error: { code: 'queue_lost', message: 'The queue row disappeared before its result could be read.' } };
    await finish(500, body);
    return Response.json(body, { status: 500, headers: NO_STORE });
  }

  if (sent || row.status === 'sent') {
    const body = { data: mailApiRow(row as QueueRow) };
    await finish(200, body);
    return Response.json(body, { headers: NO_STORE });
  }

  if (row.status === 'attention' && row.failure_reason) {
    const owner = row.failure_reason.startsWith('The approving owner');
    const body = owner
      ? { error: { code: 'owner_unavailable', message: row.failure_reason } }
      : { error: { code: 'provider_refused', message: row.failure_reason } };
    await finish(owner ? 409 : 502, body);
    return Response.json(body, { status: owner ? 409 : 502, headers: NO_STORE });
  }

  const body = {
    error: {
      code: 'send_unconfirmed',
      message: 'The provider did not confirm the send. The email stays in the queue; check the queue before retrying.'
    }
  };
  await finish(502, body);
  return Response.json(body, { status: 502, headers: NO_STORE });
}
