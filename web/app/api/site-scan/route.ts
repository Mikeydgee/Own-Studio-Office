import { after } from 'next/server';
import { workerConfigured } from '../../../lib/config';
import { cronRejection } from '../../../lib/cron-access';
import { sendOwnerNudge } from '../../../lib/owner-notifications';
import { refreshSitePreviews } from '../../../lib/site-release';
import { runOwnSiteScan } from '../../../lib/site-scan';

export const dynamic = 'force-dynamic';
export const maxDuration = 40;

export async function GET(request: Request) {
  const rejection = cronRejection(request);
  if (rejection) return rejection;
  if (!workerConfigured()) return new Response(null, { status: 503 });
  const [scan, previews] = await Promise.allSettled([runOwnSiteScan(), refreshSitePreviews()]);
  after(async () => { await sendOwnerNudge('site_preview').catch(() => false); });
  const ok = scan.status === 'fulfilled' && scan.value !== 'scan-unavailable' && previews.status === 'fulfilled';
  return Response.json({ ok }, { status: ok ? 200 : 502 });
}
