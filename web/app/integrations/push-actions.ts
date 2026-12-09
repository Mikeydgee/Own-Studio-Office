'use server';

import { requireMember } from '../../lib/access';
import { ownerPushConfigured } from '../../lib/owner-push';
import { validPushEndpoint } from '../../lib/push-endpoint';

export async function changePushSubscription(action: 'enable' | 'disable', subscription: PushSubscriptionJSON) {
  const { db, owner } = await requireMember();
  if (!owner || !validPushEndpoint(subscription?.endpoint)) return false;
  if (action === 'disable') return !(await db.from('studio_push').delete().eq('endpoint', subscription.endpoint)).error;
  const { p256dh, auth } = subscription.keys ?? {};
  if (action !== 'enable' || !ownerPushConfigured() || !/^[A-Za-z0-9_-]{87}$/.test(p256dh ?? '') ||
      !/^[A-Za-z0-9_-]{22}$/.test(auth ?? '')) return false;
  const { error } = await db.from('studio_push').upsert({ endpoint: subscription.endpoint, p256dh, auth });
  return !error;
}
