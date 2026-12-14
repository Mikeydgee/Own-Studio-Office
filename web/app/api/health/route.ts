import { workerConfigured } from '../../../lib/config';
import { fileBucket } from '../../../lib/intake-files';
import { systemClient } from '../../../lib/supabase';
import { workerState, type WorkerRun } from '../../../lib/worker-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 10;

export async function GET() {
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

  // The chat and its private bucket are part of the owner's daily path. Check
  // that the table answers and that the bucket can be read.
  let chat = false;
  let files = false;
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

  const ok = worker && chat && files;
  return Response.json({ ok, worker, chat, files },
    { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
