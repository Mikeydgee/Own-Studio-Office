import type { SupabaseClient } from '@supabase/supabase-js';

export const promisePageSize = 25;
export const followupColumns = 'id,customer_name,customer_email,reason,detail,due_on,status,source,source_id,last_contact_on,snoozed_until,closed_on,message_status,message_sent_at,created_at,updated_at';

export function dueFollowups(db: SupabaseClient, today: string, page: number) {
  const offset = (page - 1) * promisePageSize;
  return db.from('studio_followups').select(followupColumns, { count: 'exact' })
    .eq('status', 'open').lte('due_on', today)
    .order('due_on').order('id').range(offset, offset + promisePageSize - 1);
}

export async function heldClientMail(db: SupabaseClient, now = new Date()) {
  // More than two normal worker cycles without a claim is a delay, not failure.
  const queuedBy = new Date(now.getTime() - 24 * 60_000).toISOString();
  const leaseBy = new Date(now.getTime() - 4 * 60_000).toISOString();
  const { error, count } = await db.from('studio_outbox').select('id', { head: true, count: 'exact' })
    .or(`status.eq.attention,delivery_status.in.(bounced,complained,delayed),and(status.eq.queued,approved_at.lt.${queuedBy}),and(status.eq.sending,or(claimed_at.is.null,claimed_at.lt.${leaseBy}))`);
  return error ? null : count;
}
