import { timingSafeEqual } from 'node:crypto';
import { runTask, sendApprovedMail } from '../../../lib/worker';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

async function drain(work: () => Promise<boolean>) {
  let completed = 0;
  while (completed < 3 && await work()) completed += 1;
  return completed;
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return new Response(null, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response(null, { status: 401 });

  const [reviews, mail] = await Promise.allSettled([drain(runTask), drain(sendApprovedMail)]);
  if (reviews.status === 'rejected' || mail.status === 'rejected') {
    console.error('Studio Desk scheduled processing failed');
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ reviews: reviews.value, sent: mail.value });
}
