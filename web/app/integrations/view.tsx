import Link from 'next/link';
import { Bell, Database, Inbox, Mail, Sparkles, Timer } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { resolveModelSettings } from '../../lib/ai-providers';
import { workerErrors, type workerState, type WorkerError } from '../../lib/worker-health';
import {
  buildIntegrationCards, overviewCounts, overviewSentence, purposeGroups, saveDeployCheckSteps,
  workerHealthCopy, type IntegrationCard, type PurposeGroup
} from '../../lib/integrations-view';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { SettingsFields } from './settings-fields';
import { TestModelForm } from './settings-form';
import { ProviderConnection, ResendConnection, SupabaseConnection } from './provider-connections';

const icons: Record<string, typeof Database> = {
  supabase: Database, enquiries: Database, outbound: Mail, inbound: Inbox, notices: Bell,
  model: Sparkles, mem0: Database, scheduler: Timer
};

export interface Health {
  state: ReturnType<typeof workerState> | 'unavailable';
  lastAt?: string;
  lastErrors: WorkerError[];
  sentToday?: number;
}

function settingsStateName(settings?: SettingsStatus) {
  return settings?.state;
}

/**
 * Page heading, the one-place status summary, jump links and the short guide
 * for save → deploy → check. Everything here comes from the shared card model.
 */
export function IntegrationsOverview({ owner, cards, health, scheduled, settings, preview = false }: {
  owner: boolean; cards: IntegrationCard[]; health?: Health; scheduled: boolean; settings?: SettingsStatus; preview?: boolean;
}) {
  const counts = overviewCounts(cards);
  const worker = workerHealthCopy({
    scheduled, state: health ? health.state : null, lastAt: health?.lastAt,
    lastErrors: (health?.lastErrors ?? []).map((kind) => workerErrors[kind]), sentToday: health?.sentToday
  });
  const guide = saveDeployCheckSteps(settingsStateName(settings), settings?.state === 'ready' && settings.canDeploy);
  const visibleGroups = purposeGroups.filter((group) => cards.some((card) => card.group === group.id));
  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Owner settings</p>
        <h1>Integrations<span className="period" aria-hidden="true" /></h1>
        <p>Connection settings for the studio’s data, email and agents, grouped by what they do.</p>
      </div>
    </header>
    {!preview && <SectionTabs section="studio" active="integrations" owner={owner} />}
    <section className="panel integration ix-overview" aria-labelledby="ix-overview-title">
      <div className="ix-overview-head">
        <div>
          <p className="eyebrow">At a glance</p>
          <h2 id="ix-overview-title">{overviewSentence(counts)}</h2>
        </div>
        <span className="status" data-status={counts.unavailable ? 'failed' : counts.needsOwner || counts.waitingDeploy ? 'attention' : 'done'}>
          {counts.connected} of {counts.total} connected
        </span>
      </div>
      <p className="ix-worker-line">
        <span className="status" data-status={worker.tone}>{worker.label}</span>
        <span><strong>Scheduled queue:</strong> {worker.headline} {worker.detail} {worker.sentLine}</span>
      </p>
      <nav className="ix-jump" aria-label="Integration groups">
        {visibleGroups.map((group) => <a key={group.id} className="ix-jump-link" href={`#group-${group.id}`}>
          {group.label}
        </a>)}
        <a className="ix-jump-link" href="#email-delivery">Email delivery</a>
        <a className="ix-jump-link" href="#suppressions">Suppressions</a>
      </nav>
      <div className="ix-guide">
        <h3>{guide.title}</h3>
        <ol>
          {guide.steps.map((step) => <li key={step.title}><strong>{step.title}</strong><span>{step.detail}</span></li>)}
        </ol>
      </div>
    </section>
  </>;
}

export function PurposeHeading({ group }: { group: PurposeGroup }) {
  const meta = purposeGroups.find((item) => item.id === group);
  if (!meta) return null;
  return <header className="ix-group-head">
    <h2 id={`group-${group}-title`}>{meta.label}</h2>
    <p>{meta.summary}</p>
  </header>;
}

/**
 * Generic connection cards. Custom cards (Vercel settings, mailboxes, calendar,
 * scheduler, push, sync, webhooks, API, delivery, exports, history) render in
 * their own components and use the same shared card model.
 */
export function Integrations({ cards, settings, supabaseNotice, resendNotice, ownerUid, ownerEmail, outboundIssue, retryable = [], mailNotice }: {
  cards: IntegrationCard[];
  settings?: SettingsStatus;
  supabaseNotice?: string; resendNotice?: string; ownerUid?: string; ownerEmail?: string;
  outboundIssue?: string; retryable?: import('../../lib/mail-retry').RetryableMail[]; mailNotice?: string;
}) {
  const model = resolveModelSettings(process.env);
  const shown = cards.filter((card) => !card.custom);
  if (shown.length === 0) return null;
  return <div className="integrations-grid">
    {shown.map((card) => {
      const Icon = icons[card.id] ?? Database;
      const configured = card.status === 'connected';
      const isVercelGroup = ['supabase', 'enquiries', 'outbound', 'inbound', 'notices', 'model', 'mem0'].includes(card.id);
      return <article className="panel integration ix-card" key={card.id} id={`card-${card.id}`} aria-labelledby={`card-${card.id}-title`}>
        <div className="integration-head">
          <Icon size={21} strokeWidth={1.6} aria-hidden />
          <span className="status" data-status={card.tone}>{card.statusLabel}</span>
        </div>
        <h2 id={`card-${card.id}-title`}>{card.label}</h2>
        <p>{card.detail}</p>
        <p className="ix-next"><strong>Next step:</strong> {card.nextStep}</p>
        {!configured && card.missingKeys.length > 0 && <p className="ix-missing">Needs: {card.missingKeys.map((key, index) => <span key={key}>
          {index > 0 && ', '}<code>{key}</code>
        </span>)}</p>}
        {card.id === 'outbound' && ownerUid && <ResendConnection settings={settings} notice={resendNotice} uid={ownerUid}
          ownerEmail={ownerEmail} ready={configured} problem={outboundIssue} retryable={retryable} mailNotice={mailNotice} />}
        {card.id === 'supabase' && <SupabaseConnection settings={settings} notice={supabaseNotice} />}
        {['mem0', 'inbound', 'model'].includes(card.id) && <ProviderConnection group={card.id as 'mem0' | 'inbound' | 'model'} connected={configured}
          name={card.id === 'model' && model ? `Open ${model.label} console` : undefined} href={card.id === 'model' ? model?.consoleUrl : undefined} />}
        {card.id === 'model' && configured && <TestModelForm />}
        {isVercelGroup && <SettingsFields group={card.id as 'supabase' | 'enquiries' | 'outbound' | 'inbound' | 'notices' | 'model' | 'mem0'} settings={settings}
          title={['supabase', 'mem0'].includes(card.id) ? 'Enter credentials' : `Enter ${card.label.toLowerCase()} settings`} />}
        {card.links.length > 0 && <p className="ix-links">
          {card.links.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}
        </p>}
      </article>;
    })}
  </div>;
}

const runStamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

/** Scheduled queue card with worker health in plain words. */
export function SchedulerCard({ card, health, settings }: { card: IntegrationCard; health?: Health; settings?: SettingsStatus }) {
  const runTime = health?.lastAt ? new Date(health.lastAt) : null;
  const lastRun = runTime && Number.isFinite(runTime.getTime()) ? runStamp.format(runTime) : 'Not recorded';
  const worker = workerHealthCopy({
    scheduled: card.configured,
    state: health ? health.state : null, lastAt: health?.lastAt,
    lastErrors: (health?.lastErrors ?? []).map((kind) => workerErrors[kind]), sentToday: health?.sentToday
  });
  return <article className="panel integration ix-card" id={`card-${card.id}`} aria-labelledby={`card-${card.id}-title`}>
    <div className="integration-head">
      <Timer size={21} strokeWidth={1.6} aria-hidden />
      <span className="status" data-status={worker.tone}>{worker.label}</span>
    </div>
    <h2 id={`card-${card.id}-title`}>{card.label}</h2>
    <p>{card.detail}</p>
    <p className="ix-next"><strong>Next step:</strong> {card.nextStep}</p>
    {card.missingKeys.length > 0 && card.status !== 'connected' && <p className="ix-missing">Needs: {card.missingKeys.map((key, index) => <span key={key}>
      {index > 0 && ', '}<code>{key}</code>
    </span>)}</p>}
    <dl className="project-facts ix-health-facts">
      <div><dt>Worker state</dt><dd>{worker.headline}</dd></div>
      <div><dt>Last run</dt><dd>{lastRun}</dd></div>
      <div><dt>Client emails sent today</dt><dd>{worker.sentLine}</dd></div>
      <div><dt>Last error category</dt><dd>{worker.errorLine}</dd></div>
    </dl>
    <SettingsFields group="scheduler" settings={settings} title="Enter scheduler settings" />
    {card.links.length > 0 && <p className="ix-links">
      {card.links.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}
    </p>}
  </article>;
}

export { buildIntegrationCards };
