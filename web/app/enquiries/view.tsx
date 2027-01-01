'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Clock3, X } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { customerHref } from '../../lib/customer';
import { formatPounds, growthDate } from '../../lib/growth';
import { enquiryLane, ukDate, type Enquiry, type EnquirySummary } from '../../lib/studio';
import {
  enquiryFilters, enquiryFilterOf, enquiryFlags, enquiryLeadStages, enquiryStatuses, enquiryStep, enquirySummary,
  parseEnquiryFilter, visibleEnquiryFlags, type EnquiryActionState, type EnquiryFilter, type EnquiryLeadLink,
  type EnquiryProgress, type EnquiryProjectLink, type EnquiryStep, type EnquiryWait
} from '../../lib/enquiry-pipeline';
import {
  defaultValidUntil, newestQuoteDocument, quoteAmountInput, quoteDocumentStatusLabels, quoteEmailBody, quoteEmailSubject,
  quoteFileName, quoteSendState, type QuoteDocumentRecord
} from '../../lib/quote-document';
import { mailDeliveryLabel, mailRetryNoticeOk, mailRetryNotices } from '../../lib/mail-retry';
import { compileProposal, createQuoteDocument, decideProposal, recordEnquiryQuote, recordResponseObligation, runQualification, sendQuoteDocument, skipEnquiryLead, updateEnquiry } from './actions';
import { formatPence } from '../../lib/rollout/shared';
import { retryMail } from '../mail-actions';
import styles from './enquiries.module.css';

type FeedRow = EnquirySummary & { brief?: string | null };
type RolloutFlags = { F03: boolean; F09: boolean; F12: boolean };
const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

const panelKeys = ['pipeline', 'quote', 'proposal', 'send', 'lead'] as const;
type PanelKey = typeof panelKeys[number];

const accountLabels = {
  matched: 'Matching account',
  unmatched: 'No matching account',
  unavailable: 'Email unavailable',
  ambiguous: 'Multiple matching profiles'
} as const;

const notices: Record<string, { text: string; alert?: boolean }> = {
  error: { text: 'The pipeline could not be updated or loaded.', alert: true },
  saved: { text: 'Pipeline updated.' },
  'quote-saved': { text: 'Quote saved. The pipeline now says Quoted.' },
  'quote-invalid': { text: 'Check the quote amount and date.', alert: true },
  'quote-failed': { text: 'The quote could not be saved. The enquiry may already be won or lost.', alert: true },
  'lead-skipped': { text: 'Marked as not a lead. Future syncs will not create a lead for this enquiry.' },
  'lead-skip-failed': { text: 'That lead could not be changed. Refresh and try again.', alert: true },
  'quote-created': { text: 'Proposal PDF saved. It is ready to download or send.' },
  'quote-source': { text: 'The website enquiry could not be read, so the PDF was not made.', alert: true },
  'quote-storage': { text: 'The PDF could not be stored. Check the Supabase keys in Integrations, then try again.', alert: true },
  'quote-pdf-failed': { text: 'The proposal PDF could not be saved. Try again.', alert: true },
  'quote-email-off': { text: 'Email sending is not configured. The PDF is still saved.', alert: true },
  'quote-queued': { text: 'Version queued for sending. It sends after the worker takes it.' },
  'quote-send-duplicate': { text: 'This version is already queued.', alert: true },
  'quote-send-invalid': { text: 'Check the recipient, subject, message and approval box.', alert: true },
  'quote-send-failed': { text: 'The message could not be queued. Try again.', alert: true },
  'response-saved': { text: 'Response obligation updated.' },
  'response-evidence': { text: 'Add evidence of the response before stopping the clock.', alert: true },
  'response-failed': { text: 'The response obligation could not be saved.', alert: true },
  'qualification-saved': { text: 'Qualification saved. The SLA is unchanged.' },
  'qualification-failed': { text: 'Qualification could not be saved.', alert: true },
  'proposal-saved': { text: 'Proposal basis compiled. Owner approval is required before issue.' },
  'proposal-blocked': { text: 'The proposal is blocked. Check the approved brief, policy, VAT and fee lines.', alert: true },
  'proposal-brief-missing': { text: 'No consultation brief exists for this enquiry yet.', alert: true },
  'proposal-policy-missing': { text: 'No approved service policy exists yet.', alert: true },
  'proposal-lines-missing': { text: 'Add a fee line or record a quote amount first.', alert: true },
  'proposal-failed': { text: 'The proposal basis could not be saved.', alert: true },
  'proposal-decided': { text: 'Proposal decision saved.' },
  'proposal-decision-failed': { text: 'The proposal decision could not be saved. Acceptance needs evidence.', alert: true },
  'proposal-missing': { text: 'That proposal basis was not found.', alert: true },
  'feature-off': { text: 'That feature is not enabled for this session.', alert: true }
};

function asPanel(value: string | null | undefined): PanelKey | '' {
  return (panelKeys as readonly string[]).includes(value ?? '') ? value as PanelKey : '';
}

function readPanel(search: string | undefined) {
  return asPanel(new URLSearchParams(search ?? '').get('panel'));
}

function Modal({ titleId, eyebrow, title, onClose, wide, children }: {
  titleId: string; eyebrow: string; title: string; onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);
  return <dialog ref={ref} className={`${styles.modal} ${wide ? styles.modalWide : ''}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.modalSheet}>
      <header className={styles.modalHead}>
        <div><p className="eyebrow">{eyebrow}</p><h2 id={titleId}>{title}</h2></div>
        <button type="button" className={styles.closeButton} onClick={onClose} aria-label="Close dialog"><X size={18} aria-hidden /></button>
      </header>
      <div className={styles.modalBody}>{children}</div>
    </div>
  </dialog>;
}

function DrawerShell({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);
  return <dialog ref={ref} id="enquiry-detail" className={styles.drawer} aria-labelledby="enquiry-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    {children}
  </dialog>;
}

function NoticeStack({ notice, mailNotice, pipelineError, countsError, documentsUnavailable, linksError }: {
  notice?: string; mailNotice?: string; pipelineError?: boolean; countsError?: boolean;
  documentsUnavailable?: boolean; linksError?: boolean;
}) {
  const item = notice && Object.hasOwn(notices, notice) ? notices[notice] : null;
  const mailText = mailNotice && mailRetryNotices[mailNotice] ? mailRetryNotices[mailNotice] : null;
  return <>
    {item && <p className="notice" role={item.alert ? 'alert' : 'status'}>{item.text}</p>}
    {mailText && <p className="notice" role={mailNotice && mailRetryNoticeOk(mailNotice) ? 'status' : 'alert'}>{mailText}</p>}
    {pipelineError && <p className="notice" role="alert">Some pipeline statuses could not be loaded. Any enquiry marked Status unavailable may be further along.</p>}
    {countsError && <p className="notice" role="alert">Linked task counts could not be loaded.</p>}
    {documentsUnavailable && <p className="notice" role="alert">Proposal PDF state could not be loaded. Refresh to try again.</p>}
    {linksError && <p className="notice" role="alert">Linked projects and leads could not be loaded. Some steps may be incomplete.</p>}
  </>;
}

function Flags({ flags }: { flags: ReturnType<typeof enquiryFlags> }) {
  if (!flags.length) return null;
  return <ul className={styles.flags} aria-label="Enquiry labels">
    {flags.map((flag) => <li key={flag.key} className={styles.flag} data-tone={flag.tone}>{flag.label}</li>)}
  </ul>;
}

function PipelineModal({ enquiry, progress, filter, onClose }: {
  enquiry: Enquiry; progress?: EnquiryProgress; filter: EnquiryFilter; onClose: () => void;
}) {
  const [state, action, pending] = useActionState(updateEnquiry, {} as EnquiryActionState);
  const values = state.values;
  const status = values?.status ?? progress?.status ?? 'new';
  const note = values?.note ?? progress?.owner_note ?? '';
  return <Modal titleId="enquiry-pipeline-title" eyebrow={enquiry.reference} title="Update pipeline" onClose={onClose}>
    <form key={values ? JSON.stringify(values) : 'initial'} action={action} className="stack">
      <input type="hidden" name="enquiry" value={enquiry.id} />
      <input type="hidden" name="filter" value={filter} />
      <label>Pipeline status<select name="status" defaultValue={status}>
        {Object.entries(enquiryStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Owner’s note<textarea name="note" rows={3} maxLength={2000} defaultValue={note}
        placeholder="What was said and what happens next" /></label>
      <p className={styles.hint}>Saving a quote moves the pipeline to Quoted through its own step. The studio team can read this note.</p>
      {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
      <div className={styles.formActions}>
        <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Save pipeline'}</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}

function QuoteModal({ enquiry, progress, today, filter, onClose }: {
  enquiry: Enquiry; progress?: EnquiryProgress; today: string; filter: EnquiryFilter; onClose: () => void;
}) {
  const [state, action, pending] = useActionState(recordEnquiryQuote, {} as EnquiryActionState);
  const values = state.values;
  const amount = values?.amount ?? quoteAmountInput(progress?.quote_pence);
  const sentOn = values?.sent_on ?? progress?.quote_sent_on ?? today;
  return <Modal titleId="enquiry-quote-title" eyebrow={enquiry.reference} title={progress?.quote_pence != null ? 'Update quote' : 'Record quote'} onClose={onClose}>
    <form key={values ? JSON.stringify(values) : 'initial'} action={action} className="stack">
      <input type="hidden" name="enquiry" value={enquiry.id} />
      <input type="hidden" name="filter" value={filter} />
      <p className={styles.hint}>Saving a quote moves the pipeline to Quoted. The five-day nudge counts from the sent date.</p>
      <div className="form-grid">
        <label>Quote amount (£)<input name="amount" inputMode="decimal" required defaultValue={amount} placeholder="2400" /></label>
        <label>Sent date<input name="sent_on" type="date" required defaultValue={sentOn} /></label>
      </div>
      {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
      <div className={styles.formActions}>
        <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Save quote'}</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}

function ProposalModal({ enquiry, progress, nextVersion, today, filter, onClose }: {
  enquiry: Enquiry; progress?: EnquiryProgress; nextVersion: number; today: string; filter: EnquiryFilter; onClose: () => void;
}) {
  const [state, action, pending] = useActionState(createQuoteDocument, {} as EnquiryActionState);
  const values = state.values ?? {};
  const hasValues = Boolean(state.values);
  const quoteValue = quoteAmountInput(progress?.quote_pence);
  const sentOn = progress?.quote_sent_on ?? today;
  const sentDefault = /^\d{4}-\d{2}-\d{2}$/.test(values.sent_on ?? '') ? values.sent_on : sentOn;
  const defaultItem = `Design services${enquiry.enquiry_type ? ` — ${enquiry.enquiry_type}` : ''}`;
  return <Modal titleId="enquiry-proposal-title" eyebrow={enquiry.reference} title={`Create proposal version ${nextVersion}`} onClose={onClose} wide>
    <form key={hasValues ? JSON.stringify(values) : 'initial'} action={action} className="stack">
      <input type="hidden" name="enquiry" value={enquiry.id} />
      <input type="hidden" name="filter" value={filter} />
      <div className="form-grid">
        <label>Client<input name="client_name" required maxLength={120} defaultValue={values.client_name ?? enquiry.contact_name ?? ''} /></label>
        <label>Project<input name="project_title" required maxLength={160}
          defaultValue={values.project_title ?? `${enquiry.enquiry_type || 'Interior design'} project`} /></label>
      </div>
      <label>Scope<textarea name="scope" rows={3} maxLength={2000}
        defaultValue={values.scope ?? enquiry.brief?.slice(0, 2000) ?? ''} placeholder="What the quote covers" /></label>
      <fieldset className={styles.lines}>
        <legend>Lines</legend>
        {[0, 1, 2].map((index) => <div className="form-grid" key={index}>
          <label>Line {index + 1}<input name={`item_${index}_description`} maxLength={200}
            defaultValue={values[`item_${index}_description`] ?? (index === 0 ? defaultItem : '')} placeholder="Design fee" /></label>
          <label>Amount (£)<input name={`item_${index}_amount`} inputMode="decimal"
            defaultValue={values[`item_${index}_amount`] ?? (index === 0 ? quoteValue : '')} placeholder="2400" /></label>
        </div>)}
      </fieldset>
      <div className="form-grid">
        <label>Quote date<input name="sent_on" type="date" required defaultValue={sentDefault} /></label>
        <label>Valid until<input name="valid_until" type="date" required
          defaultValue={values.valid_until ?? defaultValidUntil(sentDefault)} /></label>
      </div>
      <p className={styles.hint}>The PDF uses the studio name and the lines above. Each save adds a new version and keeps the earlier ones.</p>
      {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
      <div className={styles.formActions}>
        <button className="button" disabled={pending}>{pending ? 'Making PDF…' : 'Create proposal PDF'}</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}

function SendModal({ enquiry, document, filter, onClose }: {
  enquiry: Enquiry; document: QuoteDocumentRecord; filter: EnquiryFilter; onClose: () => void;
}) {
  const [state, action, pending] = useActionState(sendQuoteDocument, {} as EnquiryActionState);
  const [recipient, setRecipient] = useState(state.values?.recipient ?? enquiry.email ?? '');
  const [subject, setSubject] = useState(state.values?.subject
    ?? quoteEmailSubject(enquiry.reference, document.version));
  const [body, setBody] = useState(state.values?.body ?? quoteEmailBody({
    clientName: enquiry.contact_name ?? 'there', reference: enquiry.reference,
    version: document.version, totalPence: document.total_pence, validUntil: document.valid_until
  }));
  return <Modal titleId="enquiry-send-title" eyebrow={`${enquiry.reference} · version ${document.version}`} title="Review and send the proposal" onClose={onClose} wide>
    <form key={state.values ? JSON.stringify(state.values) : 'initial'} action={action} className="stack">
      <input type="hidden" name="enquiry" value={enquiry.id} />
      <input type="hidden" name="document" value={document.id} />
      <input type="hidden" name="filter" value={filter} />
      <label>To<input name="recipient" type="email" required maxLength={254} value={recipient} onChange={(event) => setRecipient(event.target.value)} /></label>
      <label>Subject<input name="subject" required maxLength={160} value={subject} onChange={(event) => setSubject(event.target.value)} /></label>
      <label>Message<textarea name="body" rows={9} required maxLength={10000} value={body} onChange={(event) => setBody(event.target.value)} /></label>
      <section className={styles.exactMessage} aria-labelledby="enquiry-exact-title">
        <p className="eyebrow" id="enquiry-exact-title">Exact email that will be queued</p>
        <dl>
          <div><dt>To</dt><dd>{recipient.trim() || 'No recipient yet'}</dd></div>
          <div><dt>Subject</dt><dd>{subject.trim() || 'No subject yet'}</dd></div>
          <div><dt>Attachment</dt><dd>{quoteFileName(enquiry.reference, document.version)} (PDF, version {document.version})</dd></div>
        </dl>
        <pre>{body.trim() || 'No message yet.'}</pre>
      </section>
      <p className={styles.hint}>The PDF is attached by the approved email queue. It sends after the owner approves this exact message and the worker takes it.</p>
      <label className="checkbox"><input name="confirmed" type="checkbox" value="yes" required /> I approve this exact message and recipient.</label>
      {state.error && <p className={styles.formError} role="alert">{state.error}</p>}
      <div className={styles.formActions}>
        <button className="button" disabled={pending}>{pending ? 'Queueing…' : 'Approve and queue send'}</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}

function LeadModal({ enquiry, filter, onClose }: { enquiry: Enquiry; filter: EnquiryFilter; onClose: () => void }) {
  return <Modal titleId="enquiry-lead-title" eyebrow={enquiry.reference} title="Mark as not a lead" onClose={onClose}>
    <p className={styles.leadCopy}>The enquiry stays in the feed, but future syncs will not create a lead for it. A lead that has already moved on stays in Growth.</p>
    <form action={skipEnquiryLead} className={styles.formActions}>
      <input type="hidden" name="enquiry" value={enquiry.id} />
      <input type="hidden" name="from" value="enquiries" />
      <input type="hidden" name="filter" value={filter} />
      <button className={`button ${styles.dangerButton}`}>Mark as not a lead</button>
      <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
    </form>
  </Modal>;
}

export function Enquiries({
  rows, selected, configured, unavailable, requested, preview, owner, notice, pipelineError, countsError,
  documentsUnavailable, linksError, progress = {}, counts = {}, documents = [], projects = {}, leads = {}, skips = {},
  outbound = false, outboundIssue, mailNotice, today = new Date().toISOString().slice(0, 10), filter: initialFilter, panel: initialPanel,
  obligations = {}, qualification = null, proposalBases = [], brief = null, flags
}: {
  rows: FeedRow[]; selected?: Enquiry | null; configured: boolean; unavailable?: boolean; requested?: boolean; preview?: boolean;
  owner?: boolean; notice?: string; pipelineError?: boolean; countsError?: boolean; documentsUnavailable?: boolean; linksError?: boolean;
  progress?: Record<string, EnquiryProgress>; counts?: Record<string, number>; documents?: QuoteDocumentRecord[];
  projects?: Record<string, EnquiryProjectLink>; leads?: Record<string, EnquiryLeadLink>; skips?: Record<string, string | null>;
  outbound?: boolean; outboundIssue?: string; mailNotice?: string; today?: string; filter?: EnquiryFilter; panel?: string;
  obligations?: Record<string, Record<string, unknown>>; qualification?: Record<string, unknown> | null;
  proposalBases?: Record<string, unknown>[]; brief?: Record<string, unknown> | null; flags?: RolloutFlags;
}) {
  const router = useRouter();
  const isOwner = Boolean(owner);
  const [filter, setFilter] = useState<EnquiryFilter>(() => parseEnquiryFilter(initialFilter));
  const [panel, setPanel] = useState<PanelKey | ''>(() => asPanel(initialPanel));

  useEffect(() => { setFilter(parseEnquiryFilter(initialFilter)); }, [initialFilter]);

  useEffect(() => {
    setPanel(readPanel(window.location.search));
  }, [initialPanel, selected?.id]);

  useEffect(() => {
    const sync = () => setPanel(readPanel(window.location.search));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    if (!selected) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [selected]);

  function openPanel(key: PanelKey) {
    const params = new URLSearchParams(window.location.search);
    params.set('panel', key);
    window.history.pushState(null, '', `${window.location.pathname}?${params.toString()}`);
    setPanel(key);
  }

  function closePanel() {
    const params = new URLSearchParams(window.location.search);
    params.delete('panel');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    setPanel('');
  }

  function closeDrawer() {
    setPanel('');
    const params = new URLSearchParams(window.location.search);
    params.delete('enquiry');
    params.delete('panel');
    params.delete('mail');
    const query = params.toString();
    router.push(`${window.location.pathname}${query ? `?${query}` : ''}`, { scroll: false });
  }

  function chooseFilter(next: EnquiryFilter) {
    if (next === filter) return;
    setFilter(next);
    const params = new URLSearchParams(window.location.search);
    if (next === 'all') params.delete('filter'); else params.set('filter', next);
    params.delete('enquiry');
    params.delete('panel');
    params.delete('mail');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }

  function detailHref(id: string, filterValue: EnquiryFilter = filter) {
    const params = new URLSearchParams();
    if (preview) params.set('view', 'enquiries');
    if (filterValue !== 'all') params.set('filter', filterValue);
    params.set('enquiry', id);
    return `${preview ? '/preview' : '/enquiries'}?${params.toString()}`;
  }

  const documentsByEnquiry = useMemo(() => {
    const grouped: Record<string, QuoteDocumentRecord[]> = {};
    for (const document of documents) (grouped[document.enquiry_id] ??= []).push(document);
    for (const list of Object.values(grouped)) list.sort((a, b) => b.version - a.version);
    return grouped;
  }, [documents]);

  const pipelineKnown = !pipelineError;
  const statusFor = (id: string) => (pipelineError ? null : progress[id]?.status ?? 'new');

  const rowsInfo = rows.map((enquiry) => {
    const status = statusFor(enquiry.id);
    const documentsFor = isOwner ? documentsByEnquiry[enquiry.id] ?? [] : [];
    const quotePence = isOwner ? progress[enquiry.id]?.quote_pence ?? null : null;
    const project = projects[enquiry.id] ?? null;
    const lead = isOwner ? leads[enquiry.id] ?? null : null;
    const skipped = isOwner && Object.hasOwn(skips, enquiry.id);
    const taskCount = counts[enquiry.id] ?? 0;
    const hasEmail = Boolean(enquiry.email?.trim());
    const step = enquiryStep({
      status, pipelineKnown, owner: isOwner, outbound: Boolean(outbound),
      documents: documentsFor, documentsKnown: isOwner ? !documentsUnavailable : false,
      quotePence, quoteSentOn: isOwner ? progress[enquiry.id]?.quote_sent_on ?? null : null,
      project, skipped, skippedAt: isOwner ? skips[enquiry.id] ?? null : null,
      hasEmail, receivedAt: enquiry.received_at, today
    });
    const flags = visibleEnquiryFlags(enquiryFlags({
      status, pipelineKnown, owner: isOwner, outbound: Boolean(outbound),
      documents: documentsFor, documentsKnown: isOwner ? !documentsUnavailable : false,
      quotePence, project, lead, skipped, taskCount, countsKnown: !countsError, hasEmail
    }), isOwner);
    return { enquiry, step, flags };
  });

  const filterCounts: Record<EnquiryFilter, number> = { all: rows.length, new: 0, active: 0, won: 0, lost: 0 };
  if (!pipelineError) {
    for (const row of rowsInfo) {
      const key = enquiryFilterOf(statusFor(row.enquiry.id));
      if (key !== 'unknown') filterCounts[key] += 1;
    }
  }
  const shownRows = pipelineError ? rowsInfo : rowsInfo.filter((row) =>
    filter === 'all' || enquiryFilterOf(statusFor(row.enquiry.id)) === filter);

  const selectedProgress = selected ? progress[selected.id] : undefined;
  const selectedObligation = selected ? obligations[selected.id] ?? null : null;
  const selectedDocs = selected && isOwner ? documentsByEnquiry[selected.id] ?? [] : [];
  const selectedLatest = newestQuoteDocument(selectedDocs);
  const selectedSendState = selected ? quoteSendState(selectedLatest, Boolean(outbound)) : 'no-document';
  const selectedProject = selected ? projects[selected.id] ?? null : null;
  const selectedLead = selected && isOwner ? leads[selected.id] ?? null : null;
  const selectedSkipped = Boolean(selected && isOwner && Object.hasOwn(skips, selected.id));
  const selectedStatus = selected ? statusFor(selected.id) : null;
  const selectedOpen = selectedStatus !== 'won' && selectedStatus !== 'lost';
  const selectedTaskCount = selected ? counts[selected.id] ?? 0 : 0;
  const selectedStep: EnquiryStep | null = selected ? enquiryStep({
    status: selectedStatus, pipelineKnown, owner: isOwner, outbound: Boolean(outbound),
    documents: selectedDocs, documentsKnown: isOwner ? !documentsUnavailable : false,
    quotePence: isOwner ? selectedProgress?.quote_pence ?? null : null,
    quoteSentOn: isOwner ? selectedProgress?.quote_sent_on ?? null : null,
    project: selectedProject, skipped: selectedSkipped, skippedAt: isOwner ? skips[selected.id] ?? null : null,
    hasEmail: Boolean(selected.email?.trim()), receivedAt: selected.received_at, today
  }) : null;
  const selectedFlags = selected ? visibleEnquiryFlags(enquiryFlags({
    status: selectedStatus, pipelineKnown, owner: isOwner, outbound: Boolean(outbound),
    documents: selectedDocs, documentsKnown: isOwner ? !documentsUnavailable : false,
    quotePence: isOwner ? selectedProgress?.quote_pence ?? null : null,
    project: selectedProject, lead: selectedLead, skipped: selectedSkipped,
    taskCount: selectedTaskCount, countsKnown: !countsError, hasEmail: Boolean(selected.email?.trim())
  }), isOwner) : [];
  const selectedTaskPrefill = selected ? new URLSearchParams({
    new: '1', enquiry: selected.id, reference: selected.reference,
    lane: enquiryLane(selected.enquiry_type), assignee: 'pam'
  }).toString() : '';
  const waitLabels: Record<EnquiryWait, string> = isOwner
    ? { owner: 'Waiting on you', customer: 'Waiting on the customer', worker: 'Waiting on the email worker', team: 'Waiting on the studio team', none: '' }
    : { owner: 'Waiting on the owner', customer: 'Waiting on the customer', worker: 'Waiting on the email worker', team: 'Waiting on the studio team', none: '' };

  let primaryAction: ReactNode = null;
  if (selected && selectedStep && !preview) {
    switch (selectedStep.action) {
      case 'pipeline':
        primaryAction = <button type="button" className="button" onClick={() => openPanel('pipeline')}>Update pipeline</button>;
        break;
      case 'quote':
        primaryAction = <button type="button" className="button" onClick={() => openPanel('quote')}>
          {selectedProgress?.quote_pence != null ? 'Update quote' : 'Record quote'}
        </button>;
        break;
      case 'proposal':
        primaryAction = <button type="button" className="button" onClick={() => openPanel('proposal')}>Create proposal PDF</button>;
        break;
      case 'send':
        primaryAction = <button type="button" className="button" onClick={() => openPanel('send')}>Preview and send</button>;
        break;
      case 'retry':
        primaryAction = <button type="button" className="button" onClick={() => {
          document.getElementById('quote-documents')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }}>Review the failed send</button>;
        break;
      case 'project':
        primaryAction = selectedProject
          ? <Link className="button" href={`/projects/${selectedProject.id}`}>Open project</Link>
          : <Link className="button" href={`/projects/new?enquiry=${encodeURIComponent(selected.id)}`}>Start a project</Link>;
        break;
      case 'task':
        primaryAction = <Link className="button" href={`/?${selectedTaskPrefill}#new-task`}>Start a task</Link>;
        break;
      case 'growth':
        primaryAction = isOwner ? <Link className="button" href="/growth#pipeline">Open Growth</Link> : null;
        break;
      case 'followups':
        primaryAction = isOwner ? <Link className="button" href="/follow-ups#due">Open Follow-ups</Link> : null;
        break;
    }
  }

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Own. Interior Design</p>
        <h1>Enquiries<span className="period" aria-hidden="true" /></h1>
        <p>Website submissions, contact details and studio briefs.</p>
      </div>
      <div className={styles.headStats} aria-label="Enquiry summary">
        <span><strong>{rows.length}</strong> in feed</span>
        {!pipelineError && <span><strong>{filterCounts.new}</strong> new</span>}
        {!pipelineError && <span><strong>{filterCounts.active}</strong> active</span>}
      </div>
    </header>
    {!preview && <SectionTabs section="clients" active="enquiries" owner={Boolean(owner)} />}

    {!selected && <NoticeStack notice={notice} mailNotice={mailNotice} pipelineError={pipelineError}
      countsError={countsError} documentsUnavailable={isOwner && documentsUnavailable} linksError={linksError} />}
    {requested && !selected && !unavailable && configured && <p className="notice" role="alert">This enquiry is unavailable.</p>}

    <section className="panel" aria-labelledby="enquiries-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Read-only feed</p><h2 id="enquiries-title">Website enquiries</h2></div>
      </div>
      {!configured
        ? <div className={styles.emptyState}>
          <p><strong>Enquiry feed not connected.</strong></p>
          <p>Connect the Own. website enquiry database in Integrations to see new work here.</p>
          {isOwner && !preview
            ? <Link className="button secondary" href="/integrations">Open Integrations</Link>
            : <p className={styles.hint}>Ask the studio owner to connect the enquiry feed in Integrations.</p>}
        </div>
        : unavailable
          ? <div className={styles.emptyState}>
            <p role="alert"><strong>The enquiry feed is unavailable.</strong></p>
            <p>Check the connection settings, then refresh the page.</p>
          </div>
          : rows.length === 0
            ? <p className="empty">There are no website enquiries in the feed yet. New submissions will appear here.</p>
            : <>
              {!pipelineError && <div className={styles.filters} role="group" aria-label="Filter enquiries">
                {enquiryFilters.map(({ key, label }) => <button key={key} type="button" className={styles.filterButton}
                  aria-pressed={filter === key} onClick={() => chooseFilter(key)}>
                  {label} <span className={styles.filterCount}>{filterCounts[key]}</span>
                </button>)}
              </div>}
              {shownRows.length === 0
                ? <div className={styles.emptyState}>
                  <p>No enquiries match this filter.</p>
                  <button type="button" className="button secondary" onClick={() => chooseFilter('all')}>Show all enquiries</button>
                </div>
                : <ul className={styles.list}>
                  {shownRows.map(({ enquiry, step, flags }) => <li key={enquiry.id}>
                    <Link href={detailHref(enquiry.id)} scroll={false} prefetch={false} className={styles.row}
                      aria-current={selected?.id === enquiry.id ? 'true' : undefined}>
                      <div className={styles.rowMain}>
                        <div className={styles.rowTop}>
                          <span className={styles.reference}>{enquiry.reference || 'No reference'}</span>
                          <span className={styles.stateChip} data-tone={step.tone}>{step.state}</span>
                        </div>
                        <strong className={styles.rowName}>{enquiry.contact_name || 'Website enquiry'}</strong>
                        <p className={styles.rowMeta}>
                          {enquiry.enquiry_type || 'Type not given'} · {enquiry.received_at
                            ? ukDate.format(new Date(enquiry.received_at)) : 'Received date unavailable'}
                        </p>
                        <p className={styles.rowSummary}>{enquirySummary(enquiry.brief)}</p>
                      </div>
                      <div className={styles.rowSide}>
                        <p className={styles.rowNext}><span>Next step</span>{step.nextStep}</p>
                        <Flags flags={flags} />
                        <span className={`text-link ${styles.rowOpen}`}>Open enquiry <ArrowRight size={15} aria-hidden /></span>
                      </div>
                    </Link>
                  </li>)}
                </ul>}
            </>}
    </section>

    {selected && <DrawerShell onClose={closeDrawer}>
      <div className={styles.drawerSheet}>
        <header className={styles.drawerHead}>
          <div>
            <p className="eyebrow">{selected.reference}{selected.status ? ` · ${selected.status}` : ''}</p>
            <h2 id="enquiry-title">
              {selected.contact_name
                ? <Link className="customer-link" href={customerHref(selected.contact_name, selected.email, preview)}>{selected.contact_name}</Link>
                : 'Website enquiry'}
            </h2>
            <p className={styles.drawerMeta}>
              {selected.enquiry_type || 'Type not given'} · {selected.received_at
                ? `Received ${ukDate.format(new Date(selected.received_at))}` : 'Received date unavailable'}
            </p>
          </div>
          <button type="button" className={styles.closeButton} onClick={closeDrawer} aria-label="Close enquiry"><X size={18} aria-hidden /></button>
        </header>
        <div className={styles.drawerBody}>
          <NoticeStack notice={notice} mailNotice={mailNotice} pipelineError={pipelineError}
            countsError={countsError} documentsUnavailable={isOwner && documentsUnavailable} linksError={linksError} />

          {selectedStep && <section className={styles.stepCard} data-tone={selectedStep.tone} aria-labelledby="enquiry-step-title">
            <div className={styles.stepTop}>
              <div>
                <p className="eyebrow">What this needs</p>
                <h3 id="enquiry-step-title">{selectedStep.state}</h3>
              </div>
              <div className={styles.stepTags}>
                {selectedStep.wait !== 'none' && <span className={styles.waitTag}><Clock3 size={12} aria-hidden /> {waitLabels[selectedStep.wait]}</span>}
                {selectedStep.ownerOnly && <span className={styles.ownerTag}>Owner only</span>}
              </div>
            </div>
            <p className={styles.stepReason}>{selectedStep.reason}</p>
            <p className={styles.stepNext}><span>Next step</span>{selectedStep.nextStep}</p>
            <div className={styles.stepActions}>
              {primaryAction}
              {preview && <span className={styles.hint}>Sample view. Save actions are hidden in preview.</span>}
              {!isOwner && !preview && <Link className="button secondary" href={`/?${selectedTaskPrefill}#new-task`}>Start a task</Link>}
            </div>
            <Flags flags={selectedFlags} />
          </section>}

          <section className={styles.section} aria-labelledby="enquiry-contact-title">
            <div className={styles.sectionHead}><h3 id="enquiry-contact-title">Contact</h3></div>
            <dl className={styles.contactGrid}>
              <div><dt>Email</dt><dd>{selected.email || 'Not on record'}</dd></div>
              <div><dt>Phone</dt><dd>{selected.phone || 'Not on record'}</dd></div>
              <div><dt>Business</dt><dd>{selected.company || 'Not on record'}</dd></div>
              <div><dt>Own. account</dt><dd>{accountLabels[selected.account_match]}{selected.account_status ? ` · ${selected.account_status}` : ''}</dd></div>
            </dl>
          </section>

          <section className={styles.section} aria-labelledby="enquiry-brief-title">
            <div className={styles.sectionHead}><h3 id="enquiry-brief-title">Enquiry brief</h3></div>
            <p className={`prose ${styles.brief}`}>{selected.brief || 'No brief was supplied with this enquiry.'}</p>
          </section>

          {selectedProgress?.owner_note && <section className={styles.section} aria-labelledby="enquiry-note-title">
            <div className={styles.sectionHead}><h3 id="enquiry-note-title">Owner’s note</h3></div>
            <p className={`prose ${styles.brief}`}>{selectedProgress.owner_note}</p>
          </section>}

          <section className={styles.section} aria-labelledby="enquiry-links-title">
            <div className={styles.sectionHead}><h3 id="enquiry-links-title">Studio team actions</h3></div>
            <div className={styles.linkRow}>
              {!preview && <Link className="button secondary" href={`/?${selectedTaskPrefill}#new-task`}>Start a task</Link>}
              {!preview && (selectedProject
                ? <Link className="button secondary" href={`/projects/${selectedProject.id}`}>Open project</Link>
                : <Link className="button secondary" href={`/projects/new?enquiry=${encodeURIComponent(selected.id)}`}>New project</Link>)}
              <Link className="button secondary" href={customerHref(selected.contact_name, selected.email, preview)}>Customer record</Link>
              {!preview && selectedTaskCount > 0 && !countsError && <Link className="button secondary"
                href={`/search?q=${encodeURIComponent(selected.reference)}`}>Search linked tasks</Link>}
              {!preview && isOwner && <Link className="button secondary" href="/follow-ups#due">Follow-ups</Link>}
            </div>
            {!isOwner && <p className={styles.hint}>Quote amounts, proposal PDFs and lead tools are owner only.</p>}
          </section>

          {isOwner && <section className={styles.ownerTools} aria-labelledby="enquiry-owner-title">
            <div className={styles.ownerHead}>
              <div><p className="eyebrow">Owner only</p><h3 id="enquiry-owner-title">Quote, proposal and lead</h3></div>
            </div>

            <div className={styles.toolCard}>
              <div className={styles.toolHead}>
                <div>
                  <p className="eyebrow">Pipeline</p>
                  <p><strong>{selectedStatus ? enquiryStatuses[selectedStatus] : 'Status unavailable'}</strong>
                    {!countsError && <small className="muted">{` · ${selectedTaskCount} linked ${selectedTaskCount === 1 ? 'task' : 'tasks'}`}</small>}</p>
                </div>
                {!preview && <div className={styles.toolActions}>
                  <button type="button" className="button secondary" onClick={() => openPanel('pipeline')}>Update pipeline</button>
                </div>}
              </div>
            </div>

            <div className={styles.toolCard} id="quote-section">
              <div className={styles.toolHead}>
                <div>
                  <p className="eyebrow">Quote</p>
                  {selectedProgress?.quote_pence != null
                    ? <p className={styles.toolValue}>{formatPounds(selectedProgress.quote_pence)}
                      <small>{selectedProgress.quote_sent_on ? ` · sent ${growthDate(selectedProgress.quote_sent_on)}` : ' · sent date not recorded'}</small></p>
                    : <p className="muted">No quote is recorded yet.</p>}
                </div>
                {!preview && selectedOpen && <div className={styles.toolActions}>
                  <button type="button" className="button secondary" onClick={() => openPanel('quote')}>
                    {selectedProgress?.quote_pence != null ? 'Update quote' : 'Record quote'}
                  </button>
                </div>}
              </div>
            </div>

            <div className={styles.toolCard} id="quote-documents">
              <div className={styles.toolHead}>
                <div>
                  <p className="eyebrow">Proposal PDF</p>
                  {selectedDocs.length > 0
                    ? <p className="muted">{selectedDocs.length} version{selectedDocs.length === 1 ? '' : 's'} stored for this enquiry.</p>
                    : <p className="muted">{documentsUnavailable
                      ? 'Proposal PDF state could not be loaded.'
                      : 'No proposal PDF is stored yet. The quote amount becomes the first line.'}</p>}
                </div>
                {!preview && <div className={styles.toolActions}>
                  {selectedLatest && selectedSendState === 'ready' && selectedOpen && <button type="button" className="button"
                    onClick={() => openPanel('send')}>Preview and send v{selectedLatest.version}</button>}
                  {selectedOpen && <button type="button" className="button secondary"
                    onClick={() => openPanel('proposal')}>Create version {(selectedLatest?.version ?? 0) + 1}</button>}
                </div>}
              </div>
              {selectedLatest && selectedSendState === 'email-off' && <p className={styles.hint}>
                Email sending is not configured. The PDF is saved and can be downloaded. {outboundIssue ?? 'Add the sending key in Integrations to queue it.'}
              </p>}
              {selectedDocs.length > 0 && <ul className={`quote-document-list ${styles.documentList}`}>
                {selectedDocs.map((document) => <li key={document.id}>
                  <div>
                    <strong>Version {document.version}</strong>
                    <small>{formatPounds(document.total_pence)} · sent {growthDate(document.sent_on)} · valid until {growthDate(document.valid_until)}</small>
                    {document.delivery_status && <small className="muted">Delivery: {mailDeliveryLabel(document.delivery_status)}</small>}
                    {document.status === 'attention' && document.failure_reason && <small className={styles.errorText}>{document.failure_reason}</small>}
                    {!preview && document.status === 'attention' && document.mail_id && <form action={retryMail}>
                      <input type="hidden" name="mail" value={document.mail_id} />
                      <input type="hidden" name="view" value="quote" />
                      <input type="hidden" name="enquiry" value={selected.id} />
                      <button className="button secondary">Retry send</button>
                    </form>}
                  </div>
                  <span className="status" data-status={document.status === 'sent' ? 'done' : document.status === 'attention' ? 'failed' : 'review'}>
                    {quoteDocumentStatusLabels[document.status]}
                  </span>
                  <a className="text-link" href={`/api/quotes/${document.id}`}>Download PDF</a>
                </li>)}
              </ul>}
            </div>

            <div className={styles.toolCard}>
              <div className={styles.toolHead}>
                <div>
                  <p className="eyebrow">Lead and growth</p>
                  {selectedSkipped
                    ? <p><strong>Not a lead</strong>{skips[selected.id] ? <small className="muted">{` · marked ${growthDate(skips[selected.id])}`}</small> : null}</p>
                    : selectedLead
                      ? <p><strong>{`Lead · ${enquiryLeadStages[selectedLead.stage] ?? selectedLead.stage}`}</strong>
                        <small className="muted">{` · ${selectedLead.valuePence != null ? formatPounds(selectedLead.valuePence) : 'value not set'}${selectedLead.nextOn ? ` · next ${growthDate(selectedLead.nextOn)}` : ''}`}</small></p>
                      : <p className="muted">{linksError ? 'Lead link could not be loaded.' : 'No lead record is linked yet.'}</p>}
                </div>
                {!preview && <div className={styles.toolActions}>
                  <Link className="button secondary" href="/growth#pipeline">Open Growth</Link>
                  {selectedOpen && !selectedSkipped && <button type="button" className="button secondary"
                    onClick={() => openPanel('lead')}>Mark as not a lead</button>}
                </div>}
              </div>
            </div>
          </section>}

          {!preview && <div className="rollout-panels">
            <section className="panel" id="response-panel" aria-labelledby="response-title">
              <div className="panel-heading"><div><p className="eyebrow">F03 · First response</p><h2 id="response-title">Response obligation</h2></div>
                {selectedObligation && <span className="status" data-status={selectedObligation.state === 'responded' ? 'done' : selectedObligation.state === 'breached' ? 'failed' : 'attention'}>{String(selectedObligation.state)}</span>}</div>
              {!flags?.F03 ? <p className="muted">F03 response obligations are not enabled.</p> : <>
                {selectedObligation ? <dl className="project-facts">
                  <div><dt>Received</dt><dd>{String(selectedObligation.received_at ?? '—')}</dd></div>
                  <div><dt>Due</dt><dd>{String(selectedObligation.due_at ?? '—')}</dd></div>
                  <div><dt>Urgent</dt><dd>{selectedObligation.urgent ? 'Yes — after 16:00' : 'No'}</dd></div>
                  <div><dt>State</dt><dd>{String(selectedObligation.state)}</dd></div>
                </dl> : <p className="muted">No response obligation yet. London working hours are 09:00–17:00. Leads arriving outside hours are due 10:00 the next working day; 12 leads at 10:00 all get the same-day deadline.</p>}
                <form action={recordResponseObligation} className="stack">
                  <input type="hidden" name="enquiry" value={selected.id} />
                  {!selectedObligation && <button className="button" name="action" value="create">Create response obligation</button>}
                  {selectedObligation && <>
                    <div className="project-buttons">
                      <button className="button secondary" name="action" value="acknowledge">Acknowledge</button>
                      <button className="button secondary" name="action" value="exclude">Exclude as spam</button>
                    </div>
                    <label>Response evidence<input name="evidence_ref" maxLength={200} placeholder="Call note, sent email reference or message ID" /></label>
                    <button className="button" name="action" value="respond">Record first response</button>
                  </>}
                </form>
                <p className="muted"><Link href="/follow-ups#due">Open the due list</Link></p>
              </>}
            </section>

            <section className="panel" id="qualification-panel" aria-labelledby="qualification-title">
              <div className="panel-heading"><div><p className="eyebrow">F09 · Qualification</p><h2 id="qualification-title">Lead fit and gaps</h2></div>
                {qualification && <span className="status" data-status={qualification.fit === 'match' ? 'done' : qualification.fit === 'conflict' ? 'failed' : 'attention'}>{String(qualification.fit)}</span>}</div>
              {!flags?.F09 ? <p className="muted">F09 qualification is not enabled.</p> : <>
                {qualification ? <>
                  <p><strong>{String(qualification.recommendation ?? 'manual_review')}</strong> · {String(qualification.fit)}</p>
                  {asArray(qualification.missing_keys).length > 0 && <p className="muted">Missing: {asArray(qualification.missing_keys).join(', ')}</p>}
                  {asArray(qualification.reasons).length > 0 && <p className="muted">Reasons: {asArray(qualification.reasons).join(', ')}</p>}
                  {qualification.override_reason ? <p className="notice">Owner override: {String(qualification.override_reason)}</p> : null}
                  <details><summary>Extracted facts and evidence</summary><pre className="muted">{JSON.stringify(qualification.facts ?? [], null, 2)}</pre></details>
                </> : <p className="muted">No qualification has been run. Staff can prepare; John resolves exceptions. Leads are never auto-rejected.</p>}
                <form action={runQualification} className="stack">
                  <input type="hidden" name="enquiry" value={selected.id} />
                  <label>Extra notes for this check<textarea name="notes" rows={2} maxLength={2000} placeholder="Optional context from a call or email" /></label>
                  {isOwner && <div className="form-grid">
                    <label>Owner override<select name="override_fit" defaultValue="match"><option value="match">Match</option><option value="clarification">Clarification</option><option value="conflict">Conflict</option><option value="manual">Manual</option></select></label>
                    <label>Override reason<input name="override_reason" maxLength={400} placeholder="Why the fit is changed" /></label>
                  </div>}
                  <button className="button secondary">Run qualification</button>
                </form>
              </>}
            </section>

            <section className="panel" id="proposal-panel" aria-labelledby="proposal-title">
              <div className="panel-heading"><div><p className="eyebrow">F12 · Proposal and fee pack</p><h2 id="proposal-title">Proposal basis</h2></div></div>
              {!flags?.F12 ? <p className="muted">F12 proposal compilation is not enabled.</p> : <>
                {brief ? <p className="muted">Brief v{String(brief.version)} · {brief.approved_by ? 'approved' : 'awaiting owner approval'}</p>
                  : <p className="muted">No consultation brief found. Capture and approve a brief in Bookings first.</p>}
                {proposalBases.length > 0 ? <ul className="quote-document-list">{proposalBases.map((row) => <li key={String(row.id)}>
                  <div><strong>Version {String(row.quote_version)} · {formatPence(Number(row.total_pence ?? 0))}</strong>
                    <small>{String(row.state)} · PDF proof {String(row.pdf_hash ?? '').slice(0, 12)}</small></div>
                  {isOwner && <form action={decideProposal} className="stack">
                    <input type="hidden" name="proposal" value={String(row.id)} />
                    <input type="hidden" name="enquiry" value={selected.id} />
                    <label>Decision evidence<input name="evidence_ref" maxLength={300} placeholder="Client acceptance email or note reference" /></label>
                    <div className="project-buttons">
                      <button className="button secondary" name="decision" value="queued">Approve to issue</button>
                      <button className="button secondary" name="decision" value="accepted">Record acceptance</button>
                      <button className="button secondary" name="decision" value="declined">Record decline</button>
                    </div>
                  </form>}
                </li>)}</ul> : <p className="muted">No proposal basis compiled yet.</p>}
                <details className="growth-edit"><summary>Compile proposal from approved brief</summary>
                  <form action={compileProposal} className="stack">
                    <input type="hidden" name="enquiry" value={selected.id} />
                    <label>Fee line description<input name="fee_description" maxLength={160} defaultValue={`Design services${selected.enquiry_type ? ` — ${selected.enquiry_type}` : ''}`} /></label>
                    <div className="form-grid">
                      <label>Quantity<input name="fee_quantity" inputMode="decimal" defaultValue="1" /></label>
                      <label>Unit price (£)<input name="fee_unit_price" inputMode="decimal" placeholder="125.00" /></label>
                    </div>
                    <p className="muted">The approved service policy supplies VAT and minimum rules. A stale brief or missing policy blocks issue.</p>
                    <button className="button secondary">Compile proposal</button>
                  </form>
                </details>
              </>}
            </section>
          </div>}
        </div>
      </div>
    </DrawerShell>}

    {selected && !preview && isOwner && panel === 'pipeline' && <PipelineModal enquiry={selected}
      progress={selectedProgress} filter={filter} onClose={closePanel} />}
    {selected && !preview && isOwner && panel === 'quote' && <QuoteModal enquiry={selected}
      progress={selectedProgress} today={today} filter={filter} onClose={closePanel} />}
    {selected && !preview && isOwner && panel === 'proposal' && <ProposalModal enquiry={selected}
      progress={selectedProgress} nextVersion={(selectedLatest?.version ?? 0) + 1} today={today}
      filter={filter} onClose={closePanel} />}
    {selected && !preview && isOwner && panel === 'send' && selectedLatest && selectedSendState === 'ready'
      && <SendModal enquiry={selected} document={selectedLatest} filter={filter} onClose={closePanel} />}
    {selected && !preview && isOwner && panel === 'lead' && <LeadModal enquiry={selected} filter={filter} onClose={closePanel} />}
  </>;
}
