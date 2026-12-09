import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { Database, Inbox, Mail, Sparkles, Timer } from 'lucide-react';
import { inboundConfigured, linkConfigured, modelConfigured, outboundConfigured, workerConfigured } from '../../lib/config';
import { workerErrors, type workerState, type WorkerError } from '../../lib/worker-health';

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

export function Integrations({ preview, health }: { preview?: boolean; health?: Health }) {
  const entries = [
    { label: 'Own. enquiry feed', status: !preview && linkConfigured(), icon: Database, detail: 'Reads website enquiries, briefs and matching account details from a restricted view.' },
    { label: 'Agent drafts', status: !preview && modelConfigured(), icon: Sparkles, detail: 'Produces a review draft from the details supplied in a queued task.' },
    { label: 'eDesign brief intake', status: !preview && workerConfigured() && (process.env.STUDIO_BRIEF_WEBHOOK_SECRET?.length ?? 0) >= 32, icon: Inbox, detail: 'Accepts signed brief events from the Own. website.' },
    { label: 'Email intake', status: !preview && inboundConfigured(), icon: Inbox, detail: 'Routes plain-text mail to Client & Briefs from the verified Resend webhook.' },
    { label: 'Approved email', status: !preview && outboundConfigured(), icon: Mail, detail: 'Sends approved messages from the verified studio sender.' },
    { label: 'Owner notifications', status: !preview && ownerNotificationConfigured(), icon: Mail, detail: 'Emails review and delivery decisions, worker alerts and a daily 8 am London summary.' }
  ];
  const scheduled = !preview && (process.env.CRON_SECRET?.length ?? 0) >= 32 && workerConfigured();
  const [workerLabel, workerStatus] = scheduled && health ? healthLabels[health.state] : ['Setup required', 'queued'];
  return <>
    <header className="page-heading"><div><p className="eyebrow">Owner settings</p><h1>Integrations<span className="period">.</span></h1>
      <p>Connection settings for the studio’s data, email and agents.</p></div></header>
    <div className="integrations-grid">
      {entries.map(({ label, detail, icon: Icon, status }) => <section className="panel integration" key={label}>
        <div className="integration-head"><Icon size={21} strokeWidth={1.6} aria-hidden /><span className="status" data-status={status ? 'done' : 'queued'}>{status ? 'Configured' : 'Setup required'}</span></div>
        <h2>{label}</h2><p>{detail}</p>
      </section>)}
      <section className="panel integration">
        <div className="integration-head"><Timer size={21} strokeWidth={1.6} aria-hidden /><span className="status" data-status={workerStatus}>{workerLabel}</span></div>
        <h2>Scheduled queue</h2><p>Vercel checks the review and email queues every five minutes.</p>
        {health && <dl className="project-facts">
          <div><dt>Last run</dt><dd>{health.lastAt ? <time dateTime={health.lastAt}>{timestamp.format(new Date(health.lastAt))}</time> : '—'}</dd></div>
          <div><dt>Last error</dt><dd>{health.lastErrors.map((kind) => workerErrors[kind]).join(', ') || '—'}</dd></div>
          <div><dt>Client emails sent today</dt><dd>{health.sentToday ?? '—'}</dd></div>
        </dl>}
      </section>
    </div>
    <p className="muted integration-note">Configure credentials in the Vercel project’s environment variables.</p>
  </>;
}
