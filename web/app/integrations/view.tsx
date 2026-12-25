import { SectionTabs } from '../daybook/SectionTabs';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { Bell, Database, Inbox, Mail, Sparkles, Timer } from 'lucide-react';
import { inboundConfigured, linkConfigured, modelConfigured, outboundConfigured, studioAuthConfigured, workerConfigured } from '../../lib/config';
import { resolveModelSettings } from '../../lib/ai-providers';
import { workerErrors, type workerState, type WorkerError } from '../../lib/worker-health';
import { ownerPushConfigured } from '../../lib/owner-push';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { SettingsConnection, SettingsFields } from './settings-fields';
import { TestModelForm } from './settings-form';
import { ProviderConnection, ResendConnection, SupabaseConnection } from './provider-connections';
import { CalendarConnection } from './calendar-connection';

const healthLabels = {
  never: ['Awaiting first run', 'queued'], starting: ['Running', 'running'], healthy: ['Healthy', 'done'],
  failed: ['Failed', 'failed'], stale: ['Overdue', 'attention'], unavailable: ['Unavailable', 'attention']
};
const timestamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

interface Health {
  state: ReturnType<typeof workerState> | 'unavailable';
  lastAt?: string;
  lastErrors: WorkerError[];
  sentToday?: number;
}

export function Integrations({ preview, health, settings, supabaseNotice, resendNotice, calendarNotice, ownerUid, ownerEmail, outboundIssue, retryable = [], mailNotice, owner = true }: {
  preview?: boolean; owner?: boolean; health?: Health; settings?: SettingsStatus; supabaseNotice?: string; resendNotice?: string; calendarNotice?: string; ownerUid?: string; ownerEmail?: string;
  outboundIssue?: string; retryable?: import('../../lib/mail-retry').RetryableMail[]; mailNotice?: string;
}) {
  const model = !preview ? resolveModelSettings(process.env) : null;
  const memoryKeySaved = !preview && (Boolean(process.env.MEM0_API_KEY || process.env.OWN_DESK_AGENT_STORE_MEM0_API_KEY) ||
    (settings?.state === 'ready' && settings.fields.OWN_DESK_AGENT_STORE_MEM0_API_KEY?.saved));
  const entries = [
    { group: 'supabase', label: 'Desk database and sign-in', status: !preview && studioAuthConfigured() && workerConfigured(), icon: Database, detail: 'Manages the keys for the current Studio Desk Supabase project.' },
    { group: 'enquiries', label: 'Own. enquiry feed', status: !preview && linkConfigured(), icon: Database, detail: 'Reads website enquiries, briefs and matching account details from a restricted view.' },
    { group: 'model', label: 'Agent drafts', status: !preview && modelConfigured(), icon: Sparkles, detail: model ? `Every agent uses ${model.label} with ${model.model}.` : 'Produces a review draft from the details supplied in a queued task. The default is DeepSeek 4.1 Flash.' },
    { group: 'brief', label: 'eDesign brief intake', status: !preview && workerConfigured() && (process.env.STUDIO_BRIEF_WEBHOOK_SECRET?.length ?? 0) >= 32, icon: Inbox, detail: 'Accepts signed brief events from the Own. website.' },
    { group: 'inbound', label: 'Email intake', status: !preview && inboundConfigured(), icon: Inbox, detail: 'Routes email and supported attachments through the verified Resend webhook.' },
    { group: 'outbound', label: 'Approved email', status: !preview && outboundConfigured(), icon: Mail, detail: 'Sends approved messages from the verified studio sender.' },
    { group: 'notices', label: 'Owner notifications', status: !preview && ownerNotificationConfigured(), icon: Bell, detail: 'Emails review and delivery decisions, worker alerts and a daily 8 am London summary.' },
    { group: 'push', label: 'Web push delivery', status: !preview && ownerPushConfigured(), icon: Bell, detail: 'Supplies VAPID credentials for notifications on opted-in devices.' },
    { group: 'mem0', label: 'Mem0 credentials', status: Boolean(memoryKeySaved), icon: Database, detail: 'Stores shared facts from the chat and all agents, with the agent, area, subject and approval. Mem0 keeps no documents or small talk.' }
  ] as const;
  const scheduled = !preview && (process.env.CRON_SECRET?.length ?? 0) >= 32 && workerConfigured();
  const [workerLabel, workerStatus] = scheduled && health ? healthLabels[health.state] : ['Setup required', 'queued'];
  return <>
    <header className="page-heading"><div><p className="eyebrow">Owner settings</p><h1>Integrations<span className="period" aria-hidden="true" /></h1>
      <p>Connection settings for the studio’s data, email and agents.</p></div></header>
    {!preview && <SectionTabs section="studio" active="integrations" owner={owner} />}
    <SettingsConnection settings={settings} preview={preview} />
    <div className="integrations-grid">
      {entries.map(({ group, label, detail, icon: Icon, status }) => <section className="panel integration" key={group}>
        <div className="integration-head"><Icon size={21} strokeWidth={1.6} aria-hidden /><span className="status" data-status={status ? 'done' : 'queued'}>{status ? group === 'mem0' ? 'Key saved' : 'Configured' : 'Setup required'}</span></div>
        <h2>{label}</h2><p>{detail}</p>
        {!preview && group === 'supabase' && <SupabaseConnection settings={settings} notice={supabaseNotice} />}
        {!preview && group === 'outbound' && ownerUid && <ResendConnection settings={settings} notice={resendNotice} uid={ownerUid}
          ownerEmail={ownerEmail} ready={outboundConfigured()} problem={outboundIssue} retryable={retryable} mailNotice={mailNotice} />}
        {!preview && (group === 'mem0' || group === 'inbound' || group === 'model') && <ProviderConnection group={group} connected={status}
          name={group === 'model' && model ? `Open ${model.label} console` : undefined} href={group === 'model' ? model?.consoleUrl : undefined} />}
        {!preview && group === 'model' && modelConfigured() && <TestModelForm />}
        <SettingsFields group={group} settings={settings} title={['supabase', 'mem0', 'outbound'].includes(group) ? 'Enter credentials manually' : undefined} />
      </section>)}
      {!preview && ownerUid && <CalendarConnection settings={settings} uid={ownerUid} notice={calendarNotice} />}
      <section className="panel integration">
        <div className="integration-head"><Timer size={21} strokeWidth={1.6} aria-hidden /><span className="status" data-status={workerStatus}>{workerLabel}</span></div>
        <h2>Scheduled queue</h2><p>Set the bearer secret used by the scheduler to check the review and email queues.</p>
        {health && <dl className="project-facts">
          <div><dt>Last run</dt><dd>{health.lastAt ? <time dateTime={health.lastAt}>{timestamp.format(new Date(health.lastAt))}</time> : '—'}</dd></div>
          <div><dt>Last error</dt><dd>{health.lastErrors.map((kind) => workerErrors[kind]).join(', ') || '—'}</dd></div>
          <div><dt>Client emails sent today</dt><dd>{health.sentToday ?? '—'}</dd></div>
        </dl>}
        <SettingsFields group="scheduler" settings={settings} />
      </section>
    </div>
  </>;
}
