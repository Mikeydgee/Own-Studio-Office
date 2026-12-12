import { Integrations } from './view';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { workerState, type WorkerRun } from '../../lib/worker-health';
import { Shell } from '../shell';
import { TaskHistory, type StudioEvent } from '../task-history';
import { monthlyTokenCap, outboundProblem } from '../../lib/config';
import type { RetryableMail } from '../../lib/mail-retry';
import { ownerPushConfigured } from '../../lib/owner-push';
import { PushSettings } from './push-settings';
import { readSettingsStatus } from '../../lib/vercel-integration-settings';

export const dynamic = 'force-dynamic';

export default async function IntegrationPage({ searchParams }: { searchParams: Promise<{ supabase?: string; resend?: string; calendar?: string; mail?: string }> }) {
  const { db, owner, uid, email } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { supabase, resend, calendar, mail } = await searchParams;
  const runs = () => db.from('studio_runs').select('started_at,status,last_error')
    .order('started_at', { ascending: false }).order('id', { ascending: false });
  const [latest, completed, failure, sent, events, usage, settings, retryable] = await Promise.all([
    runs().limit(1).maybeSingle<WorkerRun>(),
    runs().neq('status', 'running').limit(1).maybeSingle<WorkerRun>(),
    runs().eq('status', 'failed').limit(1).maybeSingle<WorkerRun>(),
    db.rpc('studio_client_mail_today'),
    db.from('studio_events').select('id,task_id,actor,action,at,detail').order('at', { ascending: false }).limit(20),
    db.rpc('studio_monthly_usage').maybeSingle<{ input_tokens: number; output_tokens: number; reserved_tokens: number }>(),
    readSettingsStatus(),
    db.rpc('studio_retryable_mail')
  ]);
  const unavailable = Boolean(latest.error || completed.error || failure.error || sent.error);
  return <Shell active="integrations" owner><Integrations settings={settings} supabaseNotice={supabase} resendNotice={resend} calendarNotice={calendar} ownerUid={uid} ownerEmail={email}
    outboundIssue={outboundProblem() ?? undefined} retryable={(retryable?.data ?? []) as RetryableMail[]} mailNotice={mail} health={{
    state: unavailable ? 'unavailable' : workerState(latest.data, completed.data),
    lastAt: latest.data?.started_at,
    lastErrors: failure.data?.last_error ?? [],
    sentToday: sent.error || typeof sent.data !== 'number' ? undefined : sent.data
  }} /><section className="panel integration"><h2>Model usage this month</h2>
    {usage.data ? <dl className="project-facts">
      <div><dt>Input tokens</dt><dd>{usage.data.input_tokens.toLocaleString('en-GB')}</dd></div>
      <div><dt>Output tokens</dt><dd>{usage.data.output_tokens.toLocaleString('en-GB')}</dd></div>
      <div><dt>Unconfirmed tokens reserved</dt><dd>{usage.data.reserved_tokens.toLocaleString('en-GB')}</dd></div>
      <div><dt>Monthly token budget</dt><dd>{monthlyTokenCap().toLocaleString('en-GB')}</dd></div>
    </dl> : <p role="alert">Model usage is unavailable.</p>}
  </section><PushSettings publicKey={ownerPushConfigured() ? process.env.STUDIO_VAPID_PUBLIC_KEY : undefined} />
  <section className="panel integration"><h2>Export records</h2>
    <p className="project-buttons"><a className="text-link" href="/api/export">Full export (JSON)</a>
      <a className="text-link" href="/api/export?format=csv&section=tasks">Tasks (CSV)</a>
      <a className="text-link" href="/api/export?format=csv&section=approvals">Approvals (CSV)</a>
      <a className="text-link" href="/api/export?format=csv&section=history">History (CSV)</a></p>
  </section><section className="panel integration"><h2>Recent task history</h2>
    {events.error ? <p role="alert">History is unavailable.</p> : <TaskHistory events={(events.data ?? []) as StudioEvent[]} viewer={uid} linkTasks />}
  </section></Shell>;
}
