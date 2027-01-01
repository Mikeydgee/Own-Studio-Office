'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  useActionState, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode
} from 'react';
import {
  ArrowRight, Check, Clock3, Mail, MailCheck, Moon, RefreshCw, Sparkles, UserRound, X
} from 'lucide-react';
import { isEmail } from '../../lib/studio';
import { SectionTabs } from '../daybook/SectionTabs';
import { promisePageSize } from '../../lib/promise-inbox';
import { customerHref } from '../../lib/customer';
import {
  dueGroups, followupAutomaticNext, followupBuckets, followupContactedText, followupDate, followupDraft,
  followupDueText, followupDeliveryPending, followupFigures, followupMessageText, followupNextStep, followupOrigin,
  followupQuoteLabel, followupReasonWhy, followupReasons, followupRecordLink, followupSnoozeReturn,
  followupSnoozedText, followupStateOf, followupWhen, isFollowupId, type Followup, type FollowupState
} from '../../lib/followups';
import {
  closeFollowup, markContacted, planAftercareAction, queueFollowupMessage, recordReferralAction, snoozeFollowup,
  suggestFollowup, type FollowupMessageState
} from './actions';
import styles from './followups.module.css';

const notices: Record<string, { text: string; alert?: boolean }> = {
  contacted: { text: 'Marked as contacted. They have left the due list and moved to Recently contacted.' },
  'message-queued': { text: 'Message added to the approved email queue. They have moved to Recently contacted.' },
  'message-failed': { text: 'That message could not be queued. Check the email address and try again.', alert: true },
  snoozed: { text: 'Snoozed. They will come back to the due list on the date you chose.' },
  closed: { text: 'Closed. They have left the due list and will not come back.' },
  invalid: { text: 'Check the email address, subject and message. The approval box is required.', alert: true },
  failed: { text: 'That change could not be saved. Refresh and try again.', alert: true },
  'aftercare-saved': { text: 'Aftercare plan saved. One active cycle is kept per project.' },
  'aftercare-failed': { text: 'The aftercare plan could not be saved.', alert: true },
  'aftercare-invalid': { text: 'Check the project, revision and handover or completion date.', alert: true },
  'referral-saved': { text: 'Referral link recorded with permission evidence.' },
  'referral-denied': { text: 'A referral needs both contact permission and an approved policy.', alert: true },
  'referral-invalid': { text: 'Check the project, enquiry and permission reference.', alert: true },
  'referral-failed': { text: 'The referral link could not be saved.', alert: true },
  'feature-off': { text: 'That feature is not enabled for this session.', alert: true },
  denied: { text: 'Only the studio owner can approve outreach.', alert: true }
};

const stateLabels: Record<FollowupState, string> = {
  due: 'Due now',
  upcoming: 'Due soon',
  snoozed: 'Snoozed',
  contacted: 'Recently contacted',
  closed: 'Closed'
};

const panelKeys = ['preview', 'message', 'snooze', 'close'] as const;
type Panel = typeof panelKeys[number];

function panelOf(value: string | null): Panel {
  return (panelKeys as readonly string[]).includes(value ?? '') ? value as Panel : 'preview';
}

function panelAllowed(item: Followup, panel: Panel, today: string): Panel {
  const state = followupStateOf(item, today);
  if (panel === 'message' || panel === 'snooze') {
    return state === 'due' || state === 'upcoming' || state === 'snoozed' ? panel : 'preview';
  }
  if (panel === 'close') return state === 'closed' ? 'preview' : panel;
  return 'preview';
}

function whenText(item: Followup, state: FollowupState, today: string) {
  if (state === 'contacted') return followupContactedText(item.last_contact_on, today);
  if (state === 'snoozed') return followupSnoozedText(item.snoozed_until, today);
  if (state === 'closed') return `Closed ${followupWhen(item.closed_on, today).toLowerCase()}`;
  return followupDueText(item.due_on, today);
}

function stateWhy(item: Followup, state: FollowupState) {
  if (state === 'contacted') return 'You have been in touch. The thread stays here for reference.';
  if (state === 'snoozed') return 'Hidden until the date you chose, then it comes back to the due list.';
  if (state === 'closed') return 'This thread is finished. It stays here for your records.';
  return followupReasonWhy[item.reason];
}

function mailtoHref(email: string) {
  return `mailto:${encodeURIComponent(email).replace('%40', '@')}`;
}

function Notice({ notice, sample }: { notice?: string; sample?: boolean }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  const item = notices[notice];
  return <p role={item.alert ? 'alert' : 'status'} className="notice followup-notice">
    {item.text}{sample && notice === 'message-queued' ? ' The sample workspace does not send real email.' : ''}
  </p>;
}

function Empty({ title, children }: { title: string; children: string }) {
  return <div className="followup-empty">
    <span className="followup-empty-icon"><Check size={20} aria-hidden /></span>
    <div><h3>{title}</h3><p>{children}</p></div>
  </div>;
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

function FollowupCard({ item, today, state, preview, onOpen }: {
  item: Followup; today: string; state: FollowupState; preview?: boolean;
  onOpen: (item: Followup, panel: Panel, trigger: HTMLElement) => void;
}) {
  const when = whenText(item, state, today);
  const added = followupWhen(item.created_at, today);
  const addedText = added === 'Today' || added === 'Yesterday' ? added.toLowerCase() : added;
  const origin = followupOrigin(item);
  const quote = followupQuoteLabel(item.detail);
  const record = followupRecordLink(item, preview);
  const why = stateWhy(item, state);
  const message = followupMessageText(item);
  const nextStep = followupNextStep(item, state, today);
  const autoNext = followupAutomaticNext(item, state);
  const canAct = state !== 'closed' && state !== 'contacted';
  const canMessage = canAct && !followupDeliveryPending(item);
  const open = (panel: Panel) => (event: ReactMouseEvent<HTMLButtonElement>) => onOpen(item, panel, event.currentTarget);

  return <article className={`followup-card ${styles.card}`} id={`followup-${item.id}`} data-state={state}
    tabIndex={-1} aria-labelledby={`followup-name-${item.id}`}>
    <div className="followup-body">
      <div className="followup-tags">
        <span className="followup-reason">{followupReasons[item.reason]}</span>
        <span className="followup-when"><Clock3 size={12} aria-hidden /> {when}</span>
        <span className={styles.stateTag} data-state={state}>{stateLabels[state]}</span>
      </div>
      <p className="followup-source">{origin.label}</p>
      <h3 id={`followup-name-${item.id}`}>
        <Link className="customer-link" href={customerHref(item.customer_name, item.customer_email, preview)}>{item.customer_name}</Link>
      </h3>
      <p className="followup-detail">{item.detail}</p>
      {quote && <p className={styles.quote}><strong>Named quote:</strong> {quote}</p>}
      <p className="followup-why"><Sparkles size={13} aria-hidden /> {why}</p>
      <div className={styles.nextSteps}>
        <p className={styles.nextStep}><strong>Next step:</strong> {nextStep}</p>
        <p className={styles.autoNext}><RefreshCw size={12} aria-hidden /> <span><strong>Automatically:</strong> {autoNext}</span></p>
      </div>
      <div className="followup-meta">
        <span>Added {addedText}</span>
        {item.customer_email && isEmail(item.customer_email) && <a href={mailtoHref(item.customer_email)}><Mail size={12} aria-hidden /> {item.customer_email}</a>}
        {record && <Link href={record.href} prefetch={false}>{record.label} <ArrowRight size={12} aria-hidden /></Link>}
        <Link href="/templates#templates-library" prefetch={false}>Email templates <ArrowRight size={12} aria-hidden /></Link>
      </div>
      {message && <p className="followup-message-state" data-state={item.message_status ?? 'none'}>
        <Mail size={13} aria-hidden /> {message}
      </p>}
    </div>
    <div className={`followup-actions ${styles.actions}`}>
      {canAct && <form action={markContacted} className={styles.fullWidth}>
        <input type="hidden" name="followup" value={item.id} />
        <input type="hidden" name="anchor" value="contacted" />
        <button className="button followup-primary" aria-label={`Mark ${item.customer_name} as contacted`}>
          <MailCheck size={15} aria-hidden /> Mark as contacted
        </button>
      </form>}
      {canMessage && <button type="button" className={`button secondary ${styles.actionButton}`} onClick={open('message')}
        aria-haspopup="dialog" aria-label={`Write a message to ${item.customer_name}`}>
        <Mail size={14} aria-hidden /> Write a message
      </button>}
      {canAct && <button type="button" className={`button secondary ${styles.actionButton}`} onClick={open('snooze')}
        aria-haspopup="dialog" aria-label={`Snooze the follow-up for ${item.customer_name}`}>
        <Moon size={13} aria-hidden /> Snooze
      </button>}
      {state === 'contacted' && <button type="button" className={`button secondary ${styles.actionButton}`} onClick={open('close')}
        aria-haspopup="dialog" aria-label={`Close the thread for ${item.customer_name}`}>
        <Check size={14} aria-hidden /> Close thread
      </button>}
      <button type="button" className={styles.detailsButton} onClick={open('preview')}
        aria-haspopup="dialog" aria-label={`View follow-up details for ${item.customer_name}`}>
        <UserRound size={13} aria-hidden /> Details
      </button>
      {canAct && <button type="button" className={styles.closeLink} onClick={open('close')}
        aria-haspopup="dialog" aria-label={`Close the follow-up for ${item.customer_name}`}>Close</button>}
    </div>
  </article>;
}

function MessageDialog({ item, sample, emailReady, emailIssue, ai, onClose, onSwitch }: {
  item: Followup; sample?: boolean; emailReady: boolean; emailIssue?: string | null; ai?: boolean;
  onClose: () => void; onSwitch: (panel: Panel) => void;
}) {
  const [state, action, pending] = useActionState(queueFollowupMessage, {} as FollowupMessageState);
  const draft = followupDraft(item);
  const entered = state.values;
  const blocked = !sample && !emailReady;
  const [body, setBody] = useState(entered?.body ?? draft.body);
  const [confirmed, setConfirmed] = useState(false);
  const [aiPending, setAiPending] = useState(false);
  const [aiFailed, setAiFailed] = useState(false);
  const [aiProposal, setAiProposal] = useState<string | null>(null);
  const [previous, setPrevious] = useState<string | null>(null);

  async function suggest() {
    setAiPending(true);
    setAiFailed(false);
    setAiProposal(null);
    try {
      const result = await suggestFollowup(item.id);
      setAiProposal(result);
      setAiFailed(!result);
    } catch {
      setAiFailed(true);
    } finally {
      setAiPending(false);
    }
  }

  return <Dialog eyebrow={item.customer_name} title="Write a message" titleId="followup-message-title" onClose={onClose} wide>
    <form key={entered ? JSON.stringify(entered) : 'initial'} action={action} className={`stack ${styles.form}`}
      onChange={(event) => {
        const target = event.target as unknown as HTMLInputElement | HTMLTextAreaElement;
        if (target.name !== 'confirmed') setConfirmed(false);
      }}>
      <input type="hidden" name="followup" value={item.id} />
      {blocked && <div className={styles.warning} role="status">
        <strong>Email is not configured, so this message cannot be queued from the Desk yet.</strong>
        <span>{emailIssue ?? 'Connect email in Integrations to queue customer messages.'} You can copy this draft and send it from your own email, or mark the person as contacted if you spoke by phone.</span>
        <Link className="text-link" href="/integrations" prefetch={false}>Open Integrations <ArrowRight size={13} aria-hidden /></Link>
      </div>}
      {!blocked && sample && <p className={styles.sampleNote}>Sample workspace: this message is saved to the demo store and no real email is sent.</p>}
      {!item.customer_email && <p className={styles.warning} role="status">
        No email address is on record for {item.customer_name}. Add one below, or close this and mark the person as contacted if you spoke by phone.
      </p>}
      <div className="form-grid">
        <label>To<input name="recipient" type="email" required maxLength={254} defaultValue={entered?.recipient ?? item.customer_email ?? ''} placeholder="name@example.com" /></label>
        <label>Subject<input name="subject" required maxLength={160} defaultValue={entered?.subject ?? draft.subject} /></label>
      </div>
      <label>Message<textarea name="body" required maxLength={10000} rows={9} value={body} onChange={(event) => setBody(event.target.value)} /></label>
      {ai && !blocked && <div className="stack">
        <small>AI uses the saved follow-up note. Check it for private details first.</small>
        <button type="button" className="button secondary" disabled={aiPending} onClick={suggest}>
          {aiPending ? 'Writing…' : 'Suggest a personal reply'}
        </button>
        <div role="status">{aiFailed && 'AI unavailable. Your message is unchanged.'}</div>
        {aiProposal && <div className="stack">
          <strong>AI suggestion · check the details before using</strong>
          <p className="followup-suggestion">{aiProposal}</p>
          <button type="button" className="button secondary" onClick={() => {
            setPrevious(body);
            setBody(aiProposal);
            setConfirmed(false);
            setAiProposal(null);
          }}>Use this message</button>
        </div>}
        {previous !== null && <button type="button" className="quiet" onClick={() => {
          setBody(previous);
          setPrevious(null);
          setConfirmed(false);
        }}>Restore previous message</button>}
      </div>}
      {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
      <p className={styles.ruleNote}>
        A suggested draft is ready for you to edit. The customer gets exactly what you approve. Nothing sends directly:
        the message goes to the approved email queue and the worker sends it on its next run.
      </p>
      {!blocked && <label className="checkbox"><input name="confirmed" type="checkbox" value="yes" required checked={confirmed}
        onChange={(event) => setConfirmed(event.target.checked)} /> I approve this exact message and recipient.</label>}
      <div className={styles.formActions}>
        <button className="button" disabled={pending || blocked}>
          <MailCheck size={15} aria-hidden /> {pending ? 'Queueing…' : 'Add to the approved email queue'}
        </button>
        {!blocked && <button type="button" className="button secondary" onClick={() => onSwitch('preview')}>Back to details</button>}
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
      {!blocked && <small className={styles.smallNote}>After queueing, {item.customer_name} moves to Recently contacted. Check progress under Delivery pending if it is not confirmed as sent yet. Edit any wording you need first.</small>}
    </form>
  </Dialog>;
}

function SnoozeDialog({ item, today, onClose, onSwitch }: {
  item: Followup; today: string; onClose: () => void; onSwitch: (panel: Panel) => void;
}) {
  return <Dialog eyebrow={item.customer_name} title="Snooze this follow-up" titleId="followup-snooze-title" onClose={onClose}>
    <form action={snoozeFollowup} className={`stack ${styles.form}`}>
      <input type="hidden" name="followup" value={item.id} />
      <input type="hidden" name="anchor" value="snoozed" />
      <p className={styles.dialogLead}>
        Choose when {item.customer_name} should come back. Snoozing hides the card until then. Automatic entries and closed threads stay exactly as they are.
      </p>
      <fieldset className={styles.choices}>
        <legend>Snooze for</legend>
        {[7, 14, 30].map((days, index) => <label key={days} className={styles.choice}>
          <input type="radio" name="days" value={days} defaultChecked={index === 0} required />
          <span><strong>{days} days</strong><small>Back on {followupSnoozeReturn(today, days)}</small></span>
        </label>)}
      </fieldset>
      <div className={styles.formActions}>
        <button className="button"><Moon size={14} aria-hidden /> Snooze follow-up</button>
        <button type="button" className="button secondary" onClick={() => onSwitch('preview')}>Back to details</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Dialog>;
}

function CloseDialog({ item, onClose, onSwitch }: {
  item: Followup; onClose: () => void; onSwitch: (panel: Panel) => void;
}) {
  return <Dialog eyebrow={item.customer_name} title="Close this follow-up?" titleId="followup-close-title" onClose={onClose}>
    <form action={closeFollowup} className={`stack ${styles.form}`}>
      <input type="hidden" name="followup" value={item.id} />
      <input type="hidden" name="anchor" value="closed" />
      <p className={styles.dialogLead}>
        Close the thread for <strong>{item.customer_name}</strong>? They leave the due list and move to Closed threads.
        The record stays for your records, and automatic entries never reopen it.
      </p>
      <div className={styles.formActions}>
        <button className={styles.dangerButton}><X size={14} aria-hidden /> Close follow-up</button>
        <button type="button" className="button secondary" onClick={() => onSwitch('preview')}>Back to details</button>
        <button type="button" className="button secondary" onClick={onClose}>Keep it open</button>
      </div>
    </form>
  </Dialog>;
}

function PreviewDialog({ item, today, state, preview, onClose, onSwitch }: {
  item: Followup; today: string; state: FollowupState; preview?: boolean;
  onClose: () => void; onSwitch: (panel: Panel) => void;
}) {
  const origin = followupOrigin(item);
  const quote = followupQuoteLabel(item.detail);
  const record = followupRecordLink(item, preview);
  const message = followupMessageText(item);
  const canAct = state !== 'closed' && state !== 'contacted';
  const canMessage = canAct && !followupDeliveryPending(item);

  return <Dialog eyebrow={`${followupReasons[item.reason]} · ${stateLabels[state]}`} title={item.customer_name}
    titleId="followup-preview-title" onClose={onClose} wide>
    <div className={styles.preview}>
      <section className={styles.block}>
        <h3>Why they are here</h3>
        <p className={styles.detail}>{item.detail}</p>
        <p className="followup-why"><Sparkles size={13} aria-hidden /> {stateWhy(item, state)}</p>
        {quote && <p className={styles.quote}><strong>Named quote:</strong> {quote}</p>}
      </section>

      <section className={styles.block}>
        <h3>Where this came from</h3>
        <p><strong>{origin.label}.</strong> {origin.detail}</p>
      </section>

      <dl className={styles.facts}>
        <div><dt>State</dt><dd>{stateLabels[state]}</dd></div>
        <div><dt>Timing</dt><dd>{whenText(item, state, today)}</dd></div>
        <div><dt>Due date</dt><dd>{followupDate(item.due_on)}</dd></div>
        <div><dt>Added</dt><dd>{followupWhen(item.created_at, today)}</dd></div>
        {item.last_contact_on && <div><dt>Last contacted</dt><dd>{followupDate(item.last_contact_on)}</dd></div>}
        {item.snoozed_until && <div><dt>Snoozed until</dt><dd>{followupDate(item.snoozed_until)}</dd></div>}
        {item.closed_on && <div><dt>Closed</dt><dd>{followupDate(item.closed_on)}</dd></div>}
        <div><dt>Email</dt><dd>{item.customer_email
          ? isEmail(item.customer_email) ? <a href={mailtoHref(item.customer_email)}>{item.customer_email}</a> : item.customer_email
          : 'No email on record'}</dd></div>
      </dl>

      {message && <p className="followup-message-state" data-state={item.message_status ?? 'none'}>
        <Mail size={13} aria-hidden /> {message}
      </p>}

      <div className={styles.nextSteps}>
        <p className={styles.nextStep}><strong>Next step:</strong> {followupNextStep(item, state, today)}</p>
        <p className={styles.autoNext}><RefreshCw size={12} aria-hidden /> <span><strong>Automatically:</strong> {followupAutomaticNext(item, state)}</span></p>
      </div>

      <div className={styles.linkList}>
        <Link className="text-link" href={customerHref(item.customer_name, item.customer_email, preview)} prefetch={false}>
          Open the customer record <ArrowRight size={13} aria-hidden />
        </Link>
        {record && <Link className="text-link" href={record.href} prefetch={false}>
          {record.label} <ArrowRight size={13} aria-hidden />
        </Link>}
        <Link className="text-link" href="/templates#templates-library" prefetch={false}>
          Approved email templates <ArrowRight size={13} aria-hidden />
        </Link>
      </div>

      <div className={styles.formActions}>
        {canMessage && <button type="button" className="button" onClick={() => onSwitch('message')}><Mail size={14} aria-hidden /> Write a message</button>}
        {canAct && <button type="button" className="button secondary" onClick={() => onSwitch('snooze')}><Moon size={13} aria-hidden /> Snooze</button>}
        {state !== 'closed' && <button type="button" className="button secondary" onClick={() => onSwitch('close')}>
          <Check size={14} aria-hidden /> {state === 'contacted' ? 'Close thread' : 'Close follow-up'}
        </button>}
        <button type="button" className="button secondary" onClick={onClose}>Done</button>
      </div>

      {canAct && <form action={markContacted} className={styles.inlineContact}>
        <input type="hidden" name="followup" value={item.id} />
        <input type="hidden" name="anchor" value="contacted" />
        <button className="button secondary"><MailCheck size={15} aria-hidden /> Mark {item.customer_name} as contacted instead</button>
      </form>}
    </div>
  </Dialog>;
}

export function FollowupsView({ rows, today, notice, unavailable, sample, emailReady = true, emailIssue, aiReady = false,
  heldMail, dueTotal, duePage = 1, owner, flags, obligations = [], aftercareCycles = [], referrals = [],
  obligationsUnavailable = false, aftercareUnavailable = false, referralsUnavailable = false }: {
  rows: Followup[]; today: string; notice?: string; unavailable?: boolean; sample?: boolean;
  emailReady?: boolean; emailIssue?: string | null; aiReady?: boolean;
  heldMail?: number | null; dueTotal?: number | null; duePage?: number; owner?: boolean;
  flags?: { F03: boolean; F26: boolean }; obligations?: Record<string, unknown>[];
  aftercareCycles?: Record<string, unknown>[]; referrals?: Record<string, unknown>[];
  obligationsUnavailable?: boolean; aftercareUnavailable?: boolean; referralsUnavailable?: boolean;
}) {
  const searchParams = useSearchParams();
  const paramId = searchParams.get('followup');
  const paramPanel = panelOf(searchParams.get('panel'));
  const [openState, setOpenState] = useState<{ id: string | null; panel: Panel }>(() => ({
    id: paramId && isFollowupId(paramId) ? paramId : null, panel: paramPanel
  }));
  const requestedId = openState.id;
  const requestedPanel = openState.panel;
  const openRow = requestedId && isFollowupId(requestedId) ? rows.find((row) => row.id === requestedId) ?? null : null;
  const openPanel: Panel | null = openRow ? panelAllowed(openRow, requestedPanel, today) : null;
  const openIsClosed = Boolean(openRow && openRow.status === 'closed');
  const missingRequested = Boolean(requestedId && isFollowupId(requestedId) && !openRow);
  const triggerRef = useRef<HTMLElement | null>(null);
  const pushedRef = useRef(false);

  // Keep the open dialog in step with browser Back/Forward, Next links and deep links.
  useEffect(() => {
    const sync = () => {
      const url = new URL(window.location.href);
      const id = url.searchParams.get('followup');
      setOpenState({ id: id && isFollowupId(id) ? id : null, panel: panelOf(url.searchParams.get('panel')) });
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    setOpenState((current) => {
      const nextId = paramId && isFollowupId(paramId) ? paramId : null;
      return current.id === nextId && current.panel === paramPanel ? current : { id: nextId, panel: paramPanel };
    });
  }, [paramId, paramPanel]);
  const [showAllContacted, setShowAllContacted] = useState(false);
  const [closedOpen, setClosedOpen] = useState(() => notice === 'closed' || openIsClosed);

  useEffect(() => {
    if (notice === 'closed' || openIsClosed) setClosedOpen(true);
  }, [notice, openIsClosed]);

  const writeUrl = (rowId: string | null, panel: Panel | null, mode: 'push' | 'replace') => {
    const url = new URL(window.location.href);
    if (rowId && panel) {
      url.searchParams.set('followup', rowId);
      url.searchParams.set('panel', panel);
    } else {
      url.searchParams.delete('followup');
      url.searchParams.delete('panel');
    }
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (mode === 'push') {
      window.history.pushState({ followupDialog: true }, '', next);
    } else {
      window.history.replaceState({ ...(window.history.state ?? {}), followupDialog: Boolean(rowId) }, '', next);
    }
  };

  const openDialog = (item: Followup, panel: Panel, trigger?: HTMLElement | null) => {
    if (trigger) triggerRef.current = trigger;
    pushedRef.current = true;
    const allowed = panelAllowed(item, panel, today);
    writeUrl(item.id, allowed, 'push');
    setOpenState({ id: item.id, panel: allowed });
  };

  const switchPanel = (item: Followup, panel: Panel) => {
    const allowed = panelAllowed(item, panel, today);
    writeUrl(item.id, allowed, 'replace');
    setOpenState({ id: item.id, panel: allowed });
  };

  const closeDialog = (item: Followup) => {
    const closeByBack = pushedRef.current && Boolean(window.history.state?.followupDialog);
    pushedRef.current = false;
    setOpenState({ id: null, panel: 'preview' });
    if (closeByBack) window.history.back();
    else writeUrl(null, null, 'replace');
    const target = triggerRef.current;
    triggerRef.current = null;
    window.setTimeout(() => {
      if (target && document.contains(target)) target.focus();
      else document.getElementById(`followup-${item.id}`)?.focus();
    }, 0);
  };

  const buckets = followupBuckets(rows, today);
  const figures = followupFigures(rows, today);
  const groups = dueGroups(buckets.due);
  const overdue = buckets.due.filter((item) => item.due_on < today).length;
  const recent = showAllContacted ? buckets.contacted : buckets.contacted.slice(0, 6);
  const pending = rows.filter(followupDeliveryPending);
  const knownDue = dueTotal === undefined ? figures.due : dueTotal;
  const isEmpty = !unavailable && rows.length === 0 && (knownDue ?? 0) === 0;

  const dialog = openRow && openPanel
    ? openPanel === 'message'
      ? <MessageDialog key={`message-${openRow.id}`} item={openRow} sample={sample}
        emailReady={emailReady} emailIssue={emailIssue} ai={aiReady}
        onClose={() => closeDialog(openRow)} onSwitch={(panel) => switchPanel(openRow, panel)} />
      : openPanel === 'snooze'
        ? <SnoozeDialog key={`snooze-${openRow.id}`} item={openRow} today={today}
          onClose={() => closeDialog(openRow)} onSwitch={(panel) => switchPanel(openRow, panel)} />
        : openPanel === 'close'
          ? <CloseDialog key={`close-${openRow.id}`} item={openRow}
            onClose={() => closeDialog(openRow)} onSwitch={(panel) => switchPanel(openRow, panel)} />
          : <PreviewDialog key={`preview-${openRow.id}`} item={openRow} today={today}
            state={followupStateOf(openRow, today)} preview={sample}
            onClose={() => closeDialog(openRow)} onSwitch={(panel) => switchPanel(openRow, panel)} />
    : null;

  return <>
    <header className="page-heading followup-heading">
      <div>
        <p className="eyebrow">Customer care</p>
        <h1>Follow-ups<span className="period" aria-hidden="true" /></h1>
        <p className={styles.intro}>
          Everyone who needs a word from you. Each card says why the person is here and the one next step.
          Automatic entries name their rule so a six-week check-in never looks like a review ask.
        </p>
      </div>
      <div className="project-buttons">
        <Link className="button secondary" href="/questions">
          Customer questions <ArrowRight size={15} aria-hidden />
        </Link>
      </div>
    </header>
    {!sample && <SectionTabs section="clients" active="follow-ups" owner={Boolean(owner)} />}

    {!sample && <>
      <section className="panel followup-panel" id="response-due" aria-labelledby="response-due-title">
        <div className="panel-heading"><div><p className="eyebrow">F03 · First response</p><h2 id="response-due-title">Response deadlines</h2></div>
          <Link href="/enquiries" className="button secondary">Open enquiries</Link></div>
        {!flags?.F03 ? <p className="muted">F03 response obligations are not enabled.</p>
          : obligationsUnavailable ? <p role="alert" className="notice">Response obligations could not be loaded, so this list may be incomplete. Refresh to try again.</p>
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
          {aftercareUnavailable ? <p role="alert" className="notice">Aftercare cycles could not be loaded. Refresh to try again.</p>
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
          {referralsUnavailable
            ? <p role="alert" className="notice">Referral links could not be loaded. Refresh to try again.</p>
            : referrals.length > 0 && <ul className="project-activity">{referrals.map((row) => <li key={String(row.id)}>
              Referral from {String(row.origin_project).slice(0, 8)} to {String(row.enquiry_id ?? 'new lead').slice(0, 8)} · permission {String(row.permission_ref)}
            </li>)}</ul>}
        </>}
      </section>
    </>}

    <Notice notice={notice} sample={sample} />
    {missingRequested && <p className="notice" role="status">
      That follow-up is not in the list. It may have been removed. Refresh to check again.
    </p>}
    {unavailable && <p role="alert" className="notice">
      Follow-ups could not be loaded, so this list may be incomplete. Your customers and automatic entries are safe. Refresh to try again.
    </p>}

    {unavailable
      ? <section className="panel followup-panel" aria-label="Follow-ups unavailable">
        <div className={styles.unavailable} role="alert">
          <h2>Follow-ups are unavailable right now.</h2>
          <p>Nothing can be shown or changed until the records load. Refresh the page to try again. No action was taken.</p>
        </div>
      </section>
      : isEmpty
        ? <section className="panel followup-panel" aria-label="No follow-ups yet">
          <Empty title="No follow-ups yet.">
            Finished projects add a six-week check-in and a review ask at eight weeks. New enquiries add a reply when nobody has answered. Entries appear here on their own, and you can add one from a customer record.
          </Empty>
        </section>
        : <>
          <dl className="growth-figures followup-figures">
            <div className="growth-figure" data-tone={knownDue ? 'lost' : undefined}>
              <dt>{knownDue ? <a href="#due">Waiting on you</a> : 'Waiting on you'}</dt>
              <dd>{knownDue ?? 'Unavailable'}</dd>
              <small>{knownDue === null ? 'Due count could not be verified'
                : knownDue ? `${overdue} overdue · ${figures.due - overdue} due today on this page`
                  : 'No follow-ups recorded as due'}</small>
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
              <small>Separate asks, eight weeks after a finished project</small>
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
              {pending.length > 0 && <ul className="project-activity">{pending.map((item) => <li key={item.id}>
                <Link className="text-link" href={customerHref(item.customer_name, item.customer_email, sample)}>{item.customer_name}</Link>
                {' · '}{item.message_status === 'attention' ? 'Message needs attention' : 'Queued, not confirmed as sent'}
              </li>)}</ul>}
            </div>
          </section>}

          <section className="panel followup-panel" id="due" aria-labelledby="followup-due-title">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Needs you</p>
                <h2 id="followup-due-title">People waiting on you</h2>
                <p className={styles.sectionNote}>Grouped by why they are here. Each card shows the one next step and what happens without you.</p>
              </div>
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
                      <FollowupCard key={item.id} item={item} today={today} state="due" preview={sample} onOpen={openDialog} />)}</div>
                  </section>
                ) : null)}</div>
                : <Empty title={duePage > 1 ? 'Nothing on this page.' : 'No recorded follow-ups are due.'}>
                  {duePage > 1 ? 'Try the previous page.' : 'New follow-ups will appear here when they need you.'}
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
              <div>
                <p className="eyebrow">Recently contacted</p>
                <h2 id="followup-contacted-title">Back in the loop</h2>
                <p className={styles.sectionNote}>You have been in touch. They stay here for reference; nothing else sends automatically.</p>
              </div>
              <span className="followup-count-pill" data-tone="done">{figures.contacted}</span>
            </div>
            <div className="followup-panel-body">
              {recent.length
                ? <>
                  <div className="followup-list followup-list-grid">{recent.map((item) =>
                    <FollowupCard key={item.id} item={item} today={today} state="contacted" preview={sample} onOpen={openDialog} />)}</div>
                  {buckets.contacted.length > 6 && <div className={styles.moreRow}>
                    <button type="button" className={`button secondary ${styles.moreButton}`} onClick={() => setShowAllContacted((value) => !value)}>
                      {showAllContacted ? 'Show fewer contacted' : `Show all ${buckets.contacted.length} contacted`}
                    </button>
                  </div>}
                </>
                : <Empty title="No one contacted yet.">Write a message or mark a customer as contacted. They will appear here with the date.</Empty>}
            </div>
          </section>

          <div className="followup-split">
            <section className="panel followup-panel" id="snoozed" aria-labelledby="followup-snoozed-title">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">Not now</p>
                  <h2 id="followup-snoozed-title">Snoozed</h2>
                  <p className={styles.sectionNote}>Hidden until the date you chose, then back in People waiting on you.</p>
                </div>
                <span className="followup-count-pill">{figures.snoozed}</span>
              </div>
              <div className="followup-panel-body">
                {buckets.snoozed.length
                  ? <div className="followup-list">{buckets.snoozed.map((item) =>
                    <FollowupCard key={item.id} item={item} today={today} state="snoozed" preview={sample} onOpen={openDialog} />)}</div>
                  : <p className="followup-quiet">Nothing is snoozed. Use Snooze when a customer needs a little time.</p>}
              </div>
            </section>

            <section className="panel followup-panel" id="upcoming" aria-labelledby="followup-upcoming-title">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">Coming up</p>
                  <h2 id="followup-upcoming-title">Due soon</h2>
                  <p className={styles.sectionNote}>Future check-ins, reply waits and review asks. They move into People waiting on you on their due date.</p>
                </div>
                <span className="followup-count-pill">{figures.upcoming}</span>
              </div>
              <div className="followup-panel-body">
                {buckets.upcoming.length
                  ? <div className="followup-list">{buckets.upcoming.map((item) =>
                    <FollowupCard key={item.id} item={item} today={today} state="upcoming" preview={sample} onOpen={openDialog} />)}</div>
                  : <p className="followup-quiet">No future check-ins or review asks are booked. They appear here when a job finishes.</p>}
              </div>
            </section>
          </div>

          {buckets.closed.length > 0 && <details className="followup-closed" id="closed" open={closedOpen}
            onToggle={(event) => setClosedOpen(event.currentTarget.open)}>
            <summary>Closed threads <span>{buckets.closed.length}</span></summary>
            <p className={`followup-quiet ${styles.closedNote}`}>Finished threads stay for your records and never reopen automatically.</p>
            <div className="followup-list">
              {buckets.closed.map((item) => <FollowupCard key={item.id} item={item} today={today} state="closed" preview={sample} onOpen={openDialog} />)}
            </div>
          </details>}

          <p className="question-footnote"><Mail size={14} aria-hidden /> Customer emails and these notes stay private to the studio. Nothing on this page is public.</p>
        </>}

    {dialog}
  </>;
}
