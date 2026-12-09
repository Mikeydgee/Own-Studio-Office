import { workerConfigured } from '../../../lib/config';
import { systemClient } from '../../../lib/supabase';
import { workerState, type WorkerRun } from '../../../lib/worker-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 10;

export async function GET() {
  let ok = false;
  try {
    if (workerConfigured()) {
      const db = systemClient();
      const runs = () => db.from('studio_runs').select('started_at,status,last_error')
        .order('started_at', { ascending: false }).order('id', { ascending: false });
      const [latest, completed] = await Promise.all([
        runs().limit(1).maybeSingle<WorkerRun>(),
        runs().neq('status', 'running').limit(1).maybeSingle<WorkerRun>()
      ]);
      ok = !latest.error && !completed.error && workerState(latest.data, completed.data) === 'healthy';
    }
  } catch {
    // This endpoint exposes availability only.
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
