import { mailApiError, mailApiRow, parseQueueQuery, type QueueRow } from '../../../../../lib/mail-api';
import { withMailApi } from '../../../../../lib/mail-api-route';

export const dynamic = 'force-dynamic';

const FIELDS = 'id,recipient,subject,status,attempts,failure_reason,provider_id,approved_at,claimed_at,sent_at,task_id,question_id,followup_id,quote_document_id,delivery_status,delivery_event_at';

export async function GET(request: Request) {
  return withMailApi(request, 'mail:read', async ({ db }) => {
    const query = parseQueueQuery(new URL(request.url));
    if ('error' in query) return mailApiError(400, 'invalid_query', query.error);

    let list = db.from('studio_outbox').select(FIELDS).order('approved_at', { ascending: false }).limit(query.limit);
    if (query.status) list = list.eq('status', query.status);
    const { data, error } = await list;
    if (error) return mailApiError(500, 'database_error', 'The queue could not be read. Try again.');

    const rows = (data ?? []) as QueueRow[];
    return Response.json({ data: rows.map(mailApiRow), count: rows.length }, {
      headers: { 'cache-control': 'no-store' }
    });
  });
}
