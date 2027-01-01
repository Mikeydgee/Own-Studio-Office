import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { Integrations, IntegrationsOverview, PurposeHeading, SchedulerCard, type Health } from './view';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { syncPage } from '../../lib/rollout/f04-sync';
import { workerState, type WorkerError, type WorkerRun } from '../../lib/worker-health';
import { Shell } from '../shell';
import { TaskHistory, type StudioEvent } from '../task-history';
import { inboundConfigured, linkConfigured, modelConfigured, monthlyTokenCap, outboundConfigured, outboundProblem, studioAuthConfigured, workerConfigured } from '../../lib/config';
import { resolveModelSettings } from '../../lib/ai-providers';
import { googleCalendarConfig } from '../../lib/google-calendar';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { ownerPushConfigured } from '../../lib/owner-push';
import { mailboxConfigFromEnv } from '../../lib/mailboxes';
import { mailDeliveryLabel, type RetryableMail } from '../../lib/mail-retry';
import { PushSettings } from './push-settings';
import { SlackSettings, type SlackChannelRow } from './slack-settings';
import { WebhookSettings } from './webhook-settings';
import { ApiTokenSettings } from './api-token-settings';
import { MailApiSettings } from './mail-api-settings';
import { MailboxSettings } from './mailbox-settings';
import { CalendarConnection } from './calendar-connection';
import { SettingsConnection } from './settings-fields';
import { SuppressionList, type SuppressionRow } from './suppression-list';
import { readSettingsStatus } from '../../lib/vercel-integration-settings';
import type { WebhookAttemptRow, WebhookDeliveryRow, WebhookEndpointRow } from '../../lib/webhook-events';
import type { ApiActivityRow, ApiTokenRow } from '../../lib/api-tokens';
import type { InboundEventRow } from '../../lib/inbound-events';
import { buildIntegrationCards, cardsForGroup, type PurposeGroup } from '../../lib/integrations-view';
import { parseMeasurementSummary } from '../../lib/web-measurement';
import { WebMeasurementPanel } from './web-measurement-panel';
import './integrations.css';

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
  const { data: prevRow, error: prevError } = await db.from('studio_sync_checkpoint').select('*').eq('source', source).maybeSingle();
  const previous = prevRow ? {
    source: prevRow.source, cursor: prevRow.cursor, scanEpoch: prevRow.scan_epoch, highWater: prevRow.high_water,
    lastAttemptAt: prevRow.last_attempt_at, lastSuccessAt: prevRow.last_success_at, lastErrorCode: prevRow.last_error_code,
    pagesProcessed: prevRow.pages_processed, revision: prevRow.revision,
    completeness: (prevRow.completeness as 'complete' | 'partial' | 'unknown') ?? 'unknown'
  } : null;
  let rows: Array<{ id: string; updatedAt?: string | null }> = [];
  let readError = Boolean(prevError);
  if (source === 'enquiries') {
    const { data, error } = await db.from('studio_enquiry_feed').select('id,received_at,recorded_at').order('id', { ascending: true }).limit(100);
    readError ||= Boolean(error);
    rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.recorded_at ? String(row.recorded_at) : row.received_at ? String(row.received_at) : null }));
  } else if (source === 'projects') {
    const { data, error } = await db.from('studio_projects').select('id,updated_at').order('id', { ascending: true }).limit(100);
    readError ||= Boolean(error);
    rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null }));
  } else {
    const { data, error } = await db.from('studio_followups').select('id,updated_at').order('id', { ascending: true }).limit(100);
    readError ||= Boolean(error);
    rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null }));
  }
  if (readError) redirect('/integrations?sync=failed#sync-health');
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

const deliveryStamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
const deliveryWhen = (value: string) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? deliveryStamp.format(date) : 'time not recorded';
};

const syncNotices: Record<string, string> = {
  replayed: 'Replay page processed. The checkpoint now shows the new cursor and completeness.',
  failed: 'The replay could not be saved. The previous cursor was kept.',
  off: 'F04 synchronisation is not enabled for this session.',
  denied: 'Only the studio owner can request a replay.',
  invalid: 'Choose a valid source to replay.'
};

export default async function IntegrationPage({ searchParams }: { searchParams: Promise<{ supabase?: string; resend?: string; calendar?: string; mail?: string; mailbox?: string; sync?: string; section?: string; slack?: string }> }) {
  const member = await requireMember();
  const { db, owner, uid, email, aal } = member;
  if (!owner) redirect('/?notice=denied');
  const actor = { uid, role: 'owner' as const, owner: true, enabled: true, aal: aal ?? null };
  const f04 = featureVisible('F04', actor);
  const { supabase, resend, calendar, mail, mailbox: mailboxNotice, sync: syncNotice, section: sectionParam, slack: slackNotice } = await searchParams;
  const mailboxes = mailboxConfigFromEnv();
  const runs = () => db.from('studio_runs').select('started_at,status,last_error')
    .order('started_at', { ascending: false }).order('id', { ascending: false });
  // History panels (webhook attempts/deliveries, API activity, inbound events,
  // task history, delivery and suppression history) load only when their
  // section is opened, so a normal load keeps health and settings reads small.
  const loadedDevelopers = sectionParam === 'developers';
  const loadedRecords = sectionParam === 'records';
  const skipped = Promise.resolve({ data: [] as unknown[], error: null });
  const [latest, completed, failure, sent, events, usage, settings, retryable, webhookEndpoints, webhookAttempts, webhookDeliveries, apiTokens, apiActivity, inboundEvents, idempotencyReady, reconcileReady, syncCheckpoints, reminderCycles, recent, suppressions, webMeasurement, slackChannels] = await Promise.all([
    runs().limit(1).maybeSingle<WorkerRun>(),
    runs().neq('status', 'running').limit(1).maybeSingle<WorkerRun>(),
    runs().eq('status', 'failed').limit(1).maybeSingle<WorkerRun>(),
    db.rpc('studio_client_mail_today'),
    loadedRecords ? db.from('studio_events').select('id,task_id,actor,action,at,detail').order('at', { ascending: false }).limit(20) : skipped,
    db.rpc('studio_monthly_usage').maybeSingle<{ input_tokens: number; output_tokens: number; reserved_tokens: number }>(),
    readSettingsStatus(),
    db.rpc('studio_retryable_mail'),
    db.rpc('studio_webhook_endpoint_list'),
    loadedDevelopers ? db.rpc('studio_webhook_attempt_list', { p_endpoint: null, p_limit: 20 }) : skipped,
    loadedDevelopers ? db.rpc('studio_webhook_delivery_list', { p_endpoint: null, p_limit: 50 }) : skipped,
    db.rpc('studio_api_token_list'),
    loadedDevelopers ? db.rpc('studio_api_activity_list', { p_limit: 20 }) : skipped,
    loadedDevelopers ? db.rpc('studio_inbound_event_list', { p_limit: 20 }) : skipped,
    loadedDevelopers ? db.rpc('studio_api_idempotency_available') : skipped,
    loadedDevelopers ? db.rpc('studio_api_reconcile_available') : skipped,
    db.from('studio_sync_checkpoint').select('*').order('updated_at', { ascending: false }).limit(20),
    db.from('studio_reminder_cycle').select('state').limit(500),
    loadedRecords ? db.from('studio_outbox')
      .select('id,recipient,subject,status,delivery_status,delivery_event_at,failure_reason,sent_at,approved_at')
      .order('approved_at', { ascending: false }).limit(6) : skipped,
    loadedRecords ? db.from('studio_email_suppressions')
      .select('address,reason,detail,updated_at')
      .order('updated_at', { ascending: false }).limit(20) : skipped,
    db.rpc('studio_web_measurement_summary', { p_days: 28 }),
    db.from('studio_channels').select('id,slug,name,kind,owner_only,slack_channel_id').order('position')
  ]);

  const healthUnavailable = Boolean(latest.error || completed.error || failure.error || sent.error);
  const usageUnavailable = Boolean(usage.error || !usage.data);
  const eventsUnavailable = loadedRecords && Boolean(events.error);
  const syncUnavailable = Boolean(syncCheckpoints.error || reminderCycles.error);
  const webhookUnavailable = Boolean(webhookEndpoints.error
    || (loadedDevelopers && (webhookAttempts.error || webhookDeliveries.error)));
  const apiUnavailable = Boolean(apiTokens.error
    || (loadedDevelopers && (apiActivity.error || inboundEvents.error || idempotencyReady.error || reconcileReady.error)));
  const deliveryUnavailable = loadedRecords && Boolean(recent.error);
  const suppressionUnavailable = loadedRecords && Boolean(suppressions.error);
  const measurementUnavailable = Boolean(webMeasurement.error);
  const measurementSummary = measurementUnavailable ? null : parseMeasurementSummary(webMeasurement.data);

  const health: Health = {
    state: healthUnavailable ? 'unavailable' : workerState(latest.data, completed.data),
    lastAt: latest.data?.started_at,
    lastErrors: (failure.data?.last_error ?? []) as WorkerError[],
    sentToday: sent.error || typeof sent.data !== 'number' ? undefined : sent.data
  };
  const model = resolveModelSettings(process.env);
  const scheduled = (process.env.CRON_SECRET?.length ?? 0) >= 32 && workerConfigured();
  const memoryKeySaved = Boolean(process.env.MEM0_API_KEY || process.env.OWN_DESK_AGENT_STORE_MEM0_API_KEY ||
    (settings?.state === 'ready' && settings.fields.OWN_DESK_AGENT_STORE_MEM0_API_KEY?.saved));
  const googleConfigured = Boolean(googleCalendarConfig());

  const configured: Record<string, boolean> = {
    vercel: settings?.state === 'ready',
    supabase: studioAuthConfigured() && workerConfigured(),
    enquiries: linkConfigured(),
    outbound: outboundConfigured(),
    mailboxes: mailboxes.length > 0,
    inbound: inboundConfigured(),
    notices: ownerNotificationConfigured(),
    calendar: googleConfigured,
    model: modelConfigured(),
    mem0: memoryKeySaved,
    usage: !usageUnavailable,
    scheduler: scheduled,
    push: ownerPushConfigured(),
    sync: f04,
    webhooks: !webhookUnavailable,
    api: !apiUnavailable,
    delivery: !deliveryUnavailable,
    suppressions: !suppressionUnavailable,
    exports: true,
    history: !eventsUnavailable
  };
  const unavailable: Record<string, boolean> = {
    vercel: settings?.state === 'unavailable',
    usage: usageUnavailable,
    sync: f04 && syncUnavailable,
    webhooks: webhookUnavailable,
    api: apiUnavailable,
    delivery: deliveryUnavailable,
    suppressions: suppressionUnavailable,
    history: eventsUnavailable
  };
  const off: Record<string, boolean> = { sync: !f04 };
  const savedFields = settings?.state === 'ready' ? settings.fields : {};
  const saved = (key: string) => Boolean(savedFields[key]?.saved);
  const waitingDeploy: Record<string, boolean> = {
    vercel: settings?.state === 'old-deployment',
    supabase: ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY'].some(saved),
    enquiries: saved('OWN_SOURCE_DATABASE_URL'),
    outbound: saved('RESEND_SEND_API_KEY') || saved('STUDIO_RESEND_CONNECTOR'),
    mailboxes: saved('STUDIO_MAILBOX_CONFIG'),
    inbound: ['RESEND_RECEIVE_API_KEY', 'RESEND_WEBHOOK_SECRET'].some(saved),
    notices: saved('STUDIO_OWNER_NOTIFICATION_EMAIL'),
    calendar: ['STUDIO_GOOGLE_CALENDAR_CONNECTOR', 'STUDIO_GOOGLE_CALENDAR_OWNER', 'STUDIO_GOOGLE_CALENDAR_ID'].some(saved),
    model: saved('STUDIO_AI_API_KEY'),
    mem0: saved('OWN_DESK_AGENT_STORE_MEM0_API_KEY'),
    scheduler: saved('CRON_SECRET'),
    push: ['STUDIO_VAPID_PUBLIC_KEY', 'STUDIO_VAPID_PRIVATE_KEY', 'STUDIO_VAPID_SUBJECT'].some(saved)
  };
  const cards = buildIntegrationCards({
    configured, unavailable, waitingDeploy, off,
    detail: { model: model ? `Every agent uses ${model.label} with ${model.model}.` : 'Drafts work for review with the chosen AI provider.' }
  });
  const byId = Object.fromEntries(cards.map((card) => [card.id, card])) as Record<string, typeof cards[number]>;
  const forGroup = (group: PurposeGroup) => cardsForGroup(cards, group);
  const syncRows = (syncCheckpoints.data ?? []) as Record<string, unknown>[];
  const cycleRows = (reminderCycles.data ?? []) as Array<{ state: string }>;
  const openCycles = cycleRows.filter((row) => row.state === 'open').length;
  const suppressedCycles = cycleRows.filter((row) => row.state === 'suppressed').length;
  const recentRows = (recent.data ?? []) as { id: string; recipient: string; subject: string; status: string; delivery_status: string | null; delivery_event_at: string | null; failure_reason: string | null }[];
  const suppressionRows = (suppressions.data ?? []) as SuppressionRow[];
  const deliveryCard = byId.delivery;
  const suppressionsCard = byId.suppressions;
  const exportsCard = byId.exports;
  const historyCard = byId.history;
  const syncCard = byId.sync;
  const usageCard = byId.usage;

  return <Shell active="integrations" owner email={email}>
    <IntegrationsOverview owner={owner} cards={cards} health={health} scheduled={scheduled} settings={settings} />

    <section className="ix-group" id="group-data" aria-labelledby="group-data-title">
      <PurposeHeading group="data" />
      <div className="ix-stack">
        <SettingsConnection settings={settings} />
        <Integrations cards={forGroup('data')} settings={settings} supabaseNotice={supabase} />
        <p className="project-buttons access-review-link"><Link className="button secondary" href="/integrations/access">Access review</Link></p>
      </div>
    </section>

    <section className="ix-group" id="group-email" aria-labelledby="group-email-title">
      <PurposeHeading group="email" />
      <div className="ix-stack">
        <MailboxSettings mailboxes={mailboxes} settings={settings} notice={mailboxNotice} card={byId.mailboxes}
          sendingReady={outboundConfigured()} webhookReady={inboundConfigured()} deskUrl={process.env.STUDIO_DESK_URL} />
        <Integrations cards={forGroup('email')} settings={settings} resendNotice={resend} ownerUid={uid} ownerEmail={email}
          outboundIssue={outboundProblem() ?? undefined} retryable={(retryable?.data ?? []) as RetryableMail[]} mailNotice={mail} />
      </div>
    </section>

    <section className="ix-group" id="group-calendar" aria-labelledby="group-calendar-title">
      <PurposeHeading group="calendar" />
      <CalendarConnection settings={settings} uid={uid} notice={calendar} card={byId.calendar} />
    </section>

    <section className="ix-group" id="group-agents" aria-labelledby="group-agents-title">
      <PurposeHeading group="agents" />
      <div className="ix-stack">
        <Integrations cards={forGroup('agents')} settings={settings} />
        <span id="usage" aria-hidden="true" />
        <article className="panel integration ix-card" id="card-usage" aria-labelledby="card-usage-title">
          <div className="integration-head">
            <Sparkles size={21} strokeWidth={1.6} aria-hidden />
            <span className="status" data-status={usageCard.tone}>{usageCard.statusLabel}</span>
          </div>
          <h2 id="card-usage-title">{usageCard.label}</h2>
          <p>{usageCard.detail}</p>
          <p className="ix-next"><strong>Next step:</strong> {usageCard.nextStep}</p>
          {usageUnavailable ? <p role="alert" className="notice">Model usage is unavailable. The monthly usage function could not be read. Refresh to try again.</p>
            : <dl className="project-facts">
              <div><dt>Input tokens</dt><dd>{usage.data!.input_tokens.toLocaleString('en-GB')}</dd></div>
              <div><dt>Output tokens</dt><dd>{usage.data!.output_tokens.toLocaleString('en-GB')}</dd></div>
              <div><dt>Unconfirmed tokens reserved</dt><dd>{usage.data!.reserved_tokens.toLocaleString('en-GB')}</dd></div>
              <div><dt>Monthly token budget</dt><dd>{monthlyTokenCap().toLocaleString('en-GB')}</dd></div>
            </dl>}
          <p className="ix-links">{usageCard.links.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}</p>
        </article>
        <SlackSettings settings={settings} channels={(slackChannels.data ?? []) as SlackChannelRow[]}
          unavailable={Boolean(slackChannels.error)} notice={slackNotice} deskUrl={process.env.STUDIO_DESK_URL} />
      </div>
    </section>

    <section className="ix-group" id="group-automation" aria-labelledby="group-automation-title">
      <PurposeHeading group="automation" />
      <div className="ix-stack">
        <SchedulerCard card={byId.scheduler} health={health} settings={settings} />
        <PushSettings publicKey={ownerPushConfigured() ? process.env.STUDIO_VAPID_PUBLIC_KEY : undefined} card={byId.push} />
        <article className="panel integration ix-card" id="sync-health" aria-labelledby="sync-health-title">
          <div className="integration-head">
            <span className="status" data-status={syncCard.tone}>{syncCard.statusLabel}</span>
          </div>
          <h2 id="sync-health-title">{syncCard.label}</h2>
          <p>{syncCard.detail}</p>
          <p className="ix-next"><strong>Next step:</strong> {syncCard.nextStep}</p>
          {syncNotice && syncNotices[syncNotice] && <p className={syncNotice === 'replayed' ? 'security-notice' : 'notice'} role={syncNotice === 'replayed' ? 'status' : 'alert'}>{syncNotices[syncNotice]}</p>}
          {!f04 ? <p className="muted">F04 synchronisation is not enabled for this session. Turn it on in Vercel (STUDIO_F04_MODE) when the studio is ready.</p> : <>
            <details className="integration-settings ix-sync-details" open={syncNotice ? true : undefined}>
              <summary>Sync checkpoints and replay</summary>
              <p className="muted">Each source keeps a keyset cursor and scan epoch. A failed page leaves the previous cursor unchanged and marks completeness partial. Reminder cycles are deduplicated by source, reason and evidence version.</p>
              {syncUnavailable && <p role="alert" className="notice">Sync checkpoints could not be read. Refresh to try again.</p>}
              {!syncUnavailable && syncRows.length > 0 && <ul className="quote-document-list">{syncRows.map((row) => <li key={String(row.source)}>
                <div><strong>{String(row.source)}</strong>
                  <small>Completeness: {String(row.completeness)} · pages {String(row.pages_processed ?? 0)} · cursor {String(row.cursor ?? 'start')}</small>
                  <small className="muted">Last success {row.last_success_at ? deliveryWhen(String(row.last_success_at)) : 'never'}{row.last_error_code ? ` · error ${String(row.last_error_code)}` : ''}</small></div>
                <span className="status" data-status={row.completeness === 'complete' ? 'done' : row.completeness === 'partial' ? 'attention' : 'failed'}>{String(row.completeness)}</span>
              </li>)}</ul>}
              {!syncUnavailable && syncRows.length === 0 && <p className="muted">No sync checkpoints recorded yet. The 12-minute worker and nightly sweep write them here.</p>}
              {!syncUnavailable && <p className="muted">Reminder cycles: {openCycles} open · {suppressedCycles} suppressed · {cycleRows.length} recorded.</p>}
              <form action={replaySync} className="stack">
                <label>Replay source<select name="source" defaultValue="enquiries"><option value="enquiries">Enquiries</option><option value="reminders">Reminders</option><option value="projects">Projects</option></select></label>
                <button className="button secondary">Replay one bounded page</button>
              </form>
            </details>
          </>}
          <p className="ix-links">{syncCard.links.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}</p>
        </article>
      </div>
    </section>

    <section className="ix-group" id="group-developers" aria-labelledby="group-developers-title">
      <PurposeHeading group="developers" />
      <div className="ix-stack">
        <WebhookSettings endpoints={(webhookEndpoints.data ?? []) as WebhookEndpointRow[]}
          attempts={(webhookAttempts.data ?? []) as WebhookAttemptRow[]}
          deliveries={(webhookDeliveries.data ?? []) as WebhookDeliveryRow[]}
          unavailable={webhookUnavailable} historyDeferred={!loadedDevelopers}
          baseUrlConfigured={Boolean(process.env.STUDIO_DESK_URL)} card={byId.webhooks} />
        <ApiTokenSettings tokens={(apiTokens.data ?? []) as ApiTokenRow[]}
          activity={(apiActivity.data ?? []) as ApiActivityRow[]}
          events={(inboundEvents.data ?? []) as InboundEventRow[]}
          unavailable={apiUnavailable} historyDeferred={!loadedDevelopers}
          apiBaseUrl={process.env.STUDIO_DESK_URL?.replace(/\/+$/, '') || null} card={byId.api} />
        <MailApiSettings tokens={(apiTokens.data ?? []) as ApiTokenRow[]}
          activity={(apiActivity.data ?? []) as ApiActivityRow[]}
          unavailable={apiUnavailable} />
      </div>
    </section>

    <section className="ix-group" id="group-records" aria-labelledby="group-records-title">
      <PurposeHeading group="records" />
      <div className="ix-stack">
        <WebMeasurementPanel summary={measurementSummary} unavailable={measurementUnavailable || !measurementSummary} />

        {loadedRecords ? <>
        <article className="panel integration ix-card" id="email-delivery" aria-labelledby="email-delivery-title">
          <div className="integration-head">
            <span className="status" data-status={deliveryCard.tone}>{deliveryCard.statusLabel}</span>
          </div>
          <h2 id="email-delivery-title">Recent email delivery</h2>
          <p>Resend reports later delivery events against each sent queue row. A bounce or complaint also suppresses the address.</p>
          <p className="ix-next"><strong>Next step:</strong> {deliveryCard.nextStep}</p>
          {deliveryUnavailable ? <p role="alert" className="notice">Delivery events are unavailable. Apply migration <code>20261212210000_mail_delivery.sql</code> and refresh.</p>
            : recentRows.length ? <ul className="quote-document-list">
              {recentRows.map((row) => <li key={row.id}>
                <div><strong>{row.recipient}</strong><small>{row.subject}</small>
                  {row.failure_reason && <small className="muted">{row.failure_reason}</small>}
                  {row.delivery_event_at && <small className="muted">{deliveryWhen(row.delivery_event_at)}</small>}</div>
                <span className="status" data-status={row.delivery_status === 'delivered' ? 'done'
                  : row.delivery_status === 'bounced' || row.delivery_status === 'complained' || row.status === 'attention' ? 'failed'
                    : row.delivery_status === 'delayed' ? 'attention' : 'queued'}>
                  {row.delivery_status ? mailDeliveryLabel(row.delivery_status) : row.status === 'sent' ? 'Accepted'
                    : row.status === 'attention' ? 'Needs attention' : row.status}
                </span>
              </li>)}</ul> : <p className="muted">No emails have been queued yet.</p>}
          <p className="ix-links">{deliveryCard.links.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}</p>
        </article>

        <SuppressionList rows={suppressionRows} unavailable={suppressionUnavailable} notice={mail} card={suppressionsCard} />

        <article className="panel integration ix-card" id="card-exports" aria-labelledby="card-exports-title">
          <div className="integration-head">
            <span className="status" data-status={exportsCard.tone}>{exportsCard.statusLabel}</span>
          </div>
          <h2 id="card-exports-title">{exportsCard.label}</h2>
          <p>{exportsCard.detail}</p>
          <p className="ix-next"><strong>Next step:</strong> {exportsCard.nextStep}</p>
          <p className="project-buttons ix-links">
            {exportsCard.links.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}
          </p>
        </article>

        <article className="panel integration ix-card" id="card-history" aria-labelledby="card-history-title">
          <div className="integration-head">
            <span className="status" data-status={historyCard.tone}>{historyCard.statusLabel}</span>
          </div>
          <h2 id="card-history-title">{historyCard.label}</h2>
          <p>{historyCard.detail}</p>
          <p className="ix-next"><strong>Next step:</strong> {historyCard.nextStep}</p>
          {eventsUnavailable ? <p role="alert" className="notice">History is unavailable. Apply the latest Desk migration and refresh.</p>
            : <TaskHistory events={(events.data ?? []) as StudioEvent[]} viewer={uid} linkTasks />}
          <p className="ix-links">{historyCard.links.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}</p>
        </article>
        </> : <p className="muted">Delivery events, suppressions and task history are loaded on demand. <Link className="text-link" href="/integrations?section=records#group-records">Load records history</Link></p>}
      </div>
    </section>
  </Shell>;
}
