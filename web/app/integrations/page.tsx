import { Integrations } from './view';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { syncPage } from '../../lib/rollout/f04-sync';
import { workerState, type WorkerRun } from '../../lib/worker-health';
import { Shell } from '../shell';
import { TaskHistory, type StudioEvent } from '../task-history';
import { inboundConfigured, monthlyTokenCap, outboundConfigured, outboundProblem } from '../../lib/config';
import { mailboxConfigFromEnv } from '../../lib/mailboxes';
import { mailDeliveryLabel, type RetryableMail } from '../../lib/mail-retry';
import { clearMailSuppression } from '../mail-actions';
import { ownerPushConfigured } from '../../lib/owner-push';
import { PushSettings } from './push-settings';
import { SlackSettings, type SlackChannelRow } from './slack-settings';
import { WebhookSettings } from './webhook-settings';
import { ApiTokenSettings } from './api-token-settings';
import { MailApiSettings } from './mail-api-settings';
import { MailboxSettings } from './mailbox-settings';
import { readSettingsStatus } from '../../lib/vercel-integration-settings';
import { ConfirmSubmit } from '../confirm-submit';
import type { WebhookAttemptRow, WebhookDeliveryRow, WebhookEndpointRow } from '../../lib/webhook-events';
import type { ApiActivityRow, ApiTokenRow } from '../../lib/api-tokens';
import type { InboundEventRow } from '../../lib/inbound-events';

export const dynamic = 'force-dynamic';

async function replaySync(form: FormData) {
  'use server';
  const member = await requireMember();
  if (!member.owner) redirect('/integrations?sync=denied');
  const actor = { uid: member.uid, role: 'owner' as const, owner: true, enabled: true, aal: member.aal ?? null };
  if (!featureVisible('F04', actor)) redirect('/integrations?sync=off');
  const source = String(form.get('source') ?? '').trim().slice(0, 80);
  if (!['enquiries', 'reminders', 'projects'].includes(source)) redirect('/integrations?sync=invalid');
  const { db } = member;
  const { data: prevRow } = await db.from('studio_sync_checkpoint').select('*').eq('source', source).maybeSingle();
  const previous = prevRow ? {
    source: prevRow.source, cursor: prevRow.cursor, scanEpoch: prevRow.scan_epoch, highWater: prevRow.high_water,
    lastAttemptAt: prevRow.last_attempt_at, lastSuccessAt: prevRow.last_success_at, lastErrorCode: prevRow.last_error_code,
    pagesProcessed: prevRow.pages_processed, revision: prevRow.revision,
    completeness: (prevRow.completeness as 'complete' | 'partial' | 'unknown') ?? 'unknown'
  } : null;
  let rows: Array<{ id: string; updatedAt?: string | null }> = [];
  if (source === 'enquiries') {
    const { data } = await db.from('studio_enquiry_feed').select('id,received_at,recorded_at').order('id', { ascending: true }).limit(100);
    rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.recorded_at ? String(row.recorded_at) : row.received_at ? String(row.received_at) : null }));
  } else if (source === 'projects') {
    const { data } = await db.from('studio_projects').select('id,updated_at').order('id', { ascending: true }).limit(100);
    rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null }));
  } else {
    const { data } = await db.from('studio_followups').select('id,updated_at').order('id', { ascending: true }).limit(100);
    rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null }));
  }
  const result = syncPage(source, prevRow?.cursor ?? null, prevRow?.scan_epoch ?? new Date().toISOString(), {
    rows, previous, now: new Date().toISOString()
  });
  const cp = result.checkpoint;
  const { error } = await db.from('studio_sync_checkpoint').upsert({
    source, cursor: cp.cursor, scan_epoch: cp.scanEpoch, high_water: cp.highWater,
    last_attempt_at: cp.lastAttemptAt, last_success_at: cp.lastSuccessAt, last_error_code: cp.lastErrorCode,
    pages_processed: cp.pagesProcessed, completeness: cp.completeness, revision: cp.revision,
    updated_at: new Date().toISOString()
  }, { onConflict: 'source' });
  revalidatePath('/integrations');
  redirect(`/integrations?sync=${error || !result.ok ? 'failed' : 'replayed'}#sync-health`);
}

export default async function IntegrationPage({ searchParams }: { searchParams: Promise<{ supabase?: string; resend?: string; calendar?: string; mail?: string; mailbox?: string; sync?: string; slack?: string }> }) {
  const member = await requireMember();
  const { db, owner, uid, email, aal } = member;
  if (!owner) redirect('/?notice=denied');
  const actor = { uid, role: 'owner' as const, owner: true, enabled: true, aal: aal ?? null };
  const f04 = featureVisible('F04', actor);
  const { supabase, resend, calendar, mail, mailbox: mailboxNotice, sync: syncNotice, slack: slackNotice } = await searchParams;
  const mailboxes = mailboxConfigFromEnv();
  const runs = () => db.from('studio_runs').select('started_at,status,last_error')
    .order('started_at', { ascending: false }).order('id', { ascending: false });
  // PERF-05: every independent read shares one wave. None waits for another.
  const [latest, completed, failure, sent, events, usage, settings, retryable, webhookEndpoints, webhookAttempts, webhookDeliveries, apiTokens, apiActivity, inboundEvents, idempotencyReady, reconcileReady, syncCheckpoints, reminderCycles, recent, suppressions, slackChannels] = await Promise.all([
    runs().limit(1).maybeSingle<WorkerRun>(),
    runs().neq('status', 'running').limit(1).maybeSingle<WorkerRun>(),
    runs().eq('status', 'failed').limit(1).maybeSingle<WorkerRun>(),
    db.rpc('studio_client_mail_today'),
    db.from('studio_events').select('id,task_id,actor,action,at,detail').order('at', { ascending: false }).limit(20),
    db.rpc('studio_monthly_usage').maybeSingle<{ input_tokens: number; output_tokens: number; reserved_tokens: number }>(),
    readSettingsStatus(),
    db.rpc('studio_retryable_mail'),
    db.rpc('studio_webhook_endpoint_list'),
    db.rpc('studio_webhook_attempt_list', { p_endpoint: null, p_limit: 20 }),
    db.rpc('studio_webhook_delivery_list', { p_endpoint: null, p_limit: 50 }),
    db.rpc('studio_api_token_list'),
    db.rpc('studio_api_activity_list', { p_limit: 20 }),
    db.rpc('studio_inbound_event_list', { p_limit: 20 }),
    db.rpc('studio_api_idempotency_available'),
    db.rpc('studio_api_reconcile_available'),
    db.from('studio_sync_checkpoint').select('*').order('updated_at', { ascending: false }).limit(20),
    db.from('studio_reminder_cycle').select('state').limit(500),
    db.from('studio_outbox')
      .select('id,recipient,subject,status,delivery_status,delivery_event_at,failure_reason,sent_at,approved_at')
      .order('approved_at', { ascending: false }).limit(6),
    db.from('studio_email_suppressions')
      .select('address,reason,detail,updated_at')
      .order('updated_at', { ascending: false }).limit(20),
    db.from('studio_channels').select('id,slug,name,kind,owner_only,slack_channel_id').order('position')
  ]);
  const unavailable = Boolean(latest.error || completed.error || failure.error || sent.error);
  const deliveryStamp = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
  });
  const syncRows = (syncCheckpoints.data ?? []) as Record<string, unknown>[];
  const cycleRows = (reminderCycles.data ?? []) as Array<{ state: string }>;
  const openCycles = cycleRows.filter((row) => row.state === 'open').length;
  const suppressedCycles = cycleRows.filter((row) => row.state === 'suppressed').length;
  const syncNotices: Record<string, string> = {
    replayed: 'Replay page processed. The checkpoint now shows the new cursor and completeness.',
    failed: 'The replay could not be saved. The previous cursor was kept.',
    off: 'F04 synchronisation is not enabled for this session.',
    denied: 'Only the studio owner can request a replay.',
    invalid: 'Choose a valid source to replay.'
  };
  return <Shell active="integrations" owner><p className="project-buttons access-review-link"><a className="button secondary" href="/integrations/access">Access review</a></p>
  <section className="panel integration" id="sync-health" aria-labelledby="sync-health-title">
    <div className="panel-heading"><div><p className="eyebrow">F04 · Reliable synchronisation</p><h2 id="sync-health-title">Sync health and replay</h2></div></div>
    {syncNotice && syncNotices[syncNotice] && <p className="notice" role={syncNotice === 'replayed' ? 'status' : 'alert'}>{syncNotices[syncNotice]}</p>}
    {!f04 ? <p className="muted">F04 synchronisation is not enabled for this session.</p> : <>
      <p className="muted">Each source keeps a keyset cursor and scan epoch. A failed page leaves the previous cursor unchanged and marks completeness partial. Reminder cycles are deduplicated by source, reason and evidence version.</p>
      {syncRows.length > 0 ? <ul className="quote-document-list">{syncRows.map((row) => <li key={String(row.source)}>
        <div><strong>{String(row.source)}</strong>
          <small>Completeness: {String(row.completeness)} · pages {String(row.pages_processed ?? 0)} · cursor {String(row.cursor ?? 'start')}</small>
          <small className="muted">Last success {row.last_success_at ? new Date(String(row.last_success_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' }) : 'never'}{row.last_error_code ? ` · error ${String(row.last_error_code)}` : ''}</small></div>
        <span className="status" data-status={row.completeness === 'complete' ? 'done' : row.completeness === 'partial' ? 'attention' : 'failed'}>{String(row.completeness)}</span>
      </li>)}</ul> : <p className="muted">No sync checkpoints recorded yet. The 12-minute worker and nightly sweep write them here.</p>}
      <p className="muted">Reminder cycles: {openCycles} open · {suppressedCycles} suppressed · {cycleRows.length} recorded.</p>
      <form action={replaySync} className="stack">
        <label>Replay source<select name="source" defaultValue="enquiries"><option value="enquiries">Enquiries</option><option value="reminders">Reminders</option><option value="projects">Projects</option></select></label>
        <button className="button secondary">Replay one bounded page</button>
      </form>
    </>}
  </section>
  <MailboxSettings mailboxes={mailboxes} settings={settings} notice={mailboxNotice}
    sendingReady={outboundConfigured()} webhookReady={inboundConfigured()} deskUrl={process.env.STUDIO_DESK_URL} />
  <Integrations settings={settings} supabaseNotice={supabase} resendNotice={resend} calendarNotice={calendar} ownerUid={uid} ownerEmail={email}
    outboundIssue={outboundProblem() ?? undefined} retryable={(retryable?.data ?? []) as RetryableMail[]} mailNotice={mail} health={{
    state: unavailable ? 'unavailable' : workerState(latest.data, completed.data),
    lastAt: latest.data?.started_at,
    lastErrors: failure.data?.last_error ?? [],
    sentToday: sent.error || typeof sent.data !== 'number' ? undefined : sent.data
  }} />
  <SlackSettings settings={settings} channels={(slackChannels.data ?? []) as SlackChannelRow[]}
    unavailable={Boolean(slackChannels.error)} notice={slackNotice} deskUrl={process.env.STUDIO_DESK_URL} />
  <WebhookSettings endpoints={(webhookEndpoints.data ?? []) as WebhookEndpointRow[]}
    attempts={(webhookAttempts.data ?? []) as WebhookAttemptRow[]}
    deliveries={(webhookDeliveries.data ?? []) as WebhookDeliveryRow[]}
    unavailable={Boolean(webhookEndpoints.error || webhookAttempts.error || webhookDeliveries.error)}
    baseUrlConfigured={Boolean(process.env.STUDIO_DESK_URL)} />
  <ApiTokenSettings tokens={(apiTokens.data ?? []) as ApiTokenRow[]}
    activity={(apiActivity.data ?? []) as ApiActivityRow[]}
    events={(inboundEvents.data ?? []) as InboundEventRow[]}
    unavailable={Boolean(apiTokens.error || apiActivity.error || inboundEvents.error || idempotencyReady.error || reconcileReady.error)}
    apiBaseUrl={process.env.STUDIO_DESK_URL?.replace(/\/+$/, '') || null} />
  <MailApiSettings tokens={(apiTokens.data ?? []) as ApiTokenRow[]}
    activity={(apiActivity.data ?? []) as ApiActivityRow[]}
    unavailable={Boolean(apiTokens.error || apiActivity.error)} />
  <section className="panel integration"><h2>Recent email delivery</h2>
    <p>Resend reports later delivery events against each sent queue row. A bounce or complaint also suppresses the address.</p>
    {recent.error ? <p role="alert">Delivery events are unavailable. Apply the mail delivery migration.</p>
      : (recent.data ?? []).length ? <ul className="quote-document-list">
        {(recent.data as { id: string; recipient: string; subject: string; status: string; delivery_status: string | null; delivery_event_at: string | null; failure_reason: string | null }[]).map((row) => <li key={row.id}>
          <div><strong>{row.recipient}</strong><small>{row.subject}</small>
            {row.failure_reason && <small className="muted">{row.failure_reason}</small>}
            {row.delivery_event_at && <small className="muted">{deliveryStamp.format(new Date(row.delivery_event_at))}</small>}</div>
          <span className="status" data-status={row.delivery_status === 'delivered' ? 'done'
            : row.delivery_status === 'bounced' || row.delivery_status === 'complained' || row.status === 'attention' ? 'failed'
              : row.delivery_status === 'delayed' ? 'attention' : 'queued'}>
            {row.delivery_status ? mailDeliveryLabel(row.delivery_status) : row.status === 'sent' ? 'Accepted'
              : row.status === 'attention' ? 'Needs attention' : row.status}
          </span>
        </li>)}</ul> : <p className="muted">No emails have been queued yet.</p>}
  </section>
  <section className="panel integration"><h2>Suppressed addresses</h2>
    <p>These addresses are held before the next provider request after a bounce or spam complaint. Remove an entry only after the address is fixed.</p>
    {suppressions.error ? <p role="alert">The suppression list is unavailable. Apply the mail delivery migration.</p>
      : (suppressions.data ?? []).length ? <ul className="quote-document-list">
        {(suppressions.data as { address: string; reason: string; detail: string | null; updated_at: string }[]).map((row) => <li key={row.address}>
          <div><strong>{row.address}</strong>
            <small>{row.reason === 'complained' ? 'Spam complaint' : 'Bounced'}{row.detail ? ` · ${row.detail}` : ''}</small>
            <small className="muted">{deliveryStamp.format(new Date(row.updated_at))}</small></div>
          <form action={clearMailSuppression}>
            <ConfirmSubmit label="Remove" fields={{ address: row.address }}
              question={`Remove ${row.address} from the suppression list?`}
              confirmLabel="Yes, remove" keepLabel="Keep"
              groupLabel={`Remove ${row.address} from the suppression list`} />
          </form>
        </li>)}</ul> : <p className="muted">No address is suppressed.</p>}
  </section>
  <section className="panel integration"><h2>Model usage this month</h2>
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
