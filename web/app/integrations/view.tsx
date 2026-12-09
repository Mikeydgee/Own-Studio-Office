import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { Database, Inbox, Mail, Sparkles, Timer } from 'lucide-react';
import { inboundConfigured, linkConfigured, modelConfigured, outboundConfigured, workerConfigured } from '../../lib/config';

export function Integrations({ preview }: { preview?: boolean }) {
  const entries = [
    { label: 'Own. enquiry feed', status: !preview && linkConfigured(), icon: Database, detail: 'Reads website enquiries, briefs and matching account details from a restricted view.' },
    { label: 'Agent drafts', status: !preview && modelConfigured(), icon: Sparkles, detail: 'Produces a review draft from the details supplied in a queued task.' },
    { label: 'eDesign brief intake', status: !preview && workerConfigured() && (process.env.STUDIO_BRIEF_WEBHOOK_SECRET?.length ?? 0) >= 32, icon: Inbox, detail: 'Accepts signed brief events from the Own. website.' },
    { label: 'Email intake', status: !preview && inboundConfigured(), icon: Inbox, detail: 'Routes plain-text mail to Client & Briefs from the verified Resend webhook.' },
    { label: 'Approved email', status: !preview && outboundConfigured(), icon: Mail, detail: 'Sends approved messages from the verified studio sender.' },
    { label: 'Owner notifications', status: !preview && ownerNotificationConfigured(), icon: Mail, detail: 'One email per review or failure and a daily 8 am London summary.' },
    { label: 'Scheduled queue', status: !preview && Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 32), icon: Timer, detail: 'Vercel checks the review and email queues every five minutes.' }
  ];
  return <>
    <header className="page-heading"><div><p className="eyebrow">Owner settings</p><h1>Integrations<span className="period">.</span></h1>
      <p>Connection settings for the studio’s data, email and agents.</p></div></header>
    <div className="integrations-grid">
      {entries.map(({ label, detail, icon: Icon, status }) => <section className="panel integration" key={label}>
        <div className="integration-head"><Icon size={21} strokeWidth={1.6} aria-hidden /><span className="status" data-status={status ? 'done' : 'queued'}>{status ? 'Configured' : 'Setup required'}</span></div>
        <h2>{label}</h2><p>{detail}</p>
      </section>)}
    </div>
    <p className="muted integration-note">Configure credentials in the Vercel project’s environment variables.</p>
  </>;
}
