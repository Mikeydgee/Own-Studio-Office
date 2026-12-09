import { cronRejection } from '../../../lib/cron-access';
import { sendOwnerNudge } from '../../../lib/owner-notifications';
import { runTask, sendApprovedMail } from '../../../lib/worker';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

async function drain(work: () => Promise<boolean>) {
  let completed = 0;
  while (completed < 3 && await work()) completed += 1;
  return completed;
}

export async function GET(request: Request) {
  const rejection = cronRejection(request);
  if (rejection) return rejection;
  const [reviews, mail, notices] = await Promise.allSettled([drain(runTask), drain(sendApprovedMail), drain(sendOwnerNudge)]);
  if (reviews.status === 'rejected' || mail.status === 'rejected' || notices.status === 'rejected') {
    console.error('Studio Desk scheduled processing failed');
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ reviews: reviews.value, sent: mail.value, notified: notices.value });
}
