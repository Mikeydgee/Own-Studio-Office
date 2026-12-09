import { cronRejection } from '../../../lib/cron-access';
import { ownerNotificationConfigured, sendOwnerNudge } from '../../../lib/owner-notifications';
import { ownerPushConfigured } from '../../../lib/owner-push';
import { londonTime } from '../../../lib/studio-time';
import { systemClient } from '../../../lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(request: Request) {
  const rejection = cronRejection(request);
  if (rejection) return rejection;
  const now = londonTime();
  if ((!ownerNotificationConfigured() && !ownerPushConfigured()) || now.hour !== 8) return Response.json({ queued: false });

  const { data, error } = await systemClient().rpc('studio_queue_owner_digest', { digest_day: now.date });
  if (error) return Response.json({ ok: false }, { status: 503 });
  const sent = await sendOwnerNudge().catch(() => false);
  return Response.json({ queued: data === true, sent });
}
