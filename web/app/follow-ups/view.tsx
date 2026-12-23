import { isEmail } from '../../lib/studio';
import { Composer } from './composer';
import { modelConfigured } from '../../lib/config';
import Link from 'next/link';
import { ArrowRight, Check, Clock3, Mail, MailCheck, Moon, Sparkles } from 'lucide-react';
import {
  dueGroups, followupBuckets, followupContactedText, followupDraft, followupDueText, followupFigures,
  followupDeliveryPending, followupMessageText, followupReasonWhy, followupReasons, followupSnoozedText, followupSourceTag,
  followupWhen, type Followup
} from '../../lib/followups';
import { promisePageSize } from '../../lib/promise-inbox';
import { customerHref } from '../../lib/customer';
import { closeFollowup, markContacted, planAftercareAction, recordReferralAction, snoozeFollowup } from './actions';

const notices: Record<string, string> = {
  contacted: 'Marked as contacted. They have left the due list and moved to Recently contacted.',
  'message-queued': 'Message added to the approved email queue. Check its progress under Delivery pending.',
  'message-failed': 'That message could not be queued. Check the email address and try again.',
  snoozed: 'Snoozed. They will come back to the due list on the date you chose.',
  closed: 'Closed. They have left the due list and will not come back.',
  invalid: 'Check the email address, subject and message. The approval box is required.',
  failed: 'That change could not be saved. Refresh and try again.',
  'aftercare-saved': 'Aftercare plan saved. One active cycle is kept per project.',
  'aftercare-failed': 'The aftercare plan could not be saved.',
  'aftercare-invalid': 'Check the project, revision and handover or completion date.',
  'referral-saved': 'Referral link recorded with permission evidence.',
  'referral-denied': 'A referral needs both contact permission and an approved policy.',
  'referral-invalid': 'Check the project, enquiry and permission reference.',
  'referral-failed': 'The referral link could not be saved.',
  'feature-off': 'That feature is not enabled for this session.',
  denied: 'Only the studio owner can approve outreach.'
};

function Notice({ notice, sample }: { notice?: string; sample?: boolean }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  return <p role="status" className="notice followup-notice">
    {notices[notice]}{sample && notice === 'message-queued' ? ' The sample workspace does not send real email.' : ''}
  </p>;
}

function Empty({ title, children }: { title: string; children: string }) {
  return <div className="followup-empty">
    <span className="followup-empty-icon"><Check size={20} aria-hidden /></span>
    <div><h3>{title}</h3><p>{children}</p></div>
  </div>;
}

function FollowupCard({ item, today, state, preview }: {
  item: Followup; today: string; state: 'due' | 'contacted' | 'snoozed' | 'upcoming' | 'closed'; preview?: boolean;
}) {
  const when = state === 'contacted' ? followupContactedText(item.last_contact_on, today)
    : state === 'snoozed' ? followupSnoozedText(item.snoozed_until, today)
      : state === 'closed' ? `Closed ${followupWhen(item.closed_on, today).toLowerCase()}`
        : followupDueText(item.due_on, today);
  const added = followupWhen(item.created_at, today);
  const addedText = added === 'Today' || added === 'Yesterday' ? added.toLowerCase() : added;
  const source = followupSourceTag(item.source);
  const why = state === 'contacted' ? 'You have been in touch. The thread stays here for reference.'
    : state === 'snoozed' ? 'Hidden until the date you chose, then it comes back to the due list.'
      : state === 'closed' ? 'This thread is finished. It stays here for your records.'
        : followupReasonWhy[item.reason];
  const draft = followupDraft(item);
  const message = followupMessageText(item);
  const canCompose = (state === 'due' || state === 'snoozed') && !followupDeliveryPending(item);
  return <article className="followup-card" data-state={state}>
    <div className="followup-body">
      <div className="followup-tags">
        <span className="followup-reason">{followupReasons[item.reason]}</span>
        <span className="followup-when"><Clock3 size={12} aria-hidden /> {when}</span>
      </div>
      {source && <p className="followup-source">{source}</p>}
      <h3><Link className="customer-link" href={customerHref(item.customer_name, item.customer_email, preview)}>{item.customer_name}</Link></h3>
      <p className="followup-detail">{item.detail}</p>
      <p className="followup-why"><Sparkles size={13} aria-hidden /> {why}</p>
      <div className="followup-meta">
        <span>Added {addedText}</span>
        {item.customer_email && isEmail(item.customer_email) && <a href={`mailto:${encodeURIComponent(item.customer_email).replace('%40', '@')}`}><Mail size={12} aria-hidden /> {item.customer_email}</a>}
      </div>
      {message && <p className="followup-message-state" data-state={item.message_status ?? 'none'}>
        <Mail size={13} aria-hidden /> {message}
      </p>}
      {canCompose && <details className="followup-compose">
        <summary><Mail size={14} aria-hidden /> Write a message</summary>
        <p className="followup-compose-note">A suggested draft is ready. Change any words you need. The customer gets exactly what you approve.</p>
        <Composer id={item.id} email={item.customer_email} draft={draft} ai={!preview && modelConfigured()} />
      </details>}
    </div>
    {state === 'contacted' ? <div className="followup-actions">
      <form action={closeFollowup}>
        <input type="hidden" name="followup" value={item.id} />
        <button className="quiet followup-secondary">Close thread</button>
      </form>
    </div> : state !== 'closed' ? <div className="followup-actions">
      <form action={markContacted}>
        <input type="hidden" name="followup" value={item.id} />
        <button className="quiet followup-secondary"><MailCheck size={15} aria-hidden /> Mark as contacted</button>
      </form>
      <details className="followup-snooze">
        <summary><Moon size={13} aria-hidden /> Snooze</summary>
        <div className="followup-snooze-options">
          {[7, 14, 30].map((days) => <form action={snoozeFollowup} key={days}>
            <input type="hidden" name="followup" value={item.id} />
            <input type="hidden" name="days" value={days} />
            <button className="quiet">{days} days</button>
          </form>)}
        </div>
      </details>
      <form action={closeFollowup}>
        <input type="hidden" name="followup" value={item.id} />
        <button className="quiet followup-close">Close</button>
      </form>
    </div> : null}
  </article>;
}

export function FollowupsView({ rows, today, notice, unavailable, sample, heldMail, dueTotal, duePage = 1, owner, flags, obligations = [], obligationsUnavailable = false, aftercareUnavailable = false, aftercareCycles = [], referrals = [] }: {
  rows: Followup[]; today: string; notice?: string; unavailable?: boolean; sample?: boolean;
  heldMail?: number | null; dueTotal?: number | null; duePage?: number; owner?: boolean;
  flags?: { F03: boolean; F26: boolean }; obligations?: Record<string, unknown>[];
  obligationsUnavailable?: boolean; aftercareUnavailable?: boolean;
  aftercareCycles?: Record<string, unknown>[]; referrals?: Record<string, unknown>[];
}) {
  const buckets = followupBuckets(rows, today);
  const figures = followupFigures(rows, today);
  const groups = dueGroups(buckets.due);
  const overdue = buckets.due.filter(item => item.due_on < today).length;
  const recent = buckets.contacted.slice(0, 6);
  const pending = rows.filter(followupDeliveryPending);
  const knownDue = dueTotal === undefined ? figures.due : dueTotal;

  return <>
    <header className="page-heading followup-heading">
      <div>
        <p className="eyebrow">Customer care</p>
        <h1>Follow-ups<span className="period">.</span></h1>
        <p>Start with customers waiting for a reply. Write a message, mark a call as made or snooze until a better day.</p>
      </div>
      <div className="project-buttons">
        <Link className="button secondary" href="/questions">
          Customer questions <ArrowRight size={15} aria-hidden />
        </Link>
      </div>
    </header>

    <Notice notice={notice} sample={sample} />
    {unavailable && <p role="alert" className="notice">Follow-ups could not be loaded. Refresh to try again.</p>}

    <section className="panel followup-panel" id="response-due" aria-labelledby="response-due-title">
      <div className="panel-heading"><div><p className="eyebrow">F03 · First response</p><h2 id="response-due-title">Response deadlines</h2></div>
        <Link href="/enquiries" className="button secondary">Open enquiries</Link></div>
      {!flags?.F03 ? <p className="muted">F03 response obligations are not enabled.</p>
        : obligationsUnavailable ? <p className="notice" role="alert">Response obligations could not be loaded. Refresh to try again.</p>
        : obligations.length ? <ul className="project-activity">{obligations.map((row) => <li key={String(row.enquiry_id)}>
          <Link className="text-link" href={`/enquiries?enquiry=${String(row.enquiry_id)}#response-panel`}>{String(row.enquiry_id).slice(0, 8)}</Link>
          {' · '}due {row.due_at ? new Date(String(row.due_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' }) : 'manual triage'}
          {' · '}<span className="status" data-status={row.state === 'responded' ? 'done' : row.state === 'breached' ? 'failed' : 'attention'}>{String(row.state)}</span>
          {row.urgent ? ' · urgent (after 16:00)' : ''}
        </li>)}</ul> : <p className="muted">No open response obligations. New leads get a London 09:00–17:00 deadline; arrivals outside hours are due 10:00 the next working day.</p>}
    </section>

    <section className="panel followup-panel" id="aftercare" aria-labelledby="aftercare-title">
      <div className="panel-heading"><div><p className="eyebrow">F26 · Aftercare</p><h2 id="aftercare-title">Aftercare, feedback and referrals</h2></div></div>
      {!flags?.F26 ? <p className="muted">F26 aftercare is not enabled.</p> : <>
        {aftercareUnavailable ? <p className="notice" role="alert">Aftercare cycles could not be loaded. Refresh to try again.</p>
          : aftercareCycles.length > 0 ? <ul className="project-activity">{aftercareCycles.map((row) => <li key={String(row.id)}>
          Project {String(row.project_id).slice(0, 8)} · {String(row.state)} · anchor {String(row.anchor_on ?? '—')} · next check {String(row.next_check ?? '—')}
          {row.suspension_reason ? ` · ${String(row.suspension_reason)}` : ''}
        </li>)}</ul> : <p className="muted">No aftercare cycles yet. A six-week check-in and eight-week feedback invitation are planned from the accepted handover, or verified completion for legacy projects.</p>}
        <details className="growth-edit"><summary>Plan aftercare cycle</summary>
          <form action={planAftercareAction} className="stack">
            <div className="form-grid">
              <label>Project ID<input name="project" required placeholder="UUID" /></label>
              <label>Handover revision<input name="revision" type="number" min="0" defaultValue="1" required /></label>
            </div>
            <label className="checkbox"><input type="checkbox" name="opt_out" value="yes" /> Client opted out</label>
            <label className="checkbox"><input type="checkbox" name="contact_permission" value="yes" /> Contact permission recorded</label>
            <label className="checkbox"><input type="checkbox" name="referral_policy" value="yes" /> Referral policy approved</label>
            <label className="checkbox"><input type="checkbox" name="contact_checked" value="yes" /> Fresh contact check completed</label>
            <p className="muted">Open snags or complaints pause invitations and create internal service tasks first. A client reply stops the chase.</p>
            <button className="button secondary">Plan aftercare</button>
          </form>
        </details>
        {owner && <details className="growth-edit"><summary>Record permission-qualified referral</summary>
          <form action={recordReferralAction} className="stack">
            <div className="form-grid">
              <label>Origin project ID<input name="origin_project" required placeholder="UUID" /></label>
              <label>New enquiry ID<input name="enquiry" required placeholder="UUID" /></label>
            </div>
            <label>Permission reference<input name="permission_ref" required maxLength={200} placeholder="Signed permission or email reference" /></label>
            <label className="checkbox"><input type="checkbox" name="contact_permission" value="yes" /> Client gave contact permission</label>
            <label className="checkbox"><input type="checkbox" name="policy_allowed" value="yes" /> Referral policy approved</label>
            <button className="button secondary">Record referral</button>
          </form>
        </details>}
        {referrals.length > 0 && <ul className="project-activity">{referrals.map((row) => <li key={String(row.id)}>
          Referral from {String(row.origin_project).slice(0, 8)} to {String(row.enquiry_id ?? 'new lead').slice(0, 8)} · permission {String(row.permission_ref)}
        </li>)}</ul>}
      </>}
    </section>

    {!unavailable && <>
    <dl className="growth-figures followup-figures">
      <div className="growth-figure" data-tone={figures.due ? 'lost' : undefined}>
        <dt>{knownDue ? <a href="#due">Waiting on you</a> : 'Waiting on you'}</dt>
        <dd>{knownDue ?? 'Unavailable'}</dd>
        <small>{knownDue === null ? 'Due count could not be verified' : knownDue ? `${overdue} overdue · ${figures.due - overdue} due today on this page` : 'No follow-ups recorded as due'}</small>
      </div>
      <div className="growth-figure">
        <dt>{figures.reply ? <a href="#reply">Waiting on a reply</a> : 'Waiting on a reply'}</dt>
        <dd>{figures.reply}</dd>
        <small>Customers with an open question</small>
      </div>
      <div className="growth-figure">
        <dt>{figures.checkIn ? <a href="#check_in">Check-ins due</a> : 'Check-ins due'}</dt>
        <dd>{figures.checkIn}</dd>
        <small>Past work that deserves a friendly call</small>
      </div>
      <div className="growth-figure">
        <dt>{figures.referral ? <a href="#referral">Review asks</a> : 'Review asks'}</dt>
        <dd>{figures.referral}</dd>
        <small>Past clients who may leave a review</small>
      </div>
      <div className="growth-figure">
        <dt>{figures.quiet ? <a href="#quiet">Went quiet</a> : 'Went quiet'}</dt>
        <dd>{figures.quiet}</dd>
        <small>Asked once, then stopped replying</small>
      </div>
    </dl>

    {(heldMail !== undefined || pending.length > 0) && <section className="panel followup-panel" id="exceptions" aria-labelledby="promise-exceptions-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Client promises</p><h2 id="promise-exceptions-title">Delivery pending or needs attention</h2></div>
        <Link href="/integrations" className="button secondary">Check email delivery</Link>
      </div>
      <div className="followup-panel-body">
        {heldMail === null ? <p role="alert">Email delivery status could not be checked.</p>
          : heldMail !== undefined && <p>{heldMail} client email{heldMail === 1 ? '' : 's'} need{heldMail === 1 ? 's' : ''} a delivery check.</p>}
        {pending.length > 0 && <ul className="project-activity">{pending.map(item => <li key={item.id}>
          <Link className="text-link" href={customerHref(item.customer_name, item.customer_email, sample)}>{item.customer_name}</Link>
          {' · '}{item.message_status === 'attention' ? 'Message needs attention' : 'Queued, not confirmed as sent'}
        </li>)}</ul>}
      </div>
    </section>}

    <section className="panel followup-panel" id="due" aria-labelledby="followup-due-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Needs you</p><h2 id="followup-due-title">People waiting on you</h2></div>
        <span className="followup-count-pill">{knownDue ?? 'Unavailable'}</span>
      </div>
      <div className="followup-panel-body">
        {buckets.due.length
          ? <div className="followup-groups">{groups.map((group) => group.items.length ? (
            <section className="followup-group" id={group.reason} key={group.reason}>
              <header>
                <div><h3>{group.label}</h3><p>{group.why}</p></div>
                <span>{group.items.length}</span>
              </header>
              <div className="followup-list">{group.items.map((item) =>
                <FollowupCard key={item.id} item={item} today={today} state="due" preview={sample} />)}</div>
            </section>
          ) : null)}</div>
          : <Empty title={unavailable ? 'Due list unavailable.' : duePage > 1 ? 'Nothing on this page.' : 'No recorded follow-ups are due.'}>
              {unavailable ? 'Refresh to check again.' : 'New follow-ups will appear here when they need you.'}
            </Empty>}
        {(duePage > 1 || (knownDue ?? 0) > duePage * promisePageSize) && <nav className="project-buttons" aria-label="Due follow-up pages">
          {duePage > 1 && <Link href={`/follow-ups?page=${duePage - 1}#due`} className="button secondary">Previous page</Link>}
          <span className="muted">Page {duePage}</span>
          {(knownDue ?? 0) > duePage * promisePageSize && <Link href={`/follow-ups?page=${duePage + 1}#due`} className="button secondary">Next page</Link>}
        </nav>}
      </div>
    </section>

    <section className="panel followup-panel" id="contacted" aria-labelledby="followup-contacted-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Recently contacted</p><h2 id="followup-contacted-title">Back in the loop</h2></div>
        <span className="followup-count-pill" data-tone="done">{figures.contacted}</span>
      </div>
      <div className="followup-panel-body">
        {recent.length
          ? <div className="followup-list followup-list-grid">{recent.map((item) =>
            <FollowupCard key={item.id} item={item} today={today} state="contacted" preview={sample} />)}</div>
          : <Empty title="No one contacted yet.">Write a message or mark a customer as contacted. They will appear here with the date.</Empty>}
      </div>
    </section>

    <div className="followup-split">
      <section className="panel followup-panel" id="snoozed" aria-labelledby="followup-snoozed-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Not now</p><h2 id="followup-snoozed-title">Snoozed</h2></div>
          <span className="followup-count-pill">{figures.snoozed}</span>
        </div>
        <div className="followup-panel-body">
          {buckets.snoozed.length
            ? <div className="followup-list">{buckets.snoozed.map((item) =>
              <FollowupCard key={item.id} item={item} today={today} state="snoozed" preview={sample} />)}</div>
            : <p className="followup-quiet">Nothing is snoozed. Use Snooze when a customer needs a little time.</p>}
        </div>
      </section>

      <section className="panel followup-panel" id="upcoming" aria-labelledby="followup-upcoming-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Coming up</p><h2 id="followup-upcoming-title">Due soon</h2></div>
          <span className="followup-count-pill">{figures.upcoming}</span>
        </div>
        <div className="followup-panel-body">
          {buckets.upcoming.length
            ? <div className="followup-list">{buckets.upcoming.map((item) =>
              <FollowupCard key={item.id} item={item} today={today} state="upcoming" preview={sample} />)}</div>
            : <p className="followup-quiet">No future check-ins or review asks are booked. They appear here when a job finishes.</p>}
        </div>
      </section>
    </div>

    {buckets.closed.length > 0 && <details className="followup-closed">
      <summary>Closed threads <span>{buckets.closed.length}</span></summary>
      <div className="followup-list">
        {buckets.closed.map((item) => <FollowupCard key={item.id} item={item} today={today} state="closed" preview={sample} />)}
      </div>
    </details>}

    <p className="question-footnote"><Mail size={14} aria-hidden /> Customer emails and these notes stay private to the studio. Nothing on this page is public.</p>
    </>}
  </>;
}
