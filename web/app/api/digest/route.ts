import { cronRejection } from '../../../lib/cron-access';
import { ownerNotificationConfigured, sendOwnerNudge } from '../../../lib/owner-notifications';
import { runOwnerDigest } from '../../../lib/owner-notification-dispatch';
import { ownerPushConfigured } from '../../../lib/owner-push';
import { londonTime } from '../../../lib/studio-time';
import { systemClient } from '../../../lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(request: Request) {
  const rejection = cronRejection(request);
  if (rejection) return rejection;
  const result = await runOwnerDigest(londonTime(), {
    email: ownerNotificationConfigured(), push: ownerPushConfigured()
  }, {
    queue: async (digestDay) => {
      const { data, error } = await systemClient().rpc('studio_queue_owner_digest', { digest_day: digestDay });
      if (error || typeof data !== 'boolean') throw new Error('Owner digest queue could not be verified');
      return data;
    },
    send: sendOwnerNudge
  });
  return Response.json(result.body, { status: result.status });
}
