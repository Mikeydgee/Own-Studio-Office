import { BookOpen, Check, FilePlus2, PenLine, Send, X } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { documentKinds, documentStatuses, approvedBody, knowledgeDate, pendingRevision, revisionsFor, type DocumentRevision, type KnowledgeDocument } from '../../lib/knowledge';
import { askDocumentationWriter, createDocument, reviewDocument, reviseDocument } from './actions';

export interface WriterDraft {
  id: string;
  title: string;
  detail: string;
  status: 'queued' | 'running' | 'review' | 'failed';
  draft_sections?: { draft?: string } | null;
  result: string | null;
}

const notices: Record<string, string> = {
  created: 'Document saved as needs review. Agents cannot use it until the owner approves it.',
  revised: 'Revision saved as needs review. The approved copy stays in use until the owner approves the revision.',
  approved: 'Revision approved. Agents now use this version.',
  rejected: 'Revision rejected. The previous approved copy stays in use.',
  'writer-queued': 'The documentation writer has the job.',
  waiting: 'This task is waiting on Robin Banks. Answer the question before starting documentation.',
  invalid: 'Check the required fields and their lengths.',
  failed: 'The change could not be saved. Refresh and try again.',
  denied: 'Only the studio owner can approve documents.'
};

const alertNotices = new Set(['invalid', 'failed', 'denied', 'waiting']);

function WriterDraftCard({ draft }: { draft: WriterDraft }) {
  const body = draft.draft_sections?.draft || draft.result || '';
  return <article className="panel integration">
    <div className="integration-head"><PenLine size={19} strokeWidth={1.6} aria-hidden />
      <span className="status" data-status={draft.status}>{draft.status === 'review' ? 'Draft ready' : draft.status}</span></div>
    <h3>{draft.title}</h3>
    <p className="muted">Source: {draft.detail.slice(0, 240)}</p>
    {body ? <details className="mail"><summary>Read the writer’s draft</summary><pre className="prose">{body}</pre></details>
      : <p className="muted">The writer is still working. The draft appears here when it is ready.</p>}
    {body && <details className="integration-settings">
      <summary>Save as a review document</summary>
      <form className="stack" action={createDocument}>
        <input type="hidden" name="source_task" value={draft.id} />
        <label>Title<input name="title" required maxLength={160} defaultValue={draft.title.replace(/^Document the decision: /, '').slice(0, 160)} /></label>
        <label>Kind<select name="kind" defaultValue="process">{Object.entries(documentKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Document<textarea name="body" required maxLength={20000} rows={10} defaultValue={body} /></label>
        <label>What changed or why this exists<input name="change_note" required minLength={3} maxLength={400} defaultValue="Created from a documentation writer draft." /></label>
        <button className="button secondary">Save as needs review</button>
      </form>
    </details>}
  </article>;
}

export function KnowledgeView({ documents, revisions, drafts, owner, viewer, notice, unavailable }: {
  documents: KnowledgeDocument[]; revisions: DocumentRevision[]; drafts: WriterDraft[];
  owner: boolean; viewer: string; notice?: string; unavailable?: boolean;
}) {
  const approved = documents.filter((document) => document.status === 'approved');
  const waiting = revisions.filter((revision) => revision.status === 'needs_review');
  const pending = documents.filter((document) => document.status !== 'approved');
  const byId = new Map(documents.map((document) => [document.id, document]));

  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Company knowledge</p><h1>Knowledge<span className="period" aria-hidden="true" /></h1>
        <p>Policy, terms and process notes that every agent can read.</p></div>
      <BookOpen size={22} strokeWidth={1.5} aria-hidden />
    </header>
    <SectionTabs section="studio" active="knowledge" owner={owner} />
    {notice && Object.hasOwn(notices, notice) && <p role={alertNotices.has(notice) ? 'alert' : 'status'} className="notice">{notices[notice]}</p>}
    {unavailable && <p role="alert" className="notice">Knowledge could not be loaded. Refresh to try again.</p>}

    <section className="panel" aria-labelledby="knowledge-rule">
      <h2 id="knowledge-rule">How approval works</h2>
      <p className="prose">A new document or revision starts as <strong>needs review</strong>. Agents use only an approved version.
        The owner approves each revision. A revision keeps its change note, so the history shows what changed and when.</p>
      <p className="muted">Documents stay in the Desk’s private database. They are not stored in GitHub.</p>
    </section>

    {owner && waiting.length > 0 && <section className="panel" aria-labelledby="knowledge-review">
      <h2 id="knowledge-review">Needs your review</h2>
      <p>Approve a document for general use, or reject it with a reason.</p>
      <div className="integrations-grid">
        {waiting.map((revision) => {
          const document = byId.get(revision.document_id);
          if (!document) return null;
          return <article className="panel integration" key={revision.id}>
            <p className="eyebrow">{documentKinds[document.kind]} · revision {revision.revision}</p>
            <h3>{document.title}</h3>
            <p className="muted">{revision.change_note}</p>
            <details className="mail"><summary>Read the proposed text</summary><pre className="prose">{revision.body}</pre></details>
            <form className="stack" action={reviewDocument}>
              <input type="hidden" name="document" value={document.id} />
              <input type="hidden" name="revision" value={revision.revision} />
              <label>Review note<input name="note" maxLength={800} placeholder="Optional reason for the decision" /></label>
              <div className="project-buttons">
                <button className="button" name="decision" value="approve"><Check size={15} aria-hidden /> Approve for general use</button>
                <button className="button secondary" name="decision" value="reject"><X size={15} aria-hidden /> Reject</button>
              </div>
            </form>
          </article>;
        })}
      </div>
    </section>}

    <section className="panel" aria-labelledby="knowledge-approved">
      <h2 id="knowledge-approved">Approved for general use</h2>
      {approved.length ? <div className="integrations-grid">
        {approved.map((document) => {
          const body = approvedBody(document, revisions);
          const history = revisionsFor(document.id, revisions);
          const pendingVersion = pendingRevision(document.id, revisions);
          return <article className="panel integration" key={document.id} id={`knowledge-${document.id}`}>
            <div className="integration-head"><FilePlus2 size={19} strokeWidth={1.6} aria-hidden />
              <span className="status" data-status="done">{documentKinds[document.kind]}</span></div>
            <h3>{document.title}</h3>
            <p className="muted">Version {document.version} · updated {knowledgeDate(document.updated_at)}</p>
            {body ? <details className="mail"><summary>Read</summary><pre className="prose">{body}</pre></details>
              : <p role="alert">The approved text could not be loaded.</p>}
            {pendingVersion && <p className="notice">Revision {pendingVersion.revision} is waiting for owner approval. Agents still use version {document.version}.</p>}
            {history.length > 1 && <details className="mail"><summary>Revision history</summary>
              <ol className="project-activity">{history.map((revision) => <li key={revision.id}>
                <strong>Revision {revision.revision} · {revision.status.replace('_', ' ')}</strong>
                <span>{revision.change_note}</span>
                <small className="muted">{knowledgeDate(revision.submitted_at)}{revision.approved_at ? ` · approved ${knowledgeDate(revision.approved_at)}` : ''}</small>
              </li>)}</ol>
            </details>}
            <details className="integration-settings">
              <summary>Add a revision</summary>
              <form className="stack" action={reviseDocument}>
                <input type="hidden" name="document" value={document.id} />
                <label>New text<textarea name="body" required maxLength={20000} rows={9} defaultValue={body ?? ''} /></label>
                <label>What changed<input name="change_note" required minLength={3} maxLength={400} placeholder="New refund window agreed on 10 December." /></label>
                <button className="button secondary">Save revision for review</button>
              </form>
            </details>
          </article>;
        })}
      </div> : <p className="muted">No approved documents yet. Approve one below, then agents can use it.</p>}
    </section>

    {pending.length > 0 && <section className="panel" aria-labelledby="knowledge-pending">
      <h2 id="knowledge-pending">Awaiting a decision or rejected</h2>
      <ul className="task-list">{pending.map((document) => {
        const revision = revisionsFor(document.id, revisions)[0];
        return <li key={document.id}><div className="task-text">
          <small>{documentKinds[document.kind]}{document.submitted_by === viewer ? ' · your submission' : ''}</small>
          <strong>{document.title}</strong>
          <small>{documentStatuses[document.status]}{document.review_note ? ` · ${document.review_note}` : ''}</small>
          {revision && <details className="mail"><summary>Read</summary><pre className="prose">{revision.body}</pre></details>}
        </div><span className="status" data-status={document.status === 'rejected' ? 'failed' : 'review'}>{documentStatuses[document.status]}</span></li>;
      })}</ul>
    </section>}

    <section className="panel" aria-labelledby="knowledge-writer">
      <h2 id="knowledge-writer">Documentation writer</h2>
      <p>Pat Mabaq writes the first draft. A document the team decides becomes a job for Pat Mabaq, then a document for your review.</p>
      {drafts.length > 0 ? <div className="integrations-grid">{drafts.map((draft) => <WriterDraftCard key={draft.id} draft={draft} />)}</div>
        : <p className="muted">No open writing jobs.</p>}
      <details className="integration-settings">
        <summary>Ask Pat Mabaq for a document</summary>
        <form className="stack" action={askDocumentationWriter}>
          <label>Title<input name="title" required maxLength={160} placeholder="How we handle a late drawing issue" /></label>
          <label>What the writer needs to know<textarea name="detail" required maxLength={8000} rows={6} placeholder="The decision, who made it, the steps, and any limits." /></label>
          <button className="button secondary"><Send size={15} aria-hidden /> Send to Pat Mabaq</button>
        </form>
      </details>
    </section>

    <section className="panel" aria-labelledby="knowledge-new">
      <h2 id="knowledge-new">Add a document</h2>
      <p>Policy, terms and process notes for the agents to use as reference. It will wait for the owner’s approval.</p>
      <form className="stack" action={createDocument}>
        <label>Title<input name="title" required maxLength={160} /></label>
        <label>Kind<select name="kind" defaultValue="policy">{Object.entries(documentKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Document<textarea name="body" required maxLength={20000} rows={12} placeholder="State the rule, who it applies to, the steps and any limits." /></label>
        <label>Why this exists or what changed<input name="change_note" required minLength={3} maxLength={400} /></label>
        <button className="button">Save as needs review</button>
      </form>
    </section>
  </>;
}
