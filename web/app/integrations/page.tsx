import { Integrations } from './view';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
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
import { MailboxSettings } from './mailbox-settings';
import { readSettingsStatus } from '../../lib/vercel-integration-settings';
import type { WebhookAttemptRow, WebhookDeliveryRow, WebhookEndpointRow } from '../../lib/webhook-events';
import type { ApiActivityRow, ApiTokenRow } from '../../lib/api-tokens';
import type { InboundEventRow } from '../../lib/inbound-events';

export const dynamic = 'force-dynamic';

export default async function IntegrationPage({ searchParams }: { searchParams: Promise<{ supabase?: string; resend?: string; calendar?: string; mail?: string; mailbox?: string; slack?: string }> }) {
  const { db, owner, uid, email } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { supabase, resend, calendar, mail, mailbox: mailboxNotice, slack: slackNotice } = await searchParams;
  const mailboxes = mailboxConfigFromEnv();
  const runs = () => db.from('studio_runs').select('started_at,status,last_error')
    .order('started_at', { ascending: false }).order('id', { ascending: false });
  const [latest, completed, failure, sent, events, usage, settings, retryable, webhookEndpoints, webhookAttempts, webhookDeliveries, apiTokens, apiActivity, inboundEvents, idempotencyReady, reconcileReady, slackChannels] = await Promise.all([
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
    db.from('studio_channels').select('id,slug,name,kind,owner_only,slack_channel_id').order('position')
  ]);
  const unavailable = Boolean(latest.error || completed.error || failure.error || sent.error);
  const [recent, suppressions] = await Promise.all([
    db.from('studio_outbox')
      .select('id,recipient,subject,status,delivery_status,delivery_event_at,failure_reason,sent_at,approved_at')
      .order('approved_at', { ascending: false }).limit(6),
    db.from('studio_email_suppressions')
      .select('address,reason,detail,updated_at')
      .order('updated_at', { ascending: false }).limit(20)
  ]);
  const deliveryStamp = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
  });
  return <Shell active="integrations" owner><MailboxSettings mailboxes={mailboxes} settings={settings} notice={mailboxNotice}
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
          <form action={clearMailSuppression}><input type="hidden" name="address" value={row.address} />
            <button className="button secondary">Remove</button></form>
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
