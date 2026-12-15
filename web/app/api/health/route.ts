import { timingSafeEqual } from 'node:crypto';
import { workerConfigured } from '../../../lib/config';
import { healthBody } from '../../../lib/health-view';
import { fileBucket } from '../../../lib/intake-files';
import { systemClient } from '../../../lib/supabase';
import { workerState, type WorkerRun } from '../../../lib/worker-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 10;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function GET(request: Request) {
  const detail = authorized(request);
  let worker = false;
  try {
    if (workerConfigured()) {
      const db = systemClient();
      const runs = () => db.from('studio_runs').select('started_at,status,last_error')
        .order('started_at', { ascending: false }).order('id', { ascending: false });
      const [latest, completed] = await Promise.all([
        runs().limit(1).maybeSingle<WorkerRun>(),
        runs().neq('status', 'running').limit(1).maybeSingle<WorkerRun>()
      ]);
      worker = !latest.error && !completed.error && workerState(latest.data, completed.data) === 'healthy';
    }
  } catch {
    // A missing worker setting is reported as an unhealthy worker.
  }

  let chat = false;
  let files = false;
  if (detail || !workerConfigured()) {
    try {
      const db = systemClient();
      const [messages, bucket] = await Promise.all([
        db.from('studio_chat_messages').select('id', { count: 'exact', head: true }).limit(1),
        db.storage.getBucket(fileBucket)
      ]);
      chat = !messages.error;
      files = !bucket.error && Boolean(bucket.data);
    } catch {
      // This endpoint exposes availability only.
    }
  }

  const ok = detail ? worker && chat && files : worker;
  return Response.json(healthBody(ok, { worker, chat, files }, detail),
    { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
