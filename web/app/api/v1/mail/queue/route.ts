import { mailApiAuth, mailApiError, mailApiRow, parseQueueQuery, type QueueRow } from '../../../../../lib/mail-api';
import { workerConfigured } from '../../../../../lib/config';
import { systemClient } from '../../../../../lib/supabase';

export const dynamic = 'force-dynamic';

const FIELDS = 'id,recipient,subject,status,attempts,failure_reason,provider_id,approved_at,claimed_at,sent_at,task_id,question_id,followup_id,quote_document_id,delivery_status,delivery_event_at';

export async function GET(request: Request) {
  const auth = mailApiAuth(request);
  if (auth === 'not_configured') {
    return mailApiError(503, 'api_not_configured', 'The mail API token is not set on the server.');
  }
  if (auth !== 'ok') {
    return mailApiError(401, auth === 'missing' ? 'missing_token' : 'invalid_token',
      'Send a valid bearer token in the Authorization header.', { 'www-authenticate': 'Bearer' });
  }
  if (!workerConfigured()) {
    return mailApiError(503, 'database_not_configured', 'The database server key is not set on the server.');
  }

  const query = parseQueueQuery(new URL(request.url));
  if ('error' in query) return mailApiError(400, 'invalid_query', query.error);

  const db = systemClient();
  let list = db.from('studio_outbox').select(FIELDS).order('approved_at', { ascending: false }).limit(query.limit);
  if (query.status) list = list.eq('status', query.status);
  const { data, error } = await list;
  if (error) return mailApiError(500, 'database_error', 'The queue could not be read. Try again.');

  const rows = (data ?? []) as QueueRow[];
  return Response.json({ data: rows.map(mailApiRow), count: rows.length }, {
    headers: { 'cache-control': 'no-store' }
  });
}
