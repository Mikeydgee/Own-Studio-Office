'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  useActionState, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode
} from 'react';
import {
  ArrowRight, BriefcaseBusiness, Clock3, Inbox, Mail, MessageCircleQuestion, PenLine, Plus, RefreshCw, Search,
  Send, Sparkles, TrendingUp, X
} from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { followupDueText, followupReasons, type FollowupReason } from '../../lib/followups';
import { formatPounds, isOpenStage } from '../../lib/growth';
import { stages } from '../../lib/project';
import {
  questionCategories, questionSources, questionStatuses, type QuestionSource
} from '../../lib/questions';
import {
  customerReplyParent, customerReplySubject, daysWaiting, waitingText,
  type CustomerCandidate, type CustomerEmail, type CustomerProfile, type CustomerTimelineItem
} from '../../lib/customer';
import { quickAdd, type QuickAddState } from '../quick-add/actions';
import { addCustomerQuestion, replyToCustomer, type CustomerQuestionState, type ReplyState } from './actions';
import styles from './customers.module.css';

export type CustomerSourceKey = 'enquiries' | 'projects' | 'questions' | 'followups' | 'leads' | 'emails' | 'notes';
export type CustomerSourceErrors = Partial<Record<CustomerSourceKey, boolean>>;

const sourceLabels: Record<CustomerSourceKey, string> = {
  enquiries: 'enquiries',
  projects: 'projects',
  questions: 'questions',
  followups: 'follow-ups',
  leads: 'leads',
  emails: 'emails',
  notes: 'notes'
};

const kindLabels = {
  enquiry: 'Enquiry',
  project: 'Project',
  question: 'Question',
  'follow-up': 'Follow-up',
  lead: 'Lead',
  email: 'Email',
  note: 'Note'
} as const;

const kindIcons = {
  enquiry: Inbox,
  project: BriefcaseBusiness,
  question: MessageCircleQuestion,
  'follow-up': Send,
  lead: TrendingUp,
  email: Mail,
  note: Inbox
} as const;

const emailNotices: Record<string, { text: string; error?: boolean }> = {
  'reply-queued': { text: 'Reply added to the approved email queue. The worker sends it on its next run.' },
  'reply-confirm': { text: 'Confirm that you checked this reply before it can be queued.', error: true },
  'reply-invalid': { text: 'Keep the subject under 160 characters and the message under 8,000 characters.', error: true },
  'reply-address': { text: 'The customer has no valid email address.', error: true },
  'reply-failed': { text: 'The reply could not be queued. Check the approved email queue and try again.', error: true }
};

const waitingLabels = { you: 'Waiting on you', client: 'Waiting on the client', studio: 'Waiting on the studio', none: 'No one is blocked' } as const;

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

const timeZone = 'Europe/London';

const dateText = (value: string) => {
  if (!value) return 'No date';
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(date);
};

const dateTimeText = (value: string) => {
  if (!value) return 'No date';
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone
  }).format(date);
};

const messagePreview = (body: string, max = 170) => {
  const clean = (body ?? '').replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

const itemIcon = (item: CustomerTimelineItem) => {
  const Icon = kindIcons[item.kind];
  return <Icon size={15} strokeWidth={1.6} aria-hidden />;
};

const splitAction = (action: string) => {
  const [path, query = ''] = action.split('?');
  return { path: path || '/customers', extras: [...new URLSearchParams(query)] };
};

function candidateSummary(candidate: CustomerCandidate) {
  const parts = [
    candidate.enquiries ? `${candidate.enquiries} ${candidate.enquiries === 1 ? 'enquiry' : 'enquiries'}` : '',
    candidate.projects ? `${candidate.projects} ${candidate.projects === 1 ? 'project' : 'projects'}` : '',
    candidate.questions ? `${candidate.questions} ${candidate.questions === 1 ? 'question' : 'questions'}` : '',
    candidate.followups ? `${candidate.followups} ${candidate.followups === 1 ? 'follow-up' : 'follow-ups'}` : '',
    candidate.leads ? `${candidate.leads} ${candidate.leads === 1 ? 'lead' : 'leads'}` : ''
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No linked records yet';
}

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

export function CustomerSearchForm({ query = '', action = '/customers', autoFocus = false }: {
  query?: string; action?: string; autoFocus?: boolean;
}) {
  const { path, extras } = splitAction(action);
  return <form action={path} method="get" role="search" aria-label="Find a customer by name or email" className={styles.lookupBar}>
    {extras.map(([key, value]) => <input type="hidden" name={key} value={value} key={key} />)}
    <label>Find a customer by name or email
      <input type="search" name="q" defaultValue={query} maxLength={254} autoComplete="off" autoFocus={autoFocus}
        placeholder="Alex Sample or alex@example.com" />
    </label>
    <button className="button"><Search size={15} aria-hidden /> Find customer</button>
  </form>;
}

export function CustomerSearchResults({ query, candidates, failed, lookupPath = '/customers', failedSources = [] }: {
  query: string; candidates: CustomerCandidate[]; failed?: boolean; lookupPath?: string; failedSources?: string[];
}) {
  return <section className="panel customer-lookup" id="find-customer" aria-labelledby="customer-search-title">
    <div className="panel-heading">
      <div>
        <p className="eyebrow">Find a customer</p>
        <h2 id="customer-search-title">Results for “{query}”</h2>
      </div>
      <span className="status" data-status={failed ? 'failed' : candidates.length ? 'done' : 'queued'}>
        {failed ? 'Incomplete' : `${candidates.length} ${candidates.length === 1 ? 'person' : 'people'}`}
      </span>
    </div>
    <div className="project-card-body">
      <CustomerSearchForm query={query} action={lookupPath} />
      {failed && <p role="alert" className="notice">
        Some customer records could not be loaded{failedSources.length ? ` (${failedSources.join(', ')})` : ''}, so these results may be incomplete.
        Refresh to try again.
      </p>}
      {candidates.length > 1 && <p className="customer-hint">
        Several people match “{query}”. Choose the right person by email before opening the record.
      </p>}
      {candidates.length > 0 ? <ul className={styles.searchList}>
        {candidates.map((candidate) => <li key={candidate.href} className={styles.searchItem}>
          <div className={styles.searchItemMain}>
            <strong>{candidate.name}</strong>
            <span>{candidate.email ?? 'No email recorded'}</span>
            <small>{candidateSummary(candidate)}{candidate.lastAt ? ` · Last record ${dateText(candidate.lastAt)}` : ''}</small>
          </div>
          <Link className="button secondary" href={candidate.href}>Open customer record</Link>
        </li>)}
      </ul> : !failed ? <div className="customer-empty customer-empty-inline">
        <span className="customer-empty-icon"><Search size={20} aria-hidden /></span>
        <div>
          <h3>No customer matches “{query}”.</h3>
          <p>Check the spelling or try the email address instead. You can also clear the search and add a client.</p>
          <div className={styles.hintActions}>
            <Link className="button secondary" href={lookupPath}>Clear search</Link>
            <Link className="text-link" href="/customers/client/new">Add client</Link>
          </div>
        </div>
      </div> : <p className="customer-hint">Refresh the page to try the search again.</p>}
    </div>
  </section>;
}

export function CustomerChooser({ name, candidates, lookupPath = '/customers', tabs = false }: {
  name: string; candidates: CustomerCandidate[]; lookupPath?: string; tabs?: boolean;
}) {
  return <>
    <header className="page-heading customer-head">
      <div>
        <Link className="text-link customer-back" href={lookupPath}><Search size={14} aria-hidden /> Back to Clients</Link>
        <p className="eyebrow">Customer record</p>
        <h1>{name}<span className="period" aria-hidden="true" /></h1>
        <p>Several people share this name. Choose the right person by email so their records stay separate.</p>
      </div>
    </header>
    {tabs && <SectionTabs section="clients" active="clients" owner />}
    <section className="panel customer-lookup" id="find-customer" aria-labelledby="customer-chooser-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Choose the right person</p>
          <h2 id="customer-chooser-title">{candidates.length} people match “{name}”</h2>
        </div>
        <span className="status">{candidates.length} matches</span>
      </div>
      <div className="project-card-body">
        <CustomerSearchForm action={lookupPath} />
        <div className={styles.chooserGrid}>
          {candidates.map((candidate) => <article className={styles.chooserCard} key={candidate.href}>
            <div>
              <strong>{candidate.email ?? candidate.name}</strong>
              <p>{candidate.email ? candidate.name : 'No email recorded'}</p>
              <p>{candidateSummary(candidate)}</p>
            </div>
            <Link className="button secondary" href={candidate.href}>
              Open {candidate.email ?? 'name-only record'} <ArrowRight size={14} aria-hidden />
            </Link>
          </article>)}
        </div>
        <p className="customer-hint">
          Records without an email stay with the name. Search by email to choose one person directly, or open a candidate to see their records.
        </p>
      </div>
    </section>
  </>;
}

export function CustomerLookup({ name = '', email = '', action = '/customers', tabs = false }: {
  name?: string; email?: string; action?: string; tabs?: boolean;
}) {
  return <>
    <header className="page-heading customer-head">
      <div>
        <p className="eyebrow">Customer record</p>
        <h1>Customer<span className="period" aria-hidden="true" /></h1>
        <p>One place for every message, project and note about a customer. Start with a name or an email.</p>
      </div>
    </header>
    {tabs && <SectionTabs section="clients" active="clients" owner />}
    <section className="panel customer-lookup" id="find-customer">
      <div className="panel-heading">
        <div><p className="eyebrow">Find a customer</p><h2>Who do you want to look at?</h2></div>
        <Search size={19} strokeWidth={1.5} aria-hidden />
      </div>
      <div className="project-card-body">
        <CustomerSearchForm action={action} />
        <p className="customer-hint">Search by name or email. If you know the email, use it. That finds every message, even when the name is written in a different way.</p>
      </div>
    </section>
    <section className="panel customer-empty">
      <span className="customer-empty-icon"><Sparkles size={20} aria-hidden /></span>
      <div><h2>No customer chosen yet.</h2><p>Search for a name above, or open a customer from Follow-ups, Questions or Growth.</p></div>
    </section>
  </>;
}

const panelKeys = ['reply', 'message', 'quick'] as const;
type Panel = typeof panelKeys[number];
const quickActions = ['followup', 'task', 'note', 'question'] as const;
type QuickAction = typeof quickActions[number];
const quickLabels: Record<QuickAction, string> = {
  followup: 'Follow-up', task: 'Task', note: 'Note', question: 'Question'
};

function panelOf(value: string | null): Panel | null {
  return (panelKeys as readonly string[]).includes(value ?? '') ? value as Panel : null;
}

function quickActionOf(value: string | null): QuickAction {
  return (quickActions as readonly string[]).includes(value ?? '') ? value as QuickAction : 'followup';
}

function Dialog({ eyebrow, title, titleId, onClose, wide, children }: {
  eyebrow: string; title: string; titleId: string; onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);
  return <dialog ref={ref} className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialogSheet}>
      <header className={styles.dialogHead}>
        <div><p className="eyebrow">{eyebrow}</p><h2 id={titleId}>{title}</h2></div>
        <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Close dialog"><X size={18} aria-hidden /></button>
      </header>
      <div className={styles.dialogBody}>{children}</div>
    </div>
  </dialog>;
}

function ReplyDialog({ profile, emailReady, emailIssue, sourceMessage, onClose }: {
  profile: CustomerProfile; emailReady: boolean; emailIssue?: string | null;
  sourceMessage?: CustomerEmail | null; onClose: () => void;
}) {
  const [state, action, pending] = useActionState(replyToCustomer, {} as ReplyState);
  const defaults = customerReplyParent(profile.emails);
  const recipient = (profile.email ?? '').toLowerCase();
  const parent = sourceMessage?.message_id ?? defaults.parent;
  const references = sourceMessage?.references ?? defaults.references;
  const sourceSubject = sourceMessage?.subject?.trim();
  const defaultSubject = sourceMessage && sourceSubject
    ? (sourceSubject.toLowerCase().startsWith('re:') ? sourceSubject : `Re: ${sourceSubject}`).slice(0, 160)
    : customerReplySubject(profile.emails);
  const [subject, setSubject] = useState(state.values?.subject ?? defaultSubject);
  const [body, setBody] = useState(state.values?.body ?? '');
  const [confirmed, setConfirmed] = useState(false);

  const subjectError = state.field === 'subject' ? state.error : undefined;
  const bodyError = state.field === 'body' ? state.error : undefined;
  const confirmError = state.field === 'confirm' ? state.error : undefined;

  return <Dialog eyebrow={profile.name} title="Reply to client" titleId="customer-reply-title" onClose={onClose} wide>
    <form action={action} className={`stack ${styles.form}`}
      onChange={(event) => {
        const target = event.target as unknown as HTMLInputElement | HTMLTextAreaElement;
        if (target.name !== 'confirmed') setConfirmed(false);
      }}>
      <input type="hidden" name="email" value={recipient} />
      <input type="hidden" name="name" value={profile.name} />
      <input type="hidden" name="parent" value={parent} />
      <input type="hidden" name="references" value={references} />
      {!emailReady && <div className={styles.warning} role="status">
        <strong>Email sending is not configured right now.</strong>
        <span>{emailIssue ?? 'Connect email in Integrations first.'} You can still queue this exact message. It waits until email is connected, then the worker sends it.</span>
        <Link className="text-link" href="/integrations" prefetch={false}>Open Integrations <ArrowRight size={13} aria-hidden /></Link>
      </div>}
      {!recipient && <p className={styles.warning} role="alert">
        No email address is on record for {profile.name}. Close this and use Quick actions to add a follow-up with their email, or open the source enquiry.
      </p>}
      <div className="form-grid">
        <label>To<input value={recipient || 'No email on record'} readOnly aria-readonly="true" /></label>
        <label>Subject
          <input name="subject" value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={160}
            required aria-invalid={subjectError ? true : undefined} />
          {subjectError && <span className={styles.fieldError} role="alert">{subjectError}</span>}
        </label>
      </div>
      <label>Message
        <textarea name="body" rows={9} maxLength={8000} value={body} required
          onChange={(event) => setBody(event.target.value)} aria-invalid={bodyError ? true : undefined}
          placeholder={`Write the reply to ${profile.name}.`} />
        {bodyError && <span className={styles.fieldError} role="alert">{bodyError}</span>}
      </label>

      <div className={styles.exactBox} aria-label="Exact message preview">
        <h3>Exactly what will be queued</h3>
        <dl className="stack">
          <div className={styles.exactRow}><dt>To</dt><dd>{recipient || 'No email on record'}</dd></div>
          <div className={styles.exactRow}><dt>Subject</dt><dd>{subject.trim() || 'No subject yet'}</dd></div>
          <div className={styles.exactRow}><dt>Message</dt><dd className={styles.exactBody}>{body.trim() || 'No message yet'}</dd></div>
        </dl>
      </div>

      {state.error && !subjectError && !bodyError && !confirmError && <p className={styles.formError} role="alert">{state.error}</p>}
      <p className={styles.ruleNote}>
        This becomes one review task and one approved row in the email queue. Nothing sends directly. The normal worker sends it on its next run.
        {parent ? ' The reply is threaded to the client’s last message.' : ''}
      </p>
      <label className="checkbox">
        <input name="confirmed" type="checkbox" value="yes" required checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)} aria-invalid={confirmError ? true : undefined} />
        I approve this exact recipient, subject and message.
      </label>
      {confirmError && <span className={styles.fieldError} role="alert">{confirmError}</span>}
      <div className={styles.formActions}>
        <button className="button" disabled={pending || !recipient}>
          <Send size={15} aria-hidden /> {pending ? 'Queueing…' : 'Queue approved reply'}
        </button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
        <small className={styles.ruleNote}>You can check delivery in the thread and in Integrations after queueing.</small>
      </div>
    </form>
  </Dialog>;
}

function MessageDialog({ profile, message, onClose, onReply }: {
  profile: CustomerProfile; message: CustomerEmail; onClose: () => void; onReply: () => void;
}) {
  return <Dialog eyebrow={profile.name} title={message.direction === 'in' ? 'Message from the client' : 'Message from the studio'}
    titleId="customer-message-title" onClose={onClose} wide>
    <article className={styles.messageCard}>
      <h3>{message.subject}</h3>
      <p className={styles.messageMeta}>
        <strong>{message.direction === 'in' ? 'From client' : 'From studio'}</strong>
        <span>{message.email}</span>
        <time dateTime={message.at || undefined}>{dateTimeText(message.at)}</time>
        <span>{emailState(message)}</span>
      </p>
      <p className={styles.messageBody}>{message.body || 'No message text was recorded.'}</p>
    </article>
    {message.direction === 'out' && message.task_id && <p>
      <Link className={`text-link ${styles.taskLink}`} href={`/?task=${encodeURIComponent(message.task_id)}#review`}>
        Open the review task in Today <ArrowRight size={13} aria-hidden />
      </Link>
    </p>}
    {message.direction === 'in' && message.message_id && <p className={styles.ruleNote}>
      Replying threads to this message (Message-ID on record).
    </p>}
    <div className={styles.formActions}>
      {message.direction === 'in' && profile.email && <button type="button" className="button" onClick={onReply}>
        <PenLine size={14} aria-hidden /> Reply to this message
      </button>}
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </Dialog>;
}

function QuickSuccess({ title, children, links }: { title: string; children: ReactNode; links?: ReactNode }) {
  return <div className={styles.quickResult} role="status">
    <strong>{title}</strong>
    <span>{children}</span>
    {links && <div className={styles.formActions}>{links}</div>}
  </div>;
}

function QuickFollowupForm({ profile, today }: { profile: CustomerProfile; today: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(quickAdd, {} as QuickAddState);
  const [reason, setReason] = useState<FollowupReason>('reply');
  const [email, setEmail] = useState(profile.email ?? '');
  const [detail, setDetail] = useState('');
  const [dueOn, setDueOn] = useState(today);

  useEffect(() => {
    if (state.ok === 'followup') router.refresh();
  }, [state.ok, router]);

  if (state.ok === 'followup') {
    return <QuickSuccess title="Follow-up added to Follow-ups and the timeline."
      links={<Link className="button secondary" href="/follow-ups#due">Open Follow-ups <ArrowRight size={13} aria-hidden /></Link>}>
      It is due {dateText(dueOn)} and stays on this customer record.
    </QuickSuccess>;
  }

  return <form action={action} className={`stack ${styles.form}`}>
    <input type="hidden" name="kind" value="followup" />
    <input type="hidden" name="customer_name" value={profile.name} />
    <p className={styles.ruleNote}>Adds a follow-up for <strong>{profile.name}</strong>{profile.email ? ` (${profile.email})` : ''} so they appear on Follow-ups and the timeline.</p>
    {!profile.email && <label>Customer email (optional)
      <input name="customer_email" type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="alex@example.com" />
    </label>}
    {profile.email && <input type="hidden" name="customer_email" value={profile.email} />}
    <div className="form-grid">
      <label>Why now
        <select name="reason" value={reason} onChange={(event) => setReason(event.target.value as FollowupReason)}>
          {(Object.keys(followupReasons) as FollowupReason[]).map((key) => <option key={key} value={key}>{followupReasons[key]}</option>)}
        </select>
      </label>
      <label>Due date
        <input name="due_on" type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} required />
      </label>
    </div>
    <label>What is it about?
      <textarea name="detail" rows={3} maxLength={500} value={detail} onChange={(event) => setDetail(event.target.value)} required
        placeholder="Short note on why you are getting in touch." />
    </label>
    {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}><Plus size={15} aria-hidden /> {pending ? 'Adding…' : 'Add follow-up'}</button>
    </div>
  </form>;
}

function QuickTaskForm({ profile, today }: { profile: CustomerProfile; today: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(quickAdd, {} as QuickAddState);
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [dueOn, setDueOn] = useState(today);

  useEffect(() => {
    if (state.ok === 'task') router.refresh();
  }, [state.ok, router]);

  if (state.ok === 'task') {
    return <QuickSuccess title="Task added to Today."
      links={<Link className="button secondary" href="/?new=1#new-task">Open Today <ArrowRight size={13} aria-hidden /></Link>}>
      The task is due {dateText(dueOn)} and names {profile.name} in the detail.
    </QuickSuccess>;
  }

  return <form action={action} className={`stack ${styles.form}`}>
    <input type="hidden" name="kind" value="task" />
    <p className={styles.ruleNote}>Adds a studio task for <strong>{profile.name}</strong>. It appears on Today straight away.</p>
    <label>Task
      <input name="title" maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} required
        placeholder={`Call ${profile.name}`} />
    </label>
    <label>Detail (optional)
      <textarea name="detail" rows={3} maxLength={2000} value={detail} onChange={(event) => setDetail(event.target.value)}
        placeholder={`${profile.name}${profile.email ? ` · ${profile.email}` : ''}`} />
    </label>
    <label>Due date
      <input name="due_on" type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} required />
    </label>
    {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}><Plus size={15} aria-hidden /> {pending ? 'Adding…' : 'Add task'}</button>
    </div>
  </form>;
}

function QuickNoteForm({ profile }: { profile: CustomerProfile }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(quickAdd, {} as QuickAddState);
  const [body, setBody] = useState('');

  useEffect(() => {
    if (state.ok === 'note') router.refresh();
  }, [state.ok, router]);

  if (state.ok === 'note') {
    return <QuickSuccess title="Note saved.">It appears on the customer timeline and in search.</QuickSuccess>;
  }

  return <form action={action} className={`stack ${styles.form}`}>
    <input type="hidden" name="kind" value="note" />
    <input type="hidden" name="customer_name" value={profile.name} />
    <input type="hidden" name="customer_email" value={profile.email ?? ''} />
    <input type="hidden" name="project" value={profile.projects[0]?.id ?? ''} />
    <p className={styles.ruleNote}>Saves a private studio note for <strong>{profile.name}</strong>. Notes stay inside the studio.</p>
    <label>Note
      <textarea name="body" rows={4} maxLength={2000} value={body} onChange={(event) => setBody(event.target.value)} required
        placeholder="What should the studio remember?" />
    </label>
    {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}><Plus size={15} aria-hidden /> {pending ? 'Saving…' : 'Save note'}</button>
    </div>
  </form>;
}

function QuickQuestionForm({ profile }: { profile: CustomerProfile }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(addCustomerQuestion, {} as CustomerQuestionState);
  const [question, setQuestion] = useState('');
  const [source, setSource] = useState<QuestionSource>('email');

  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state.ok, router]);

  if (state.ok) {
    return <QuickSuccess title="Question added to the waiting list."
      links={<Link className="button secondary" href="/questions#waiting">Open Questions <ArrowRight size={13} aria-hidden /></Link>}>
      It was added for {profile.name}{profile.email ? ` (${profile.email}, kept private)` : ''}. Answer and publish it from Questions.
    </QuickSuccess>;
  }

  return <form action={action} className={`stack ${styles.form}`}>
    <input type="hidden" name="name" value={profile.name} />
    <input type="hidden" name="email" value={profile.email ?? ''} />
    <p className={styles.ruleNote}>Adds a question from <strong>{profile.name}</strong> to the waiting list. The customer’s email stays private and is never shown on public answers.</p>
    <label>What did they ask?
      <textarea name="question" rows={4} maxLength={1000} value={question} onChange={(event) => setQuestion(event.target.value)} required
        aria-invalid={state.field === 'question' ? true : undefined} placeholder="Do you charge for the first consultation?" />
      {state.field === 'question' && state.error && <span className={styles.fieldError} role="alert">{state.error}</span>}
    </label>
    <label>How it came in
      <select name="source" value={source} onChange={(event) => setSource(event.target.value as QuestionSource)}>
        {(Object.keys(questionSources) as QuestionSource[]).map((key) => <option key={key} value={key}>{questionSources[key]}</option>)}
      </select>
    </label>
    {state.error && state.field !== 'question' && <p className={styles.formError} role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}><Plus size={15} aria-hidden /> {pending ? 'Adding…' : 'Add question'}</button>
    </div>
  </form>;
}

function QuickDialog({ profile, today, action, onSwitch, onClose }: {
  profile: CustomerProfile; today: string; action: QuickAction;
  onSwitch: (action: QuickAction) => void; onClose: () => void;
}) {
  return <Dialog eyebrow={profile.name} title="Quick actions" titleId="customer-quick-title" onClose={onClose} wide>
    <div className={styles.quickTabs} role="tablist" aria-label="What to add for this customer">
      {quickActions.map((key) => <button key={key} type="button" role="tab" aria-selected={action === key}
        data-active={action === key ? 'true' : undefined} className={styles.quickTab} onClick={() => onSwitch(key)}>
        {quickLabels[key]}
      </button>)}
    </div>
    {action === 'followup' && <QuickFollowupForm key="followup" profile={profile} today={today} />}
    {action === 'task' && <QuickTaskForm key="task" profile={profile} today={today} />}
    {action === 'note' && <QuickNoteForm key="note" profile={profile} />}
    {action === 'question' && <QuickQuestionForm key="question" profile={profile} />}
    <div className={styles.formActions}>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </Dialog>;
}

export function CustomerView({ profile, today, unavailable, emailNotice, searchPath = '/search', lookupPath = '/customers', tabs = false,
  emailReady = true, emailIssue, sourceErrors, replyTaskId }: {
  profile: CustomerProfile; today: string; unavailable?: boolean; emailNotice?: string;
  searchPath?: string; lookupPath?: string; tabs?: boolean;
  emailReady?: boolean; emailIssue?: string | null; sourceErrors?: CustomerSourceErrors; replyTaskId?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramPanel = panelOf(searchParams.get('panel'));
  const paramMessage = searchParams.get('message');
  const paramAction = quickActionOf(searchParams.get('action'));
  const [openState, setOpenState] = useState<{ panel: Panel | null; messageId: string | null; action: QuickAction }>(
    () => ({ panel: paramPanel, messageId: paramMessage, action: paramAction })
  );
  const triggerRef = useRef<HTMLElement | null>(null);
  const pushedRef = useRef(false);

  // Keep dialogs in step with Back/Forward, shared links and server redirects.
  useEffect(() => {
    const sync = () => {
      const url = new URL(window.location.href);
      setOpenState({
        panel: panelOf(url.searchParams.get('panel')),
        messageId: url.searchParams.get('message'),
        action: quickActionOf(url.searchParams.get('action'))
      });
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    setOpenState((current) => current.panel === paramPanel && current.messageId === paramMessage && current.action === paramAction
      ? current : { panel: paramPanel, messageId: paramMessage, action: paramAction });
  }, [paramPanel, paramMessage, paramAction]);

  const writeUrl = (panel: Panel | null, extras: { messageId?: string | null; action?: QuickAction } = {}, mode: 'push' | 'replace') => {
    const url = new URL(window.location.href);
    if (panel) url.searchParams.set('panel', panel); else url.searchParams.delete('panel');
    if (panel === 'message' && extras.messageId) url.searchParams.set('message', extras.messageId);
    else if (panel === 'reply' && extras.messageId) url.searchParams.set('message', extras.messageId);
    else url.searchParams.delete('message');
    if (panel === 'quick') url.searchParams.set('action', extras.action ?? 'followup'); else url.searchParams.delete('action');
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (mode === 'push') window.history.pushState({ customerDialog: true }, '', next);
    else window.history.replaceState({ ...(window.history.state ?? {}), customerDialog: Boolean(panel) }, '', next);
  };

  const openPanel = (panel: Panel, extras: { messageId?: string | null; action?: QuickAction } = {}, trigger?: HTMLElement | null) => {
    if (trigger) triggerRef.current = trigger;
    pushedRef.current = true;
    writeUrl(panel, extras, 'push');
    setOpenState({ panel, messageId: extras.messageId ?? null, action: extras.action ?? quickActionOf(searchParams.get('action')) });
  };

  const switchQuick = (action: QuickAction) => {
    writeUrl('quick', { action }, 'replace');
    setOpenState({ panel: 'quick', messageId: null, action });
  };

  const closeDialog = (fallbackId: string) => {
    const closeByBack = pushedRef.current && Boolean(window.history.state?.customerDialog);
    pushedRef.current = false;
    setOpenState({ panel: null, messageId: null, action: 'followup' });
    if (closeByBack) window.history.back();
    else writeUrl(null, {}, 'replace');
    const target = triggerRef.current;
    triggerRef.current = null;
    window.setTimeout(() => {
      if (target && document.contains(target)) target.focus();
      else document.getElementById(fallbackId)?.focus();
    }, 0);
  };

  const errors = sourceErrors ?? {};
  const anyError = Boolean(unavailable) || Object.values(errors).some(Boolean);
  const failedSources = (Object.keys(sourceLabels) as CustomerSourceKey[]).filter((key) => errors[key]);
  const criticalError = Boolean(errors.questions || errors.followups || errors.enquiries || errors.leads || errors.projects);
  const timelineFailed = Boolean(errors.enquiries || errors.projects || errors.questions || errors.followups || errors.leads || errors.emails || errors.notes);

  const waiting = profile.questions.filter((row) => row.status === 'waiting');
  const due = profile.followups.filter((row) => row.status === 'open' && row.due_on <= today);
  const openLeads = profile.leads.filter((row) => isOpenStage(row.stage));
  const activeProjects = profile.projects.filter((row) => row.status === 'active' || row.status === 'paused');
  const recentWins = profile.leads.filter((row) => row.stage === 'won').slice(0, 3);
  const hasAny = profile.timeline.length > 0;
  const latestInbound = [...profile.emails].reverse().find((message) => message.direction === 'in');

  const notice = emailNotice && Object.hasOwn(emailNotices, emailNotice) ? emailNotices[emailNotice] : undefined;
  const quickAction = openState.action;
  const messageId = openState.messageId;
  const openMessage = openState.panel === 'message' && messageId
    ? profile.emails.find((message) => message.id === messageId) ?? null : null;
  const replySource = openState.panel === 'reply' && messageId
    ? profile.emails.find((message) => message.id === messageId && message.direction === 'in') ?? null : null;

  const dialog = openState.panel === 'reply'
    ? <ReplyDialog key={`reply-${replySource?.id ?? 'latest'}`} profile={profile}
      emailReady={emailReady} emailIssue={emailIssue} sourceMessage={replySource}
      onClose={() => closeDialog('reply-trigger')} />
    : openState.panel === 'message'
      ? openMessage
        ? <MessageDialog key={`message-${openMessage.id}`} profile={profile} message={openMessage}
          onClose={() => closeDialog(`message-${openMessage.id}`)}
          onReply={() => openPanel('reply', { messageId: openMessage.id })} />
        : <Dialog eyebrow={profile.name} title="Message not found" titleId="customer-message-missing" onClose={() => closeDialog('email-thread')}>
          <p className={styles.ruleNote}>That message is no longer in this conversation. Refresh the page to load the latest thread.</p>
          <div className={styles.formActions}>
            <button type="button" className="button secondary" onClick={() => closeDialog('email-thread')}>Close</button>
          </div>
        </Dialog>
      : openState.panel === 'quick'
        ? <QuickDialog key="quick" profile={profile} today={today} action={quickAction}
          onSwitch={switchQuick} onClose={() => closeDialog('quick-trigger')} />
        : null;

  return <>
    <header className="page-heading customer-head">
      <div>
        <Link className="text-link customer-back" href={lookupPath}><Search size={14} aria-hidden /> {lookupPath === '/customers' ? 'Back to Clients' : 'Find another customer'}</Link>
        <p className="eyebrow">Customer record</p>
        <h1 id="customer-record">{profile.name}<span className="period" aria-hidden="true" /></h1>
        <p>{profile.email ? <><Mail size={14} aria-hidden /> {profile.email}</> : 'No email recorded yet. Add one with a follow-up or task so replies can be queued.'}</p>
      </div>
      <div className={styles.headActions}>
        <button id="reply-trigger" type="button" className="button"
          onClick={(event) => openPanel('reply', {}, event.currentTarget as HTMLElement)}
          aria-haspopup="dialog" disabled={!profile.email}
          title={profile.email ? 'Write a reply to this client' : 'No email address is on record for this customer'}>
          <PenLine size={15} aria-hidden /> Reply to client
        </button>
        <button id="quick-trigger" type="button" className="button secondary"
          onClick={(event) => openPanel('quick', { action: 'followup' }, event.currentTarget as HTMLElement)}
          aria-haspopup="dialog">
          <Plus size={15} aria-hidden /> Quick actions
        </button>
        <Link className="button secondary" href={`${searchPath}${searchPath.includes('?') ? '&' : '?'}q=${encodeURIComponent(profile.name)}`}>
          <Search size={15} aria-hidden /> Search the Desk
        </Link>
      </div>
    </header>
    {tabs && <SectionTabs section="clients" active="clients" owner />}

    {anyError && <p role="alert" className="notice">
      Some customer records could not be loaded{failedSources.length ? ` (${failedSources.join(', ')})` : ''}. This record may be incomplete, so it is not a clear all-clear.
      <button type="button" className={styles.refreshButton} onClick={() => router.refresh()}>
        <RefreshCw size={13} aria-hidden /> Refresh
      </button>
    </p>}
    {notice && <p className={notice.error ? 'notice' : 'security-notice'} role={notice.error ? 'alert' : 'status'}>
      {notice.text}
      {emailNotice === 'reply-queued' && replyTaskId && <>
        {' '}<Link className={`text-link ${styles.taskLink}`} href={`/?task=${encodeURIComponent(replyTaskId)}#review`}>
          Open the review task in Today <ArrowRight size={13} aria-hidden />
        </Link>
      </>}
    </p>}

    {profile.nextStep ? <section className={styles.nextCard} aria-label="Next best action">
      <div className="customer-next" data-tone={profile.nextStep.tone}>
        <span className="customer-next-icon"><ArrowRight size={18} aria-hidden /></span>
        <span className="customer-next-copy">
          <small>Next best action{profile.nextStep.waitingOn ? ` · ${waitingLabels[profile.nextStep.waitingOn]}` : ''}</small>
          <strong>{profile.nextStep.label}</strong>
          <span>{profile.nextStep.detail}</span>
          {profile.nextStep.why && <p className={styles.nextWhy}><strong>Why first:</strong> {profile.nextStep.why}</p>}
          <span className={styles.nextMeta}>
            {profile.nextStep.waitingDays !== undefined && <span className={styles.nextChip}><Clock3 size={11} aria-hidden /> {waitingText(profile.nextStep.waitingDays)}</span>}
            {profile.nextStep.since && <span className={styles.nextChip}>Since {dateText(profile.nextStep.since)}</span>}
            {anyError && <span className={styles.nextChip}>Other records unavailable</span>}
          </span>
          <span className={styles.nextActions}>
            {profile.nextStep.quick === 'reply' && profile.email
              ? <button type="button" className="button" onClick={(event) => openPanel('reply', {}, event.currentTarget as HTMLElement)} aria-haspopup="dialog">
                <PenLine size={14} aria-hidden /> Write the reply
              </button>
              : null}
            <Link className="button secondary" href={profile.nextStep.href}>{profile.nextStep.quick === 'reply' && profile.email ? 'Open the source' : 'Open'} <ArrowRight size={14} aria-hidden /></Link>
          </span>
        </span>
      </div>
    </section> : criticalError
      ? <div className="customer-next" data-tone="clear" role="status">
        <span className="customer-next-icon"><RefreshCw size={18} aria-hidden /></span>
        <span className="customer-next-copy"><small>Next best action</small><strong>Some records could not be loaded.</strong>
          <span>The Desk cannot say whether anything is waiting until the failed reads work. Refresh to try again.</span>
          <span className={styles.nextActions}>
            <button type="button" className={styles.refreshButton} onClick={() => router.refresh()}><RefreshCw size={13} aria-hidden /> Refresh records</button>
          </span>
        </span>
      </div>
      : <div className="customer-next" data-tone="clear">
        <span className="customer-next-icon"><Sparkles size={18} aria-hidden /></span>
        <span className="customer-next-copy"><small>Next best action</small><strong>Nothing is waiting.</strong>
          <span>This customer is up to date. A check-in will appear here when it is due.</span></span>
      </div>}

    <dl className="growth-figures customer-figures">
      <div className="growth-figure"><dt>Enquiries</dt><dd>{errors.enquiries ? '—' : profile.enquiries.length}</dd>
        <small>{errors.enquiries ? 'Unavailable' : 'From the website'}</small></div>
      <div className="growth-figure"><dt>Projects</dt><dd>{errors.projects ? '—' : profile.projects.length}</dd>
        <small>{errors.projects ? 'Unavailable' : `${activeProjects.length} still open`}</small></div>
      <div className="growth-figure" data-tone={!errors.questions && waiting.length ? 'lost' : undefined}><dt>Questions waiting</dt>
        <dd>{errors.questions ? '—' : waiting.length}</dd>
        <small>{errors.questions ? 'Unavailable' : waiting.length ? 'Needs your answer' : 'All answered'}</small></div>
      <div className="growth-figure" data-tone={errors.followups ? undefined : due.length ? 'lost' : 'won'}><dt>Follow-ups due</dt>
        <dd>{errors.followups ? '—' : due.length}</dd>
        <small>{errors.followups ? 'Unavailable' : due.length ? 'Contact them today' : 'Nothing due today'}</small></div>
      <div className="growth-figure"><dt>Leads</dt><dd>{errors.leads ? '—' : openLeads.length}</dd>
        <small>{errors.leads ? 'Unavailable' : recentWins.length ? `${recentWins.length} won` : 'No wins yet'}</small></div>
    </dl>

    <section className="panel email-thread-panel" id="email-thread" tabIndex={-1} aria-labelledby="email-thread-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Client email</p><h2 id="email-thread-title">One conversation</h2></div>
        <div className={styles.headActions}>
          <span className="status">{errors.emails ? 'Unavailable' : `${profile.emails.length} ${profile.emails.length === 1 ? 'message' : 'messages'}`}</span>
          {profile.email && <button type="button" className="button secondary"
            onClick={(event) => openPanel('reply', {}, event.currentTarget as HTMLElement)} aria-haspopup="dialog">
            <PenLine size={14} aria-hidden /> Write a reply
          </button>}
        </div>
      </div>
      {errors.emails && <p role="alert" className={styles.threadAlert}>The conversation could not be loaded, so this list may be incomplete. Refresh to try again.</p>}
      {!errors.emails && profile.emails.length ? <ol className="email-thread">
        {profile.emails.map((message) => <li className="email-message" data-direction={message.direction} key={message.id}
          id={`message-${message.id}`} tabIndex={-1}>
          <div className="email-message-top">
            <span className="customer-kind">{message.direction === 'in' ? 'From client' : 'From studio'}</span>
            <time dateTime={message.at || undefined}>{dateText(message.at)}</time>
          </div>
          <strong>{message.subject}</strong>
          <p className={styles.messagePreview}>{message.body ? messagePreview(message.body) : 'No message text was recorded.'}</p>
          <div className={styles.messageActions}>
            <button type="button" className={styles.linkButton}
              onClick={(event: ReactMouseEvent<HTMLButtonElement>) => openPanel('message', { messageId: message.id }, event.currentTarget)}
              aria-haspopup="dialog" aria-label={`Read the full message: ${message.subject}`}>
              Read full message
            </button>
            {message.direction === 'out' && message.task_id && <Link className={`text-link ${styles.taskLink}`}
              href={`/?task=${encodeURIComponent(message.task_id)}#review`}>
              Review task in Today <ArrowRight size={12} aria-hidden />
            </Link>}
            <small className="muted">{emailState(message)}</small>
          </div>
        </li>)}
      </ol> : !errors.emails ? <p className="customer-hint">
        No emails yet. Inbound client replies and replies queued here appear in this thread.
        {!profile.email && ' Add an email with Quick actions → Follow-up so a reply can be queued.'}
      </p> : null}
      {!profile.email && <div className={styles.warning} role="status">
        <strong>No email address is on record.</strong>
        <span>Use Quick actions → Follow-up to add their email, or open the source enquiry to check the address.</span>
        <div className={styles.hintActions}>
          <button type="button" className="button secondary"
            onClick={(event) => openPanel('quick', { action: 'followup' }, event.currentTarget as HTMLElement)} aria-haspopup="dialog">
            <Plus size={14} aria-hidden /> Add follow-up with email
          </button>
        </div>
      </div>}
    </section>

    <div className="customer-layout">
      <section className="panel customer-timeline-panel" id="customer-timeline" tabIndex={-1} aria-labelledby="customer-timeline-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Everything in one place</p><h2 id="customer-timeline-title">The story so far</h2></div>
          <span className="status">{timelineFailed ? 'Incomplete' : `${profile.timeline.length} ${profile.timeline.length === 1 ? 'record' : 'records'}`}</span>
        </div>
        {timelineFailed && <p role="alert" className={styles.threadAlert}>
          Some records could not be loaded, so the timeline may be missing items. Refresh to try again.
        </p>}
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
              {item.taskHref && <div className={styles.timelineTools}>
                <Link href={item.taskHref}>Review task in Today <ArrowRight size={12} aria-hidden /></Link>
              </div>}
            </div>
          </li>)}
        </ol> : timelineFailed
          ? <p className="customer-hint">The timeline is unavailable until the failed records load. Refresh to try again.</p>
          : <div className="customer-empty customer-empty-inline">
            <span className="customer-empty-icon"><Inbox size={20} aria-hidden /></span>
            <div><h3>No records for this customer yet.</h3>
              <p>When an enquiry, question, project or lead arrives, it will appear here. Use Quick actions to add a follow-up, task, note or question now.</p></div>
          </div>}
      </section>

      <aside className="customer-aside">
        <section className="panel" aria-labelledby="customer-contact-title">
          <div className="panel-heading"><div><p className="eyebrow">Contact</p><h2 id="customer-contact-title">How to reach them</h2></div><Mail size={18} aria-hidden /></div>
          <div className="project-card-body customer-contact">
            <strong>{profile.name}</strong>
            {profile.email ? <a className="text-link" href={`mailto:${profile.email}`}><Mail size={14} aria-hidden /> {profile.email}</a>
              : <p className="muted">No email recorded. Add it in a follow-up or task so replies can be queued.</p>}
            <p className="customer-hint">Emails and notes stay private to the studio.</p>
            <div className={styles.hintActions}>
              <button type="button" className="button secondary"
                onClick={(event) => openPanel('quick', { action: 'followup' }, event.currentTarget as HTMLElement)} aria-haspopup="dialog">
                <Plus size={14} aria-hidden /> Add follow-up
              </button>
              <button type="button" className="button secondary"
                onClick={(event) => openPanel('quick', { action: 'task' }, event.currentTarget as HTMLElement)} aria-haspopup="dialog">
                <Plus size={14} aria-hidden /> Add task
              </button>
              <button type="button" className="button secondary"
                onClick={(event) => openPanel('quick', { action: 'note' }, event.currentTarget as HTMLElement)} aria-haspopup="dialog">
                <Plus size={14} aria-hidden /> Add note
              </button>
              <button type="button" className="button secondary"
                onClick={(event) => openPanel('quick', { action: 'question' }, event.currentTarget as HTMLElement)} aria-haspopup="dialog">
                <Plus size={14} aria-hidden /> Add question
              </button>
            </div>
          </div>
        </section>

        <section className="panel" aria-labelledby="customer-work-title">
          <div className="panel-heading"><div><p className="eyebrow">Open work</p><h2 id="customer-work-title">In play</h2></div><BriefcaseBusiness size={18} aria-hidden /></div>
          <div className="project-card-body">
            {(errors.leads || errors.projects) ? <p className={styles.inlineAlert} role="alert">
              Open projects and leads could not be loaded. Refresh to check whether any work is in play.
            </p> : openLeads.length || activeProjects.length ? <ul className="customer-list">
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
            {(errors.questions || errors.followups) ? <p className={styles.inlineAlert} role="alert">
              Questions and follow-ups could not be loaded. Refresh to check what is waiting on you.
            </p> : waiting.length || due.length ? <ul className="customer-list">
              {waiting.map((question) => <li key={question.id}>
                <Link href={`/questions?question=${encodeURIComponent(question.id)}#waiting`}><strong>{question.question}</strong></Link>
                <span>{questionCategories[question.category]} · {questionStatuses[question.status]} · {waitingText(daysWaiting(question.created_at, today)).toLowerCase()}</span>
              </li>)}
              {due.map((item) => <li key={item.id}>
                <Link href={`/follow-ups?followup=${encodeURIComponent(item.id)}#due`}><strong>{followupReasons[item.reason]}</strong></Link>
                <span>{followupDueText(item.due_on, today)}</span>
                <small>{item.detail}</small>
              </li>)}
            </ul> : <p className="customer-hint">{unavailable ? 'Questions and follow-ups could not be loaded. Refresh to try again.' : 'No question or follow-up is waiting. Good work.'}</p>}
          </div>
        </section>
      </aside>
    </div>

    <p className="customer-footnote">This page brings existing records together. It does not change them. Open a record to edit it, or use Quick actions to add a follow-up, task, note or question for this customer.</p>
    {dialog}
  </>;
}
