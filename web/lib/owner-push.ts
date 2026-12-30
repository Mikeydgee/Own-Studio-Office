import 'server-only';
import { sendNotification } from 'web-push';
import { workerConfigured } from './config';
import { noticePath } from './notice-target';
import { ownerNoticeCopy } from './owner-notifications';
import { validPushEndpoint } from './push-endpoint';
import { systemClient } from './supabase';

export function ownerPushConfigured() {
  return workerConfigured() && /^[A-Za-z0-9_-]{87}$/.test(process.env.STUDIO_VAPID_PUBLIC_KEY ?? '') &&
    /^[A-Za-z0-9_-]{43}$/.test(process.env.STUDIO_VAPID_PRIVATE_KEY ?? '') && /^mailto:[^\s@]+@[^\s@]+$/.test(process.env.STUDIO_VAPID_SUBJECT ?? '');
}

export async function sendOwnerPush() {
  if (!ownerPushConfigured()) return false;
  const db = systemClient();
  const { data, error } = await db.rpc('studio_claim_push');
  if (error) throw new Error('Push claim failed');
  const delivery = data?.[0];
  if (!delivery) return false;
  if (!validPushEndpoint(delivery.endpoint)) {
    const { error: invalid } = await db.from('studio_push_deliveries').delete().eq('id', delivery.id).eq('claim_token', delivery.claim_token);
    if (invalid) throw new Error('Invalid push delivery could not be cleared');
    return true;
  }
  const [title, body] = ownerNoticeCopy(delivery.kind, delivery.payload);
  const topic = delivery.notice_id.replaceAll('-', '');
  // Old task and enquiry notices carry their id in the event key, not the payload.
  let eventKey: string | null = null;
  if (['task_review', 'task_failed', 'outcome_failed', 'new_enquiry'].includes(delivery.kind)) {
    const { data: notice } = await db.from('studio_notifications').select('event_key')
      .eq('id', delivery.notice_id).maybeSingle();
    eventKey = typeof notice?.event_key === 'string' ? notice.event_key : null;
  }
  const path = noticePath(delivery.kind, delivery.payload, eventKey);
  try {
    await sendNotification({ endpoint: delivery.endpoint, keys: { p256dh: delivery.p256dh, auth: delivery.auth } },
      JSON.stringify({ title, body, tag: topic, path }), {
        vapidDetails: { subject: process.env.STUDIO_VAPID_SUBJECT!, publicKey: process.env.STUDIO_VAPID_PUBLIC_KEY!, privateKey: process.env.STUDIO_VAPID_PRIVATE_KEY! },
        topic, TTL: 3600, timeout: 8000
      });
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status !== 404 && status !== 410) throw new Error('Owner push delivery failed');
    const { error: removal } = await db.from('studio_push').delete().eq('endpoint', delivery.endpoint).eq('auth', delivery.auth);
    if (removal) throw new Error('Expired push subscription could not be removed');
    return true;
  }
  const { error: finish } = await db.from('studio_push_deliveries').delete().eq('id', delivery.id).eq('claim_token', delivery.claim_token);
  if (finish) throw new Error('Push delivery could not be recorded');
  return true;
}
