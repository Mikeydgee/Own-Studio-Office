import { Integrations } from './view';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { workerState, type WorkerRun } from '../../lib/worker-health';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

export default async function IntegrationPage() {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const runs = () => db.from('studio_runs').select('started_at,status,last_error')
    .order('started_at', { ascending: false }).order('id', { ascending: false });
  const [latest, completed, failure, sent] = await Promise.all([
    runs().limit(1).maybeSingle<WorkerRun>(),
    runs().neq('status', 'running').limit(1).maybeSingle<WorkerRun>(),
    runs().eq('status', 'failed').limit(1).maybeSingle<WorkerRun>(),
    db.rpc('studio_client_mail_today')
  ]);
  const unavailable = Boolean(latest.error || completed.error || failure.error || sent.error);
  return <Shell active="integrations" owner><Integrations health={{
    state: unavailable ? 'unavailable' : workerState(latest.data, completed.data),
    lastAt: latest.data?.started_at,
    lastErrors: failure.data?.last_error ?? [],
    sentToday: sent.error || typeof sent.data !== 'number' ? undefined : sent.data
  }} /></Shell>;
}
