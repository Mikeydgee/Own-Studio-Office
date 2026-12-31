import Link from 'next/link';
import {
  ArrowRight, BriefcaseBusiness, CircleAlert, Inbox, Mail, MessageCircleQuestion, Search, Send, Sparkles, TrendingUp
} from 'lucide-react';
import { followupDueText, followupReasons } from '../../lib/followups';
import { formatPounds, isOpenStage } from '../../lib/growth';
import { stages } from '../../lib/project';
import { questionCategories, questionStatuses } from '../../lib/questions';
import type { CustomerEmail, CustomerProfile, CustomerTimelineItem } from '../../lib/customer';
import { replyToCustomer } from './actions';

const kindLabels = {
  enquiry: 'Enquiry',
  project: 'Project',
  question: 'Question',
  'follow-up': 'Follow-up',
  lead: 'Lead',
  email: 'Email'
} as const;

const kindIcons = {
  enquiry: Inbox,
  project: BriefcaseBusiness,
  question: MessageCircleQuestion,
  'follow-up': Send,
  lead: TrendingUp,
  email: Mail
} as const;

const emailNotices: Record<string, string> = {
  'reply-queued': 'Reply added to the approved email queue. The worker sends it on its next run.',
  'reply-confirm': 'Confirm that you checked this reply before it can be queued.',
  'reply-invalid': 'Keep the subject under 160 characters and the message under 8,000 characters.',
  'reply-address': 'The customer has no valid email address.',
  'reply-failed': 'The reply could not be queued. Check the approved email queue and try again.'
};

const emailState = (message: CustomerEmail) => {
  if (message.direction === 'in') return 'Received from the client';
  if (message.status === 'attention') return `Not sent${message.failure_reason ? `: ${message.failure_reason}` : ''}`;
  if (message.status === 'queued') return 'Queued to send';
  if (message.status === 'sending') return 'Sending';
  if (message.delivery_status === 'delivered') return 'Delivered';
  if (message.delivery_status === 'delayed') return 'Delayed';
  if (message.delivery_status === 'bounced') return 'Bounced';
  if (message.delivery_status === 'complained') return 'Spam complaint';
  return message.status === 'sent' ? 'Accepted by Resend' : 'Queued';
};

const dateText = (value: string) => {
  if (!value) return 'No date';
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
  }).format(date);
};

const itemIcon = (item: CustomerTimelineItem) => {
  const Icon = kindIcons[item.kind];
  return <Icon size={15} strokeWidth={1.6} aria-hidden />;
};

const splitAction = (action: string) => {
  const [path, query = ''] = action.split('?');
  return { path: path || '/customers', extras: [...new URLSearchParams(query)] };
};

export function LookupForm({ name = '', email = '', action = '/customers' }: {
  name?: string; email?: string; action?: string;
}) {
  const { path, extras } = splitAction(action);
  return <form action={path} method="get" className="customer-lookup-form">
    {extras.map(([key, value]) => <input type="hidden" name={key} value={value} key={key} />)}
    <label>Name<input name="name" defaultValue={name} maxLength={120} placeholder="Alex Sample" /></label>
    <label>Email<input name="email" type="email" defaultValue={email} maxLength={254} placeholder="alex@example.com" /></label>
    <button className="button"><Search size={16} aria-hidden /> Find customer</button>
  </form>;
}

export function CustomerLookup({ name = '', email = '', action = '/customers' }: {
  name?: string; email?: string; action?: string;
}) {
  return <>
    <header className="page-heading customer-head">
      <div>
        <p className="eyebrow">Customer record</p>
        <h1>Customer<span className="period">.</span></h1>
        <p>One place for every message, project and note about a customer. Start with a name or an email.</p>
      </div>
    </header>
    <section className="panel customer-lookup">
      <div className="panel-heading">
        <div><p className="eyebrow">Find a customer</p><h2>Who do you want to look at?</h2></div>
        <Search size={19} strokeWidth={1.5} aria-hidden />
      </div>
      <div className="project-card-body">
        <LookupForm name={name} email={email} action={action} />
        <p className="customer-hint">If you know the email, add it. That finds every message, even when the name is written in a different way.</p>
      </div>
    </section>
    <section className="panel customer-empty">
      <span className="customer-empty-icon"><Sparkles size={20} aria-hidden /></span>
      <div><h2>No customer chosen yet.</h2><p>Search for a name above, or open a customer from Follow-ups, Questions or Growth.</p></div>
    </section>
  </>;
}

export function CustomerView({ profile, today, unavailable, emailNotice, searchPath = '/search', lookupPath = '/customers' }: {
  profile: CustomerProfile; today: string; unavailable?: boolean; emailNotice?: string;
  searchPath?: string; lookupPath?: string;
}) {
  const waiting = profile.questions.filter((row) => row.status === 'waiting');
  const due = profile.followups.filter((row) => row.status === 'open' && row.due_on <= today);
  const openLeads = profile.leads.filter((row) => isOpenStage(row.stage));
  const activeProjects = profile.projects.filter((row) => row.status === 'active' || row.status === 'paused');
  const recentWins = profile.leads.filter((row) => row.stage === 'won').slice(0, 3);
  const hasAny = profile.timeline.length > 0;
  const latestInbound = [...profile.emails].reverse().find((message) => message.direction === 'in');
  const defaultSubject = latestInbound
    ? (latestInbound.subject.toLowerCase().startsWith('re:')
      ? latestInbound.subject : `Re: ${latestInbound.subject}`).slice(0, 160)
    : 'Re: your enquiry';

  return <>
    <header className="page-heading customer-head">
      <div>
        <Link className="text-link customer-back" href={lookupPath}><Search size={14} aria-hidden /> {lookupPath === '/customers' ? 'Back to Clients' : 'Find another customer'}</Link>
        <p className="eyebrow">Customer record</p>
        <h1>{profile.name}<span className="period">.</span></h1>
        <p>{profile.email ? <><Mail size={14} aria-hidden /> {profile.email}</> : 'No email recorded yet. Add one when you next speak.'}</p>
      </div>
      <div className="project-buttons">
        <Link className="button secondary" href={`${searchPath}${searchPath.includes('?') ? '&' : '?'}q=${encodeURIComponent(profile.name)}`}>
          <Search size={15} aria-hidden /> Search the Desk
        </Link>
      </div>
    </header>

    {unavailable && <p role="alert" className="notice">Some customer records could not be loaded. Try refreshing the page.</p>}
    {emailNotice && emailNotices[emailNotice] && <p className="notice" role={emailNotice === 'reply-queued' ? 'status' : 'alert'}>
      {emailNotices[emailNotice]}
    </p>}

    {unavailable ? <div className="customer-next" data-tone="review">
      <span className="customer-next-icon"><CircleAlert size={18} aria-hidden /></span>
      <span className="customer-next-copy"><small>Next best action</small><strong>Next best action is unavailable.</strong>
        <span>Some customer records could not be loaded. Refresh to try again.</span></span>
    </div> : profile.nextStep ? <Link className="customer-next" href={profile.nextStep.href} data-tone={profile.nextStep.tone}>
      <span className="customer-next-icon"><ArrowRight size={18} aria-hidden /></span>
      <span className="customer-next-copy">
        <small>Next best action</small>
        <strong>{profile.nextStep.label}</strong>
        <span>{profile.nextStep.detail}</span>
      </span>
      <span className="customer-next-go">Open <ArrowRight size={15} aria-hidden /></span>
    </Link> : <div className="customer-next" data-tone="clear">
      <span className="customer-next-icon"><Sparkles size={18} aria-hidden /></span>
      <span className="customer-next-copy"><small>Next best action</small><strong>Nothing is waiting.</strong>
        <span>This customer is up to date. A check-in will appear here when it is due.</span></span>
    </div>}

    {!unavailable && <dl className="growth-figures customer-figures">
      <div className="growth-figure"><dt>Enquiries</dt><dd>{profile.enquiries.length}</dd><small>From the website</small></div>
      <div className="growth-figure"><dt>Projects</dt><dd>{profile.projects.length}</dd><small>{activeProjects.length} still open</small></div>
      <div className="growth-figure" data-tone={waiting.length ? 'lost' : undefined}><dt>Questions waiting</dt><dd>{waiting.length}</dd><small>{waiting.length ? 'Needs your answer' : 'All answered'}</small></div>
      <div className="growth-figure" data-tone={due.length ? 'lost' : 'won'}><dt>Follow-ups due</dt><dd>{due.length}</dd><small>{due.length ? 'Contact them today' : 'Nothing due today'}</small></div>
      <div className="growth-figure"><dt>Leads</dt><dd>{openLeads.length}</dd><small>{recentWins.length ? `${recentWins.length} won` : 'No wins yet'}</small></div>
    </dl>}

    <section className="panel email-thread-panel" id="email-thread" aria-labelledby="email-thread-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Client email</p><h2 id="email-thread-title">One conversation</h2></div>
        {!unavailable && <span className="status">{profile.emails.length} {profile.emails.length === 1 ? 'message' : 'messages'}</span>}
      </div>
      {profile.emails.length ? <ol className="email-thread">
        {profile.emails.map((message) => <li className="email-message" data-direction={message.direction} key={message.id}>
          <div className="email-message-top">
            <span className="customer-kind">{message.direction === 'in' ? 'From client' : 'From studio'}</span>
            <time dateTime={message.at || undefined}>{dateText(message.at)}</time>
          </div>
          <strong>{message.subject}</strong>
          <details><summary>Read the message</summary><p>{message.body}</p></details>
          <small className="muted">{emailState(message)}</small>
        </li>)}
      </ol> : <p className="customer-hint">{unavailable ? 'Emails could not be loaded. Refresh to try again.' : 'No emails yet. Inbound client replies and replies queued here appear in this thread.'}</p>}
      {profile.email && <form action={replyToCustomer} className="email-reply stack">
        <input type="hidden" name="email" value={profile.email} />
        <input type="hidden" name="name" value={profile.name} />
        <input type="hidden" name="parent" value={latestInbound?.message_id ?? ''} />
        <input type="hidden" name="references" value={latestInbound?.references ?? ''} />
        <label>Subject<input name="subject" defaultValue={defaultSubject} maxLength={160} required /></label>
        <label>Reply<textarea name="body" rows={5} maxLength={8000} required placeholder="Write the reply to the client." /></label>
        <label className="checkbox"><input type="checkbox" name="confirmed" value="yes" required /> I checked the recipient, subject and message. The worker will send this approved reply.</label>
        <button className="button"><Send size={15} aria-hidden /> Queue reply</button>
        <p className="customer-hint">The reply joins the approved email queue. Delivery and bounce events appear above.</p>
      </form>}
    </section>

    <div className="customer-layout">
      <section className="panel customer-timeline-panel" aria-labelledby="customer-timeline-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Everything in one place</p><h2 id="customer-timeline-title">The story so far</h2></div>
          {!unavailable && <span className="status">{profile.timeline.length} {profile.timeline.length === 1 ? 'record' : 'records'}</span>}
        </div>
        {hasAny ? <ol className="customer-timeline">
          {profile.timeline.map((item) => <li className="customer-item" data-kind={item.kind} key={item.id}>
            <span className="customer-dot">{itemIcon(item)}</span>
            <div className="customer-item-body">
              <div className="customer-item-top">
                <span className="customer-kind">{kindLabels[item.kind]}</span>
                <time dateTime={item.at || undefined}>{dateText(item.at)}</time>
              </div>
              <Link href={item.href}>{item.title}</Link>
              <p>{item.detail}</p>
            </div>
          </li>)}
        </ol> : unavailable ? <div className="customer-empty customer-empty-inline">
          <span className="customer-empty-icon"><CircleAlert size={20} aria-hidden /></span>
          <div><h3>Records could not be loaded.</h3>
            <p>Some customer records could not be loaded. Refresh to try again.</p></div>
        </div> : <div className="customer-empty customer-empty-inline">
          <span className="customer-empty-icon"><Inbox size={20} aria-hidden /></span>
          <div><h3>No records for this customer yet.</h3>
            <p>When an enquiry, question, project or lead arrives, it will appear here.</p></div>
        </div>}
      </section>

      <aside className="customer-aside">
        <section className="panel" aria-labelledby="customer-contact-title">
          <div className="panel-heading"><div><p className="eyebrow">Contact</p><h2 id="customer-contact-title">How to reach them</h2></div><Mail size={18} aria-hidden /></div>
          <div className="project-card-body customer-contact">
            <strong>{profile.name}</strong>
            {profile.email ? <a className="text-link" href={`mailto:${profile.email}`}><Mail size={14} aria-hidden /> {profile.email}</a>
              : <p className="muted">No email recorded. Add it to the enquiry or follow-up when you have it.</p>}
            <p className="customer-hint">Emails and notes stay private to the studio.</p>
          </div>
        </section>

        <section className="panel" aria-labelledby="customer-work-title">
          <div className="panel-heading"><div><p className="eyebrow">Open work</p><h2 id="customer-work-title">In play</h2></div><BriefcaseBusiness size={18} aria-hidden /></div>
          <div className="project-card-body">
            {openLeads.length || activeProjects.length ? <ul className="customer-list">
              {openLeads.map((lead) => <li key={lead.id}>
                <Link href="/growth#pipeline"><strong>{lead.name}</strong></Link>
                <span>{lead.stage === 'new' ? 'New lead' : lead.stage === 'scoping' ? 'Scoping' : 'Proposal sent'} · {formatPounds(lead.value_pence)}</span>
                <small>{lead.next_step || 'Decide the next step.'}{lead.next_on ? ` · ${dateText(lead.next_on)}` : ''}</small>
              </li>)}
              {activeProjects.map((project) => <li key={project.id}>
                <Link href={`/projects/${project.id}`}><strong>{project.title}</strong></Link>
                <span>{project.project_type} · {stages[project.current_stage]?.[0] ?? 'In progress'}</span>
                <small>{project.status === 'paused' ? 'Paused' : 'Active project'}</small>
              </li>)}
            </ul> : <p className="customer-hint">{unavailable ? 'Open work could not be loaded. Refresh to try again.' : 'No open project or lead. The next enquiry can start here.'}</p>}
          </div>
        </section>

        <section className="panel" aria-labelledby="customer-waiting-title">
          <div className="panel-heading"><div><p className="eyebrow">Needs you</p><h2 id="customer-waiting-title">Waiting on you</h2></div><Send size={18} aria-hidden /></div>
          <div className="project-card-body">
            {waiting.length || due.length ? <ul className="customer-list">
              {waiting.map((question) => <li key={question.id}>
                <Link href="/questions#waiting"><strong>{question.question}</strong></Link>
                <span>{questionCategories[question.category]} · {questionStatuses[question.status]}</span>
              </li>)}
              {due.map((item) => <li key={item.id}>
                <Link href="/follow-ups#due"><strong>{followupReasons[item.reason]}</strong></Link>
                <span>{followupDueText(item.due_on, today)}</span>
                <small>{item.detail}</small>
              </li>)}
            </ul> : <p className="customer-hint">{unavailable ? 'Questions and follow-ups could not be loaded. Refresh to try again.' : 'No question or follow-up is waiting. Good work.'}</p>}
          </div>
        </section>
      </aside>
    </div>

    <p className="customer-footnote">This page brings existing records together. It does not change them. Open a record to edit it.</p>
  </>;
}
