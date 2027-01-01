'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import {
  ArrowRight, BookOpen, Check, FilePlus2, History, PenLine, Plus, RefreshCw, Send, Sparkles, X
} from 'lucide-react';
import {
  approvedBody, approvedRevision, authorLabel, documentKinds, documentNextStep, documentOrigin,
  documentStatuses, isKnowledgeId, isKnowledgePanel, knowledgeCounts, knowledgeCoverage, knowledgeDate,
  knowledgeExcerpt, pendingRevision, reviewImpact, revisionHeading, revisionStatuses,
  revisionsFor, writerDocumentKind, writerDocumentTitle, writerJobBody, writerNextStep, writerOrigin,
  writerStatusLabels, type DocumentRevision, type KnowledgeDocument, type KnowledgePanel,
  type SourceTaskSummary, type WriterDraft
} from '../../lib/knowledge';
import { askDocumentationWriter, createDocument, reviewDocument, reviseDocument } from './actions';
import styles from './knowledge.module.css';

export type { WriterDraft } from '../../lib/knowledge';

const notices: Record<string, { text: string; alert?: boolean }> = {
  created: { text: 'Document saved as needs review. Agents cannot use it until the owner approves it.' },
  revised: { text: 'Revision saved as needs review. The approved copy stays in use until the owner approves the revision.' },
  approved: { text: 'Approved for general use. Agents now use this version, and the earlier approved version stays on record as replaced.' },
  rejected: { text: 'Rejected. The reason is saved and the previous approved copy stays in use.' },
  'writer-queued': { text: 'Pat Mabaq has the job. The draft appears here when it is ready.' },
  waiting: { text: 'This task is waiting on Robin Banks. Answer the question before starting documentation.', alert: true },
  pending: { text: 'A revision is already waiting for review. The owner must decide it before another revision can be proposed.', alert: true },
  reason: { text: 'Give a short reason for rejecting (3 to 800 characters).', alert: true },
  invalid: { text: 'Check the required fields and their lengths.', alert: true },
  failed: { text: 'The change could not be saved. Refresh and try again.', alert: true },
  denied: { text: 'Only the studio owner can approve or reject documents.', alert: true }
};

const docPanels: KnowledgePanel[] = ['read', 'approve', 'reject', 'revise'];

type OpenState = { documentId: string | null; panel: KnowledgePanel | null; writerId: string | null };
const closedState: OpenState = { documentId: null, panel: null, writerId: null };

function stateFromUrl(): OpenState {
  const params = new URL(window.location.href).searchParams;
  const panel = params.get('panel');
  return {
    documentId: isKnowledgeId(params.get('document')) ? params.get('document') : null,
    panel: isKnowledgePanel(panel) ? panel : null,
    writerId: isKnowledgeId(params.get('writer')) ? params.get('writer') : null
  };
}

function SubmitButton({ children, pendingLabel, className = 'button' }: { children: ReactNode; pendingLabel: string; className?: string }) {
  const { pending } = useFormStatus();
  return <button className={className} type="submit" disabled={pending}>
    {pending ? pendingLabel : children}
  </button>;
}

function KnowledgeDialog({ eyebrow, title, titleId, meta, onClose, wide, children }: {
  eyebrow: string; title: string; titleId: string; meta?: ReactNode; onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      if (node.open) node.close();
    };
  }, []);
  return <dialog ref={ref} className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.sheet}>
      <header className={styles.sheetHead}>
        <div className={styles.sheetHeading}>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={titleId}>{title}</h2>
          {meta && <div className={styles.sheetMeta}>{meta}</div>}
        </div>
        <button type="button" className={styles.closeButton} onClick={onClose} aria-label="Close dialog"><X size={18} aria-hidden /></button>
      </header>
      <div className={styles.sheetBody}>{children}</div>
    </div>
  </dialog>;
}

function Compare({ current, proposed, currentLabel, proposedLabel }: {
  current: string | null; proposed: string; currentLabel: string; proposedLabel: string;
}) {
  return <div className={styles.compare}>
    <section className={styles.comparePane} aria-label={currentLabel}>
      <h3>{currentLabel}</h3>
      {current
        ? <pre className={styles.prose}>{current}</pre>
        : <p className={styles.emptyPane}>No approved copy exists yet. Agents have no approved reference for this document.</p>}
    </section>
    <section className={styles.comparePane} aria-label={proposedLabel}>
      <h3>{proposedLabel}</h3>
      <pre className={styles.prose}>{proposed}</pre>
    </section>
  </div>;
}

function StatusChip({ state, children }: { state: 'done' | 'review' | 'failed' | 'queued'; children: ReactNode }) {
  return <span className="status" data-status={state}>{children}</span>;
}

export function KnowledgeView({
  documents, revisions, drafts, draftsTotal, sourceTasks, authorNames, owner, viewer, notice,
  documentsError, revisionsError, draftsError, documentsIncomplete, revisionsIncomplete
}: {
  documents: KnowledgeDocument[]; revisions: DocumentRevision[]; drafts: WriterDraft[]; draftsTotal: number;
  sourceTasks: Record<string, SourceTaskSummary>; authorNames: Record<string, string>;
  owner: boolean; viewer: string; notice?: string;
  documentsError?: boolean; revisionsError?: boolean; draftsError?: boolean;
  documentsIncomplete?: boolean; revisionsIncomplete?: boolean;
}) {
  const searchParams = useSearchParams();
  const paramDocument = searchParams.get('document');
  const paramPanel = searchParams.get('panel');
  const paramWriter = searchParams.get('writer');
  const [open, setOpen] = useState<OpenState>(() => ({
    documentId: isKnowledgeId(paramDocument) ? paramDocument : null,
    panel: isKnowledgePanel(paramPanel) ? paramPanel : null,
    writerId: isKnowledgeId(paramWriter) ? paramWriter : null
  }));
  const triggerRef = useRef<HTMLElement | null>(null);
  const pushedRef = useRef(false);

  // Keep the open dialog in step with Back/Forward, shared links and server-action redirects.
  useEffect(() => {
    const sync = () => setOpen(stateFromUrl());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    const nextDocument = isKnowledgeId(paramDocument) ? paramDocument : null;
    const nextPanel = isKnowledgePanel(paramPanel) ? paramPanel : null;
    const nextWriter = isKnowledgeId(paramWriter) ? paramWriter : null;
    setOpen((current) => current.documentId === nextDocument && current.panel === nextPanel && current.writerId === nextWriter
      ? current : { documentId: nextDocument, panel: nextPanel, writerId: nextWriter });
  }, [paramDocument, paramPanel, paramWriter]);

  const writeUrl = (state: OpenState, mode: 'push' | 'replace') => {
    const url = new URL(window.location.href);
    url.searchParams.delete('document');
    url.searchParams.delete('panel');
    url.searchParams.delete('writer');
    if (state.panel) url.searchParams.set('panel', state.panel);
    if (state.documentId && state.panel && docPanels.includes(state.panel)) url.searchParams.set('document', state.documentId);
    if (state.writerId && state.panel === 'writer') url.searchParams.set('writer', state.writerId);
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (mode === 'push') window.history.pushState({ knowledgeDialog: true }, '', next);
    else window.history.replaceState({ ...(window.history.state ?? {}), knowledgeDialog: Boolean(state.panel) }, '', next);
  };

  const openDialog = (state: OpenState, trigger?: HTMLElement | null) => {
    if (trigger) triggerRef.current = trigger;
    pushedRef.current = true;
    writeUrl(state, 'push');
    setOpen(state);
  };

  const switchPanel = (state: OpenState) => {
    writeUrl(state, 'replace');
    setOpen(state);
  };

  const closeDialog = () => {
    const closeByBack = pushedRef.current && Boolean(window.history.state?.knowledgeDialog);
    pushedRef.current = false;
    setOpen(closedState);
    if (closeByBack) window.history.back();
    else writeUrl(closedState, 'replace');
    const target = triggerRef.current;
    triggerRef.current = null;
    window.setTimeout(() => {
      if (target && document.contains(target)) target.focus({ preventScroll: false });
    }, 0);
  };

  const byId = useMemo(() => new Map(documents.map((document) => [document.id, document])), [documents]);
  const coverage = useMemo(() => knowledgeCoverage(documents, revisions), [documents, revisions]);
  const counts = useMemo(() => knowledgeCounts(documents, revisions), [documents, revisions]);
  const reviews = useMemo(() => revisions
    .filter((revision) => revision.status === 'needs_review' && byId.has(revision.document_id))
    .sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at) || a.id.localeCompare(b.id)), [revisions, byId]);
  const reviewedDocs = useMemo(() => new Set(owner ? reviews.map((revision) => revision.document_id) : []), [owner, reviews]);
  const approvedDocs = documents.filter((document) => document.status === 'approved');
  const pendingDocs = documents.filter((document) => document.status !== 'approved' && !reviewedDocs.has(document.id));
  const draftsById = useMemo(() => new Map(drafts.map((draft) => [draft.id, draft])), [drafts]);

  const message = notice && Object.hasOwn(notices, notice) ? notices[notice] : null;
  const docPanel = open.panel && docPanels.includes(open.panel) ? open.panel : null;
  const openDoc = docPanel && open.documentId ? byId.get(open.documentId) ?? null : null;
  const openPending = openDoc ? pendingRevision(openDoc.id, revisions) : null;
  const openWriter = open.panel === 'writer' && open.writerId ? draftsById.get(open.writerId) ?? null : null;
  const missingDocument = Boolean(docPanel && open.documentId && !openDoc);
  const missingWriter = Boolean(open.panel === 'writer' && open.writerId && !openWriter);
  const reviseAllowed = (document: KnowledgeDocument) => document.version > 0 || owner || document.submitted_by === viewer;
  const openState = (documentId: string, panel: KnowledgePanel) => ({ documentId, panel, writerId: null });

  const provenance = (document: KnowledgeDocument) => {
    const origin = documentOrigin(document, sourceTasks);
    return origin.href
      ? <Link className={styles.inlineLink} href={origin.href} prefetch={false}>{origin.label} <ArrowRight size={12} aria-hidden /></Link>
      : <span>{origin.label}</span>;
  };

  const docActions = (document: KnowledgeDocument, pending: DocumentRevision | null, where: 'card' | 'dialog' = 'card') => {
    const moveTo = (panel: KnowledgePanel, trigger?: HTMLElement | null) => {
      if (where === 'dialog') switchPanel(openState(document.id, panel));
      else openDialog(openState(document.id, panel), trigger);
    };
    return <div className={styles.actions}>
      {owner && pending && <button type="button" className="button" onClick={(event) => moveTo('approve', event.currentTarget)}>
        <Check size={15} aria-hidden /> Approve…
      </button>}
      {owner && pending && <button type="button" className={`button secondary ${styles.danger}`} onClick={(event) => moveTo('reject', event.currentTarget)}>
        <X size={15} aria-hidden /> Reject…
      </button>}
      {where === 'card' && <button type="button" className="button secondary" onClick={(event) => openDialog(openState(document.id, 'read'), event.currentTarget)}>
        <BookOpen size={15} aria-hidden /> {pending ? 'Read and compare' : 'Read'}
      </button>}
      {!pending && reviseAllowed(document) && <button type="button" className="button secondary" onClick={(event) => moveTo('revise', event.currentTarget)}>
        <PenLine size={15} aria-hidden /> Propose a revision
      </button>}
    </div>;
  };

  // ---------- Dialogs ----------

  const readDialog = openDoc && open.panel === 'read' ? (() => {
    const history = revisionsFor(openDoc.id, revisions);
    const current = approvedRevision(openDoc, revisions);
    const latest = history[0] ?? null;
    const pending = openPending;
    const origin = documentOrigin(openDoc, sourceTasks);
    return <KnowledgeDialog key={`read-${openDoc.id}`} eyebrow="Knowledge document" titleId="knowledge-read-title"
      title={openDoc.title} wide onClose={closeDialog}
      meta={<span>{documentKinds[openDoc.kind]} · {documentStatuses[openDoc.status]} · version {openDoc.version} · added by {authorLabel(openDoc.submitted_by, viewer, authorNames)}</span>}>
      {openDoc.status === 'approved' ? <>
        <section className={styles.dialogSection} aria-labelledby="knowledge-read-approved">
          <h3 id="knowledge-read-approved">Approved copy in use · version {openDoc.version}</h3>
          <p className={styles.muted}>This is the text every agent receives as approved reference.</p>
          {approvedBody(openDoc, revisions)
            ? <pre className={styles.prose}>{approvedBody(openDoc, revisions)}</pre>
            : <p role="alert" className="notice">The approved text could not be loaded. Refresh to try again.</p>}
        </section>
        {pending && <section className={styles.dialogSection} aria-labelledby="knowledge-read-proposed">
          <h3 id="knowledge-read-proposed">Proposed revision {pending.revision} · waiting for {owner ? 'your decision' : 'the owner'}</h3>
          <p className={styles.muted}>Submitted by {authorLabel(pending.submitted_by, viewer, authorNames)} on {knowledgeDate(pending.submitted_at)}. Change note: {pending.change_note}.</p>
          <p className={styles.statusLine}>{documentNextStep(openDoc, revisions, owner).text}</p>
          <pre className={styles.prose}>{pending.body}</pre>
        </section>}
      </> : <>
        <section className={styles.dialogSection} aria-labelledby="knowledge-read-proposed">
          <h3 id="knowledge-read-proposed">{openDoc.status === 'rejected' ? 'Rejected text' : 'Proposed document · waiting for approval'}</h3>
          <p className={styles.muted}>{documentNextStep(openDoc, revisions, owner).text}</p>
          {latest
            ? <>
              <p className={styles.muted}>Revision {latest.revision} · by {authorLabel(latest.submitted_by, viewer, authorNames)} on {knowledgeDate(latest.submitted_at)}. Change note: {latest.change_note}.</p>
              <pre className={styles.prose}>{latest.body}</pre>
            </>
            : <p role="alert" className="notice">The document text could not be loaded. Refresh to try again.</p>}
        </section>
      </>}

      <section className={styles.dialogSection} aria-labelledby="knowledge-read-history">
        <h3 id="knowledge-read-history"><History size={15} aria-hidden /> Revision history</h3>
        {history.length === 0
          ? <p className={styles.muted}>{revisionsError ? 'Revision history is unavailable because revisions could not be loaded.' : 'No revisions are recorded yet.'}</p>
          : <ol className={styles.historyList}>
            {history.map((revision) => <li key={revision.id} className={styles.historyItem} data-current={revision.status === 'approved' && revision.revision === openDoc.version ? 'true' : undefined}>
              <div className={styles.historyTop}>
                <strong>Revision {revision.revision}</strong>
                <StatusChip state={revision.status === 'approved' ? 'done' : revision.status === 'rejected' ? 'failed' : revision.status === 'needs_review' ? 'review' : 'queued'}>
                  {revisionStatuses[revision.status]}
                </StatusChip>
                {revision.status === 'approved' && revision.revision === openDoc.version && <span className={styles.inUse}>In use by agents</span>}
              </div>
              <p>{revision.change_note}</p>
              <small>By {authorLabel(revision.submitted_by, viewer, authorNames)} · submitted {knowledgeDate(revision.submitted_at)}
                {revision.approved_at ? ` · approved ${knowledgeDate(revision.approved_at)}` : ''}
                {revision.status === 'rejected' ? ` · rejected ${knowledgeDate(revision.submitted_at)}` : ''}</small>
              {revision.review_note && <small>Owner note: {revision.review_note}</small>}
            </li>)}
          </ol>}
        {current && openDoc.version > 1 && <p className={styles.muted}>Version {openDoc.version} replaced the earlier approved copy{current.approved_at ? ` on ${knowledgeDate(current.approved_at)}` : ''}.</p>}
      </section>

      <section className={styles.dialogSection}>
        <h3>Source</h3>
        <p className={styles.muted}>{origin.href
          ? <>Traced to <Link className={styles.inlineLink} href={origin.href} prefetch={false}>{origin.label} <ArrowRight size={12} aria-hidden /></Link>.</>
          : <>{origin.label}. Added {knowledgeDate(openDoc.created_at)}.</>}</p>
      </section>

      {docActions(openDoc, openPending, 'dialog')}
      <div className={styles.actions}>
        <button type="button" className="button secondary" onClick={closeDialog}>Close</button>
      </div>
    </KnowledgeDialog>;
  })() : null;

  const approveDialog = openDoc && open.panel === 'approve' ? (() => {
    if (!openPending || !owner) return <KnowledgeDialog key={`approve-${openDoc.id}`} eyebrow="Owner decision" titleId="knowledge-approve-title"
      title={`Approve ${openDoc.title}`} onClose={closeDialog}>
      <p role="status" className="notice">{!owner ? 'Only the studio owner can approve documents.' : 'This revision is no longer waiting for a decision. Close this dialog to see the latest state.'}</p>
      <div className={styles.actions}><button type="button" className="button secondary" onClick={closeDialog}>Close</button></div>
    </KnowledgeDialog>;
    const impact = reviewImpact(openDoc, openPending, revisions);
    const current = impact.approved;
    return <KnowledgeDialog key={`approve-${openDoc.id}`} eyebrow="Owner decision" titleId="knowledge-approve-title"
      title={`Approve revision ${openPending.revision}`} wide onClose={closeDialog}
      meta={<span>{openDoc.title} · {documentKinds[openDoc.kind]} · submitted by {authorLabel(openPending.submitted_by, viewer, authorNames)} on {knowledgeDate(openPending.submitted_at)}</span>}>
      <div className={styles.impactBox}>
        <p><strong>What it affects:</strong> {impact.affected}</p>
        <p><strong>Change note:</strong> {openPending.change_note}</p>
        <p><strong>If you approve:</strong> {impact.isNew
          ? 'This becomes the first approved copy and agents can use it immediately.'
          : `Agents switch from version ${openDoc.version} to revision ${openPending.revision}. Version ${openDoc.version} stays on record as replaced.`}</p>
      </div>
      <Compare current={current?.body ?? null} proposed={openPending.body}
        currentLabel={current ? `Approved copy in use · version ${openDoc.version}` : 'Approved copy in use'}
        proposedLabel={`Proposed revision ${openPending.revision}`} />
      <form action={reviewDocument} className={`stack ${styles.decisionForm}`}>
        <input type="hidden" name="document" value={openDoc.id} />
        <input type="hidden" name="revision" value={openPending.revision} />
        <input type="hidden" name="decision" value="approve" />
        <label>Approval note (optional)
          <textarea name="note" rows={2} maxLength={800} placeholder="For example: checked against the agreed policy." />
        </label>
        <div className={styles.actions}>
          <SubmitButton pendingLabel="Approving…"><Check size={15} aria-hidden /> {impact.approveLabel}</SubmitButton>
          <button type="button" className="button secondary" onClick={closeDialog}>Cancel</button>
        </div>
      </form>
    </KnowledgeDialog>;
  })() : null;

  const rejectDialog = openDoc && open.panel === 'reject' ? (() => {
    if (!openPending || !owner) return <KnowledgeDialog key={`reject-${openDoc.id}`} eyebrow="Owner decision" titleId="knowledge-reject-title"
      title={`Reject ${openDoc.title}`} onClose={closeDialog}>
      <p role="status" className="notice">{!owner ? 'Only the studio owner can reject documents.' : 'This revision is no longer waiting for a decision. Close this dialog to see the latest state.'}</p>
      <div className={styles.actions}><button type="button" className="button secondary" onClick={closeDialog}>Close</button></div>
    </KnowledgeDialog>;
    const impact = reviewImpact(openDoc, openPending, revisions);
    return <KnowledgeDialog key={`reject-${openDoc.id}`} eyebrow="Owner decision" titleId="knowledge-reject-title"
      title={`Reject revision ${openPending.revision}`} wide onClose={closeDialog}
      meta={<span>{openDoc.title} · {documentKinds[openDoc.kind]} · submitted by {authorLabel(openPending.submitted_by, viewer, authorNames)}</span>}>
      <div className={styles.impactBox}>
        <p><strong>Change note:</strong> {openPending.change_note}</p>
        <p><strong>If you reject:</strong> {impact.isNew
          ? 'No approved copy exists, so agents keep no reference for this document. The author can revise and resubmit.'
          : `Agents keep using version ${openDoc.version}. The proposed revision is marked rejected and keeps your reason.`}</p>
      </div>
      <Compare current={impact.approved?.body ?? null} proposed={openPending.body}
        currentLabel={impact.approved ? `Approved copy in use · version ${openDoc.version}` : 'Approved copy in use'}
        proposedLabel={`Proposed revision ${openPending.revision}`} />
      <form action={reviewDocument} className={`stack ${styles.decisionForm}`}>
        <input type="hidden" name="document" value={openDoc.id} />
        <input type="hidden" name="revision" value={openPending.revision} />
        <input type="hidden" name="decision" value="reject" />
        <label>Reason for rejecting (required)
          <textarea name="note" rows={3} required minLength={3} maxLength={800} placeholder="Say what needs to change before this can be approved." />
        </label>
        <div className={styles.actions}>
          <SubmitButton className={`button ${styles.dangerSolid}`} pendingLabel="Rejecting…"><X size={15} aria-hidden /> Reject revision</SubmitButton>
          <button type="button" className="button secondary" onClick={closeDialog}>Cancel</button>
        </div>
      </form>
    </KnowledgeDialog>;
  })() : null;

  const reviseDialog = openDoc && open.panel === 'revise' ? (() => {
    const blocked = Boolean(openPending);
    const allowed = reviseAllowed(openDoc);
    const body = approvedBody(openDoc, revisions) ?? revisionsFor(openDoc.id, revisions)[0]?.body ?? '';
    return <KnowledgeDialog key={`revise-${openDoc.id}`} eyebrow="Propose a revision" titleId="knowledge-revise-title"
      title={openDoc.title} wide onClose={closeDialog}
      meta={<span>{documentKinds[openDoc.kind]} · {openDoc.status === 'approved' ? `agents use version ${openDoc.version}` : 'no approved copy yet'}</span>}>
      {blocked ? <p role="status" className="notice">
        Revision {openPending?.revision} is already waiting for the owner. You can propose another revision once it is decided.
      </p> : !allowed ? <p role="status" className="notice">
        Only the owner or the person who added this document can revise it before it is approved.
      </p> : <>
        <p className={styles.muted}>Your revision starts as Needs review. {openDoc.status === 'approved'
          ? `Agents keep using version ${openDoc.version} until the owner approves it.`
          : 'Agents cannot use this document until the owner approves the revision.'}</p>
        <form action={reviseDocument} className="stack">
          <input type="hidden" name="document" value={openDoc.id} />
          <label>Proposed text (Markdown or plain text)
            <textarea name="body" required maxLength={20000} rows={12} defaultValue={body} />
          </label>
          <label>What changed and why
            <input name="change_note" required minLength={3} maxLength={400} placeholder="For example: the refund window changed from 14 to 30 days." />
          </label>
          <div className={styles.actions}>
            <SubmitButton className="button secondary" pendingLabel="Saving…">Save revision for review</SubmitButton>
            <button type="button" className="button secondary" onClick={closeDialog}>Cancel</button>
          </div>
        </form>
      </>}
      {blocked && owner && openPending && <div className={styles.actions}>
        <button type="button" className="button" onClick={() => switchPanel(openState(openDoc.id, 'read'))}>Read and compare</button>
        <button type="button" className="button secondary" onClick={closeDialog}>Close</button>
      </div>}
      {blocked && !owner && <div className={styles.actions}><button type="button" className="button secondary" onClick={closeDialog}>Close</button></div>}
    </KnowledgeDialog>;
  })() : null;

  const addDialog = open.panel === 'add' ? <KnowledgeDialog key="add" eyebrow="New document" titleId="knowledge-add-title"
    title="Add a document" wide onClose={closeDialog}
    meta={<span>It starts as Needs review. Agents cannot use it until the owner approves it.</span>}>
    <form action={createDocument} className="stack">
      <label>Title<input name="title" required maxLength={160} placeholder="For example: How we handle a late drawing issue" /></label>
      <label>Kind<select name="kind" defaultValue="policy">
        {Object.entries(documentKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Document (Markdown or plain text)
        <textarea name="body" required maxLength={20000} rows={12} placeholder="State the rule or steps, who it applies to, and any limits." />
      </label>
      <label>What this is or why it exists
        <input name="change_note" required minLength={3} maxLength={400} placeholder="For example: agreed with the owner on 30 December." />
      </label>
      <div className={styles.actions}>
        <SubmitButton pendingLabel="Saving…"><FilePlus2 size={15} aria-hidden /> Save as needs review</SubmitButton>
        <button type="button" className="button secondary" onClick={closeDialog}>Cancel</button>
      </div>
    </form>
  </KnowledgeDialog> : null;

  const askDialog = open.panel === 'ask' ? <KnowledgeDialog key="ask" eyebrow="Documentation writer" titleId="knowledge-ask-title"
    title="Ask Pat Mabaq for a document" wide onClose={closeDialog}
    meta={<span>Pat Mabaq drafts a document from a decision or a question gap. It comes back as a writer job.</span>}>
    <form action={askDocumentationWriter} className="stack">
      <label>Title<input name="title" required maxLength={160} placeholder="How we handle a late drawing issue" /></label>
      <label>What the writer needs to know
        <textarea name="detail" required maxLength={8000} rows={8} placeholder="The decision, who made it, the steps, and any limits. Leave out customer names and email addresses." />
      </label>
      <p className={styles.muted}>The draft is not approved and no agent uses it until it is saved as a document and the owner approves it.</p>
      <div className={styles.actions}>
        <SubmitButton pendingLabel="Sending…"><Send size={15} aria-hidden /> Send to Pat Mabaq</SubmitButton>
        <button type="button" className="button secondary" onClick={closeDialog}>Cancel</button>
      </div>
    </form>
  </KnowledgeDialog> : null;

  const writerDialog = open.panel === 'writer' ? (() => {
    if (!openWriter) return <KnowledgeDialog key="writer-missing" eyebrow="Documentation writer" titleId="knowledge-writer-title"
      title="Writer job" onClose={closeDialog}>
      <p role="status" className="notice">That writer job is not open any more. Close this dialog to see the latest jobs.</p>
      <div className={styles.actions}><button type="button" className="button secondary" onClick={closeDialog}>Close</button></div>
    </KnowledgeDialog>;
    const body = writerJobBody(openWriter);
    const origin = writerOrigin(openWriter);
    const title = writerDocumentTitle(openWriter);
    return <KnowledgeDialog key={`writer-${openWriter.id}`} eyebrow="Documentation writer" titleId="knowledge-writer-title"
      title={openWriter.title} wide onClose={closeDialog}
      meta={<span>{writerStatusLabels[openWriter.status]} · {origin.label}{openWriter.created_at ? ` · ${knowledgeDate(openWriter.created_at)}` : ''}</span>}>
      <section className={styles.dialogSection} aria-labelledby="knowledge-writer-request">
        <h3 id="knowledge-writer-request">The request</h3>
        <p className={styles.muted}>{openWriter.detail}</p>
        {origin.sourceTask && <p className={styles.muted}>Source task: <Link className={styles.inlineLink} href={`/?task=${origin.sourceTask}#review`} prefetch={false}>Open the task in Today <ArrowRight size={12} aria-hidden /></Link></p>}
      </section>
      <section className={styles.dialogSection} aria-labelledby="knowledge-writer-draft">
        <h3 id="knowledge-writer-draft">The draft</h3>
        {body
          ? <>
            <p className={styles.statusLine}>{writerNextStep(openWriter)}</p>
            <pre className={styles.prose}>{body}</pre>
          </>
          : <p role="status" className="notice">{writerNextStep(openWriter)}</p>}
      </section>
      {body && <section className={styles.dialogSection} aria-labelledby="knowledge-writer-save">
        <h3 id="knowledge-writer-save">Save as a review document</h3>
        <p className={styles.muted}>This creates a document as Needs review. The owner approves it before any agent can use it.</p>
        <form action={createDocument} className="stack">
          <input type="hidden" name="source_task" value={openWriter.id} />
          <label>Title<input name="title" required maxLength={160} defaultValue={title} /></label>
          <label>Kind<select name="kind" defaultValue={writerDocumentKind(openWriter)}>
            {Object.entries(documentKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label>Document<textarea name="body" required maxLength={20000} rows={10} defaultValue={body} /></label>
          <label>What changed or why this exists
            <input name="change_note" required minLength={3} maxLength={400}
              defaultValue={origin.questionGap ? 'Created from a customer question gap request.' : 'Created from a documentation writer draft.'} />
          </label>
          <div className={styles.actions}>
            <SubmitButton className="button secondary" pendingLabel="Saving…"><FilePlus2 size={15} aria-hidden /> Save as needs review</SubmitButton>
            <button type="button" className="button secondary" onClick={closeDialog}>Cancel</button>
          </div>
        </form>
      </section>}
      {!body && <div className={styles.actions}><button type="button" className="button secondary" onClick={closeDialog}>Close</button></div>}
    </KnowledgeDialog>;
  })() : null;

  const activeDialog = readDialog ?? approveDialog ?? rejectDialog ?? addDialog ?? askDialog ?? writerDialog ?? reviseDialog;
  const pageAlert = missingDocument
    ? 'That document is not available. It may have been removed, or the link is out of date.'
    : missingWriter ? 'That writer job is not open any more.' : null;

  return <>
    <header className={`page-heading ${styles.heading}`}>
      <div>
        <p className="eyebrow">Company knowledge</p>
        <h1>Knowledge<span className="period" aria-hidden="true" /></h1>
        <p>Policy, terms and process notes that every agent reads. Only an approved version reaches an agent.</p>
      </div>
      <div className={styles.headActions}>
        <Link className="button secondary" href="/knowledge/regulations">Regulation library</Link>
        <button type="button" className="button secondary" onClick={(event) => openDialog({ documentId: null, writerId: null, panel: 'ask' }, event.currentTarget)}>
          <Sparkles size={15} aria-hidden /> Ask Pat Mabaq
        </button>
        <button type="button" className="button" onClick={(event) => openDialog({ documentId: null, writerId: null, panel: 'add' }, event.currentTarget)}>
          <Plus size={15} aria-hidden /> Add a document
        </button>
      </div>
    </header>

    {message && <p role={message.alert ? 'alert' : 'status'} className="notice">{message.text}</p>}
    {pageAlert && <p role="alert" className="notice">{pageAlert}</p>}
    {!owner && <p className={styles.roleNote}>You can read approved documents and submit new ones or revisions. Only the studio owner approves or rejects a document.</p>}

    <section className={`panel ${styles.panel}`} id="knowledge-coverage" aria-labelledby="knowledge-coverage-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Reference coverage</p><h2 id="knowledge-coverage-title">What agents can use</h2></div>
        {documentsError ? <StatusChip state="failed">Unavailable</StatusChip>
          : <StatusChip state={counts.uncovered > 0 ? 'review' : 'done'}>{counts.covered} of {coverage.length} topics covered</StatusChip>}
      </div>
      <p className={styles.lead}>Agents read only approved versions. A topic without an approved document has no reference, so they are told not to invent one.</p>
      {documentsError
        ? <p role="alert" className="notice">Coverage could not be checked because documents did not load. Refresh to try again.</p>
        : <ul className={styles.coverageGrid}>
          {coverage.map((row) => <li key={row.kind} className={styles.coverageCard} data-state={row.state}>
            <StatusChip state={row.state === 'covered' ? 'done' : row.state === 'awaiting' ? 'review' : 'failed'}>
              {row.state === 'covered' ? 'In use' : row.state === 'awaiting' ? 'Waiting for approval' : 'No approved copy'}
            </StatusChip>
            <strong>{row.label}</strong>
            <p>{row.detail}</p>
          </li>)}
        </ul>}
      {documentsIncomplete && <p role="status" className={styles.note}>Showing the first {documents.length} documents. More records exist in the database.</p>}
    </section>

    {owner && <section className={`panel ${styles.panel}`} id="knowledge-review" aria-labelledby="knowledge-review-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Owner review</p><h2 id="knowledge-review-title">Needs your review</h2></div>
        {revisionsError || documentsError ? <StatusChip state="failed">Unavailable</StatusChip> : <StatusChip state={counts.waiting > 0 ? 'review' : 'done'}>{counts.waiting} waiting</StatusChip>}
      </div>
      <p className={styles.lead}>Approve a document for general use, or reject it with a reason. Nothing changes for agents until you decide.</p>
      {documentsError || revisionsError
        ? <p role="alert" className="notice">Reviews could not be loaded because {documentsError ? 'documents' : 'revision text'} did not load. Refresh to try again.</p>
        : reviews.length === 0
          ? <p className="empty">Nothing is waiting for your review. New documents and revisions appear here.</p>
          : <div className={styles.cardGrid}>
            {reviews.map((revision) => {
              const document = byId.get(revision.document_id);
              if (!document) return null;
              const impact = reviewImpact(document, revision, revisions);
              return <article className={`${styles.card} ${styles.reviewCard}`} id={`review-${revision.id}`} key={revision.id}>
                <div className={styles.cardTop}>
                  <p className="eyebrow">{documentKinds[document.kind]} · {revisionHeading(document, revision)}</p>
                  <StatusChip state="review">Needs your review</StatusChip>
                </div>
                <h3>{document.title}</h3>
                <p className={styles.meta}>By {authorLabel(revision.submitted_by, viewer, authorNames)} · {knowledgeDate(revision.submitted_at)}</p>
                <p className={styles.changeNote}><strong>What changed:</strong> {revision.change_note}</p>
                <p className={styles.impact}><strong>What it affects:</strong> {impact.affected}</p>
                <p className={styles.blocked}><strong>Blocked until you decide:</strong> {impact.blocked}</p>
                <p className={styles.excerpt}>{knowledgeExcerpt(revision.body, 180)}</p>
                <div className={styles.actions}>
                  <button type="button" className="button" onClick={(event) => openDialog(openState(document.id, 'approve'), event.currentTarget)}>
                    <Check size={15} aria-hidden /> Approve…
                  </button>
                  <button type="button" className={`button secondary ${styles.danger}`} onClick={(event) => openDialog(openState(document.id, 'reject'), event.currentTarget)}>
                    <X size={15} aria-hidden /> Reject…
                  </button>
                  <button type="button" className="button secondary" onClick={(event) => openDialog(openState(document.id, 'read'), event.currentTarget)}>
                    <BookOpen size={15} aria-hidden /> Read and compare
                  </button>
                </div>
              </article>;
            })}
          </div>}
      {revisionsIncomplete && <p role="status" className={styles.note}>Showing the newest {revisions.length} revisions. Older revisions may exist.</p>}
    </section>}

    <section className={`panel ${styles.panel}`} id="knowledge-approved" aria-labelledby="knowledge-approved-title">
      <div className="panel-heading">
        <div><p className="eyebrow">General use</p><h2 id="knowledge-approved-title">Approved for general use</h2></div>
        {documentsError ? <StatusChip state="failed">Unavailable</StatusChip> : <StatusChip state={approvedDocs.length > 0 ? 'done' : 'queued'}>{approvedDocs.length} approved</StatusChip>}
      </div>
      <p className={styles.lead}>These are the exact approved versions agents receive as reference. Approving a new revision replaces the old one at once.</p>
      {documentsError
        ? <p role="alert" className="notice">Approved documents could not be loaded. Refresh to try again.</p>
        : approvedDocs.length === 0
          ? <p className="empty">No documents are approved for general use yet. Add a document or ask Pat Mabaq to draft one, then approve it.</p>
          : <div className={styles.cardGrid}>
            {approvedDocs.map((document) => {
              const body = approvedBody(document, revisions);
              const current = approvedRevision(document, revisions);
              const pending = pendingRevision(document.id, revisions);
              const next = documentNextStep(document, revisions, owner);
              const history = revisionsFor(document.id, revisions);
              const rejectedAttempt = history.find((revision) => revision.status === 'rejected' && revision.revision > document.version) ?? null;
              return <article className={styles.card} id={`knowledge-${document.id}`} key={document.id}>
                <div className={styles.cardTop}>
                  <p className="eyebrow">{documentKinds[document.kind]} · version {document.version}</p>
                  <StatusChip state="done">In use by agents</StatusChip>
                </div>
                <h3>{document.title}</h3>
                <p className={styles.meta}>Approved {knowledgeDate(current?.approved_at ?? document.updated_at)} · added by {authorLabel(document.submitted_by, viewer, authorNames)}</p>
                {document.version > 1 && <p className={styles.note}>Version {document.version} replaced the earlier approved copy{current?.approved_at ? ` on ${knowledgeDate(current.approved_at)}` : ''}.</p>}
                {body
                  ? <p className={styles.excerpt}>{knowledgeExcerpt(body, 200)}</p>
                  : revisionsError
                    ? <p role="alert" className="notice">The approved text could not be loaded. Refresh to try again.</p>
                    : <p role="alert" className="notice">The approved text is missing for version {document.version}. Ask the owner to check it.</p>}
                {pending
                  ? <p className={styles.pendingLine} role="status">
                    <strong>{owner ? `Revision ${pending.revision} is waiting for your decision.` : `Revision ${pending.revision} is waiting for the owner.`}</strong> Agents still use version {document.version}.
                  </p>
                  : <p className={styles.statusLine}><strong>Next step:</strong> {next.text}</p>}
                {rejectedAttempt && <p className={styles.note}>Revision {rejectedAttempt.revision} was rejected{rejectedAttempt.review_note ? `: ${rejectedAttempt.review_note}` : ''}. Agents still use version {document.version}.</p>}
                <p className={styles.origin}>{provenance(document)}</p>
                <div className={styles.actions}>
                  {docActions(document, pending)}
                </div>
              </article>;
            })}
          </div>}
      {revisionsIncomplete && <p role="status" className={styles.note}>Showing the newest {revisions.length} revisions. Older history may exist.</p>}
    </section>

    <section className={`panel ${styles.panel}`} id="knowledge-pending" aria-labelledby="knowledge-pending-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Not yet in use</p><h2 id="knowledge-pending-title">Awaiting a decision or rejected</h2></div>
        {documentsError ? <StatusChip state="failed">Unavailable</StatusChip> : <StatusChip state={pendingDocs.length > 0 ? 'review' : 'queued'}>{pendingDocs.length} {pendingDocs.length === 1 ? 'document' : 'documents'}</StatusChip>}
      </div>
      <p className={styles.lead}>New documents wait here until the owner approves them. A rejected document keeps its reason and stays out of agent reference.</p>
      {documentsError
        ? <p role="alert" className="notice">Documents waiting for a decision could not be loaded. Refresh to try again.</p>
        : pendingDocs.length === 0
          ? <p className="empty">{owner ? 'No rejected documents.' : 'No documents of yours are waiting for a decision.'}</p>
          : <div className={styles.cardGrid}>
            {pendingDocs.map((document) => {
              const next = documentNextStep(document, revisions, owner);
              const latest = revisionsFor(document.id, revisions)[0] ?? null;
              return <article className={styles.card} id={`knowledge-${document.id}`} key={document.id}>
                <div className={styles.cardTop}>
                  <p className="eyebrow">{documentKinds[document.kind]}</p>
                  <StatusChip state={document.status === 'rejected' ? 'failed' : 'review'}>{documentStatuses[document.status]}</StatusChip>
                </div>
                <h3>{document.title}</h3>
                <p className={styles.meta}>By {authorLabel(document.submitted_by, viewer, authorNames)}{latest ? ` · ${knowledgeDate(latest.submitted_at)}` : ` · ${knowledgeDate(document.created_at)}`}</p>
                {latest && <p className={styles.changeNote}><strong>What changed:</strong> {latest.change_note}</p>}
                {document.status === 'rejected' && document.review_note && <p className={styles.blocked}><strong>Reason given:</strong> {document.review_note}</p>}
                <p className={styles.statusLine}><strong>Next step:</strong> {next.text}</p>
                {latest
                  ? <p className={styles.excerpt}>{knowledgeExcerpt(latest.body, 180)}</p>
                  : revisionsError && <p role="alert" className="notice">The document text could not be loaded.</p>}
                <p className={styles.origin}>{provenance(document)}</p>
                <div className={styles.actions}>
                  {docActions(document, document.status === 'needs_review' ? latest : null)}
                </div>
              </article>;
            })}
          </div>}
    </section>

    <section className={`panel ${styles.panel}`} id="knowledge-writer" aria-labelledby="knowledge-writer-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Documentation writer</p><h2 id="knowledge-writer-title">Writer jobs</h2></div>
        {draftsError ? <StatusChip state="failed">Unavailable</StatusChip> : <StatusChip state={drafts.length > 0 ? 'review' : 'queued'}>{draftsTotal} open</StatusChip>}
      </div>
      <p className={styles.lead}>Pat Mabaq drafts a document from a decision or a question gap. Save a finished draft as a review document, then the owner approves it.</p>
      {draftsError
        ? <p role="alert" className="notice">Writer jobs could not be loaded. Refresh to try again.</p>
        : drafts.length === 0
          ? <p className="empty">No open writing jobs. Ask Pat Mabaq when the team decides something worth documenting.</p>
          : <div className={styles.cardGrid}>
            {drafts.map((draft) => {
              const body = writerJobBody(draft);
              const origin = writerOrigin(draft);
              return <article className={styles.card} id={`writer-${draft.id}`} key={draft.id}>
                <div className={styles.cardTop}>
                  <p className="eyebrow">{origin.label}{draft.created_at ? ` · ${knowledgeDate(draft.created_at)}` : ''}</p>
                  <StatusChip state={draft.status === 'failed' ? 'failed' : draft.status === 'review' ? 'done' : 'review'}>{writerStatusLabels[draft.status]}</StatusChip>
                </div>
                <h3>{draft.title}</h3>
                <p className={styles.excerpt}>{knowledgeExcerpt(draft.detail, 200)}</p>
                <p className={styles.statusLine}><strong>Next step:</strong> {writerNextStep(draft)}</p>
                <p className={styles.origin}>
                  {origin.sourceTask && <Link className={styles.inlineLink} href={`/?task=${origin.sourceTask}#review`} prefetch={false}>Open the source task in Today <ArrowRight size={12} aria-hidden /></Link>}
                  {origin.questionGap && owner && <Link className={styles.inlineLink} href="/questions" prefetch={false}>Open customer questions <ArrowRight size={12} aria-hidden /></Link>}
                </p>
                <div className={styles.actions}>
                  <button type="button" className={body ? 'button' : 'button secondary'}
                    onClick={(event) => openDialog({ documentId: null, writerId: draft.id, panel: 'writer' }, event.currentTarget)}>
                    <PenLine size={15} aria-hidden /> {body ? 'Open draft' : 'View request'}
                  </button>
                </div>
              </article>;
            })}
          </div>}
      {!draftsError && draftsTotal > drafts.length && <p role="status" className={styles.note}>Showing the {drafts.length} newest jobs of {draftsTotal}. Older jobs stay in Today.</p>}
      <div className={styles.actions}>
        <button type="button" className="button secondary" onClick={(event) => openDialog({ documentId: null, writerId: null, panel: 'ask' }, event.currentTarget)}>
          <Sparkles size={15} aria-hidden /> Ask Pat Mabaq for a document
        </button>
      </div>
    </section>

    <section className={`panel ${styles.panel}`} id="knowledge-new" aria-labelledby="knowledge-new-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Write it down</p><h2 id="knowledge-new-title">Add a document</h2></div>
      </div>
      <p className={styles.lead}>Publish a policy, terms, process note or guide for the agents to use as reference. It waits for the owner’s approval before any agent can use it.</p>
      <div className={styles.actions}>
        <button type="button" className="button" onClick={(event) => openDialog({ documentId: null, writerId: null, panel: 'add' }, event.currentTarget)}>
          <Plus size={15} aria-hidden /> Add a document
        </button>
        <Link className="button secondary" href="/questions" prefetch={false}>Customer questions <ArrowRight size={15} aria-hidden /></Link>
        <span className={styles.ruleNote}><RefreshCw size={13} aria-hidden /> Approving or rejecting refreshes this list. Agents read approved versions only.</span>
      </div>
    </section>

    {activeDialog}
  </>;
}
