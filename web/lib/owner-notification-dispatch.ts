import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerNoticePayload } from './owner-notifications.ts';

export type OwnerNoticeKind = 'site_preview' | 'daily_summary';

interface OwnerNoticeClaim {
  id: string;
  claim_token: string;
  kind: string;
  payload: OwnerNoticePayload;
  event_key?: string | null;
}

export async function claimOwnerNotification(db: Pick<SupabaseClient, 'rpc'>, destination: string, onlyKind?: OwnerNoticeKind) {
  const { data, error } = await db.rpc('studio_claim_notification', {
    destination, ...(onlyKind ? { only_kind: onlyKind } : {})
  });
  if (error) throw new Error('Owner notification claim failed');
  const notice = data?.[0] as OwnerNoticeClaim | undefined;
  if (!notice) return null;
  if (typeof notice.id !== 'string' || !notice.id || typeof notice.claim_token !== 'string' || !notice.claim_token
    || typeof notice.kind !== 'string' || (onlyKind !== undefined && notice.kind !== onlyKind)) {
    throw new Error('Owner notification returned an invalid claim');
  }
  return notice;
}

export async function recordOwnerNotification(
  db: Pick<SupabaseClient, 'from'>,
  claim: Pick<OwnerNoticeClaim, 'id' | 'claim_token'>,
  accepted: boolean,
  now = new Date()
) {
  const { data, error } = await db.from('studio_notifications').update({
    status: accepted ? 'sent' : 'expired', claim_token: null,
    ...(accepted ? { sent_at: now.toISOString() } : {})
  }).eq('id', claim.id).eq('claim_token', claim.claim_token).eq('status', 'sending')
    .select('id').maybeSingle();
  if (error || data?.id !== claim.id) throw new Error('Owner notification result could not be saved');
}

/** A successful response can only report this kind's accepted and recorded email. */
export async function runOwnerDigest(
  now: { date: string; hour: number },
  channels: { email: boolean; push: boolean },
  dependencies: { queue: (date: string) => Promise<boolean>; send: (kind: 'daily_summary') => Promise<boolean> }
) {
  if (now.hour !== 8 || (!channels.email && !channels.push)) return { status: 200, body: { queued: false } };
  let queued: boolean;
  try {
    queued = await dependencies.queue(now.date);
  } catch {
    return { status: 503, body: { ok: false, queued: null, sent: false } };
  }
  if (!channels.email) return { status: 200, body: { queued, sent: false } };
  try {
    const sent = await dependencies.send('daily_summary');
    return { status: 200, body: { queued, sent } };
  } catch {
    // Accepted without a saved acknowledgement, transport failure, and claim
    // failure are not equivalent to an empty queue or confirmed non-delivery.
    return { status: 503, body: { ok: false, queued, sent: null } };
  }
}
