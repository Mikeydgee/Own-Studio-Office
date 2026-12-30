'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { ArrowRight, ExternalLink } from 'lucide-react';
import {
  approvedTemplateRevision, authorLabel, brandLibraryGroups, brandLibrarySummary, emailDate, emailTemplateStatuses,
  emailUseCases, mergeFieldLabel, parseTemplateQuery, pendingTemplateRevision, renderEmail, sampleTemplateValues,
  templateFieldReport, templateHref, templateNextStep, templateRevisions, templateReviewImpact, templateSendsFor,
  templateSendStatusLabels, templateRevisionCompare, type BrandLibraryEntry, type EmailTemplateRecord,
  type EmailTemplateRevision, type EmailUseCase, type TemplateFieldReport, type TemplateSendRow
} from '../../lib/email-template';
import { mailDeliveryLabel } from '../../lib/mail-retry';
import { importLibraryTemplates } from './actions';
import { TemplateDialog } from './dialog-shell';
import { ReviewForm, TemplateEditorForm } from './forms';
import { TemplateMessagePreview } from './message-preview';
import styles from './templates.module.css';

export interface TemplateDialogProps {
  panel: 'read' | 'compare' | 'revise' | 'new' | 'library' | null;
  openTemplateId: string | null;
  openRevision: number | null;
  templates: EmailTemplateRecord[];
  revisions: EmailTemplateRevision[];
  errors: { templates: boolean; revisions: boolean };
  owner: boolean;
  viewer: string;
  roles: Record<string, string>;
  rolesUnavailable: boolean;
  outbox: TemplateSendRow[];
  outboxUnavailable: boolean;
  brand: BrandLibraryEntry[];
  importedNames: string[];
  useCase: EmailUseCase | null;
  query: string;
  today: string;
  libraryGroup: string | null;
  libraryQuery: string;
  closeHref: string;
  onClose: () => void;
  onNavigate: (href: string) => void;
}

const revisionStatus: Record<string, { label: string; tone: 'done' | 'review' | 'failed' | 'muted' }> = {
  needs_review: { label: 'Needs review', tone: 'review' },
  approved: { label: 'Approved', tone: 'done' },
  rejected: { label: 'Rejected', tone: 'failed' },
  superseded: { label: 'Superseded', tone: 'muted' }
};

function FieldChips({ report }: { report: TemplateFieldReport }) {
  if (report.fields.length === 0) return <p className="muted">No fields — the wording is fixed.</p>;
  return <div className={styles.fieldChips} aria-label={`Fields needed: ${report.fields.map(mergeFieldLabel).join(', ')}`}>
    {report.fields.map((key) => {
      const kind = report.protectedFields.includes(key) ? 'protected'
        : report.custom.includes(key) ? 'custom' : 'standard';
      const suffix = kind === 'protected' ? ' · sign-in managed' : kind === 'custom' ? ' · custom' : '';
      return <span key={key} className={styles.fieldChip} data-kind={kind}>
        <code>{`{{${key}}}`}</code>{suffix}
      </span>;
    })}
  </div>;
}

function MessageDialog({ titleId, eyebrow, title, onClose, children }: {
  titleId: string; eyebrow: string; title: string; onClose: () => void; children: ReactNode;
}) {
  return <TemplateDialog titleId={titleId} eyebrow={eyebrow} title={title} onClose={onClose}>
    {children}
    <div className={styles.dialogActions}>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </TemplateDialog>;
}

function ReadDialog({ template, revisions, revisionsUnavailable, owner, viewer, roles, rolesUnavailable,
  outbox, outboxUnavailable, useCase, query, today, onClose, onNavigate }: {
  template: EmailTemplateRecord;
  revisions: EmailTemplateRevision[];
  revisionsUnavailable: boolean;
  owner: boolean;
  viewer: string;
  roles: Record<string, string>;
  rolesUnavailable: boolean;
  outbox: TemplateSendRow[];
  outboxUnavailable: boolean;
  useCase: EmailUseCase | null;
  query: string;
  today: string;
  onClose: () => void;
  onNavigate: (href: string) => void;
}) {
  const [copied, setCopied] = useState('');
  const history = templateRevisions(template.id, revisions);
  const latest = history[0] ?? null;
  const approved = approvedTemplateRevision(template, revisions);
  const pending = pendingTemplateRevision(template.id, revisions);
  const active = approved ?? latest;
  const next = templateNextStep(template, revisions);
  const report = active ? templateFieldReport(active.subject, active.body) : null;
  const sample = sampleTemplateValues(template.use_case, today);
  const sends = templateSendsFor(template.id, outbox);
  const dialogHref = (panel: 'revise' | 'compare', revision?: number) =>
    templateHref({ useCase, query, template: template.id, revision: revision ?? null, panel });

  async function copySample() {
    if (!active) return;
    const text = `${renderEmail(active.subject, sample)}\n\n${renderEmail(active.body, sample)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Sample subject and message copied.');
    } catch {
      setCopied('Select the sample preview text to copy it manually.');
    }
  }

  return <TemplateDialog key={`read:${template.id}`} id="template-read-dialog" titleId="template-read-title"
    eyebrow={`${emailUseCases[template.use_case]} · ${template.status === 'approved' ? `Approved version ${template.version}` : emailTemplateStatuses[template.status]}`}
    title={template.name}
    meta={`Updated ${emailDate(template.updated_at)}${template.created_by ? ` · created by ${authorLabel(template.created_by, viewer, roles)}` : ''}${rolesUnavailable ? ' · author roles could not be loaded' : ''}`}
    onClose={onClose} wide>
    <section className={styles.dialogSection} aria-label="What sends">
      <div className={styles.next}>
        <strong>{next.label}</strong>
        <span>{next.text}</span>
      </div>
      {pending && <div className="notice">
        <p>Revision {pending.revision} was submitted by {authorLabel(pending.submitted_by, viewer, roles)} on {emailDate(pending.submitted_at)} and waits for owner review.
          {template.version > 0 ? ` Version ${template.version} stays in use for sends.` : ' Nothing can send yet.'}</p>
        {owner && <Link className="button" href={dialogHref('compare', pending.revision)} scroll={false} prefetch={false} aria-haspopup="dialog">
          Review revision {pending.revision} <ArrowRight size={13} aria-hidden />
        </Link>}
      </div>}
      {revisionsUnavailable
        ? <p role="alert" className="notice">The template wording could not be loaded. Nothing here confirms what will send.</p>
        : active
          ? <>
            <TemplateMessagePreview recipient="Sample recipient (not sent)" subject={active.subject} body={active.body} values={sample}
              label="Sample preview" note="Nothing is sent from this preview. Standard fields use sample values; custom fields stay as placeholders until someone fills them when sending." />
            <div className={styles.actions}>
              <button type="button" className="button secondary" onClick={copySample}>Copy sample</button>
              <span className="muted" role="status">{copied}</span>
            </div>
            {approved
              ? <p className="muted">Approved version {approved.revision} by {authorLabel(approved.approved_by, viewer, roles)} on {emailDate(approved.approved_at ?? approved.submitted_at)}.
                {approved.review_note ? ` Note: ${approved.review_note}` : ''}</p>
              : <p className="muted">This template is not approved yet. Only the owner can approve it.</p>}
          </>
          : <p role="alert" className="notice">No revision text is stored for this template yet.</p>}
    </section>

    {active && report && <section className={styles.dialogSection} aria-label="Template text and fields">
      <details>
        <summary>Raw template text and fields</summary>
        <div className="stack">
          <p><strong>Subject</strong> {active.subject}</p>
          <pre className={styles.rawText}>{active.body}</pre>
          <FieldChips report={report} />
          {report.protectedFields.length > 0 && <p role="alert" className="notice">Sign-in fields managed by authentication: the template cannot send from Today until the owner revises them out.</p>}
          {report.custom.length > 0 && <p className="muted">Custom fields need a value typed in when sending: {report.custom.map(mergeFieldLabel).join(', ')}.</p>}
        </div>
      </details>
    </section>}

    {owner && <section className={styles.dialogSection} aria-label="Recent sends">
      <h3>Recent sends from this template</h3>
      {outboxUnavailable
        ? <p role="alert" className="notice">Recent sends could not be loaded.</p>
        : sends.length === 0
          ? <p className="muted">No email has been sent from this template yet.</p>
          : <ul className={styles.sends}>{sends.map((row) => <li key={row.id}>
            <strong>{row.recipient}</strong>
            <span>{row.template_version ? `Version ${row.template_version} · ` : ''}{templateSendStatusLabels[row.status] ?? row.status}
              {row.delivery_status && mailDeliveryLabel(row.delivery_status) ? ` · ${mailDeliveryLabel(row.delivery_status)}` : ''}</span>
            <small>{row.sent_at ? `Sent ${emailDate(row.sent_at)}` : `Approved ${emailDate(row.approved_at)}`}
              {row.failure_reason ? ` · ${row.failure_reason}` : ''}</small>
          </li>)}</ul>}
      <p className="muted">Delivery states come from the approved email queue. Retry a failed email from its task on Today.</p>
    </section>}

    <section className={styles.dialogSection} aria-label="Revision history">
      <h3>Revision history</h3>
      {revisionsUnavailable
        ? <p role="alert" className="notice">Revision history could not be loaded.</p>
        : history.length === 0
          ? <p className="muted">No revision is recorded for this template yet.</p>
          : <ul className={styles.historyList}>{history.map((item) => {
            const status = revisionStatus[item.status] ?? { label: item.status, tone: 'muted' as const };
            const current = template.status === 'approved' && item.revision === template.version;
            return <li key={item.id}>
              <div className={styles.historyHead}>
                <strong>Revision {item.revision}</strong>
                <span className={styles.chip} data-tone={status.tone}>{status.label}</span>
                {current && <span className={styles.chip} data-tone="done">Sending now</span>}
              </div>
              <span>{item.change_note}</span>
              <small>Submitted by {authorLabel(item.submitted_by, viewer, roles)} on {emailDate(item.submitted_at)}
                {item.approved_at ? ` · ${item.status === 'approved' ? 'approved' : 'decided'} by ${authorLabel(item.approved_by, viewer, roles)} on ${emailDate(item.approved_at)}` : ''}</small>
              {item.review_note && <small>Review note: {item.review_note}</small>}
            </li>;
          })}</ul>}
    </section>

    <div className={styles.dialogActions}>
      {active && !pending && <Link className="button secondary" href={dialogHref('revise')} scroll={false} prefetch={false} aria-haspopup="dialog">
        Propose revision
      </Link>}
      {pending && !owner && <span className="muted">Wait for the owner’s decision before proposing another revision.</span>}
      {owner && <button type="button" className="button secondary" onClick={() => onNavigate('/?filter=review')}>
        Open Today review tasks
      </button>}
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </TemplateDialog>;
}

function CompareDialog({ template, revision, revisions, viewer, roles, rolesUnavailable, useCase, query, closeHref, onClose }: {
  template: EmailTemplateRecord;
  revision: EmailTemplateRevision;
  revisions: EmailTemplateRevision[];
  viewer: string;
  roles: Record<string, string>;
  rolesUnavailable: boolean;
  useCase: EmailUseCase | null;
  query: string;
  closeHref: string;
  onClose: () => void;
}) {
  const approved = template.status === 'approved' ? approvedTemplateRevision(template, revisions) : null;
  const base = approved ? { subject: approved.subject, body: approved.body } : null;
  const compare = templateRevisionCompare(base, { subject: revision.subject, body: revision.body });
  const report = templateFieldReport(revision.subject, revision.body);
  const mark = { same: ' ', added: '+', removed: '−' } as const;

  return <TemplateDialog key={`compare:${template.id}:${revision.revision}`} id="template-compare-dialog" titleId="template-compare-title"
    eyebrow={`${emailUseCases[template.use_case]} · ${template.name}`} title={`Review revision ${revision.revision}`}
    meta={`Submitted by ${authorLabel(revision.submitted_by, viewer, roles)} on ${emailDate(revision.submitted_at)}${rolesUnavailable ? ' · author roles could not be loaded' : ''}`}
    onClose={onClose} wide>
    <section className={styles.dialogSection} aria-label="What this revision changes">
      <p className={styles.changeNote}><strong>Change note:</strong> {revision.change_note}</p>
      <p>{templateReviewImpact(template, revision)}</p>
      <p className="muted">Only an approved version can send. Sending uses the approved-email queue: the owner confirms the exact recipient, subject and message on Today, and the queue records the template version.</p>
    </section>

    <section className={styles.dialogSection} aria-label="Fields needed">
      <h3>Fields needed</h3>
      <FieldChips report={report} />
      {report.protectedFields.length > 0 && <p role="alert" className="notice">
        This revision uses a sign-in field ({report.protectedFields.map((key) => `{{${key}}}`).join(', ')}) that the Desk manages.
        It cannot send from Today. Ask the author to remove it before approving.
      </p>}
      {report.custom.length > 0 && <p className="muted">Custom fields need a value typed in when sending: {report.custom.map(mergeFieldLabel).join(', ')}.</p>}
    </section>

    <section className={styles.dialogSection} aria-label="Compare approved copy and proposed revision">
      <h3>Compare with the approved copy</h3>
      {base
        ? <div className={styles.compareGrid}>
          <div className={styles.comparePane}>
            <h4>Approved version {approved?.revision}</h4>
            <p className={styles.compareLabel}>Stays in use for sends until you approve this revision.</p>
            <p className={styles.compareLabel}>Subject</p>
            <strong>{base.subject}</strong>
            <p className={styles.compareLabel}>Message</p>
            <pre>{base.body}</pre>
          </div>
          <div className={styles.comparePane}>
            <h4>Proposed revision {revision.revision}</h4>
            <p className={styles.compareLabel}>Waits for your decision. Nothing sends it yet.</p>
            <p className={styles.compareLabel}>Subject</p>
            <strong>{compare.subjectAfter}</strong>
            <p className={styles.compareLabel}>Message</p>
            <pre>{revision.body}</pre>
          </div>
        </div>
        : <div className={styles.comparePane}>
          <h4>Proposed revision {revision.revision}</h4>
          <p className={styles.compareLabel}>First version — there is no approved copy yet. Nothing can send from this template until a version is approved.</p>
          <p className={styles.compareLabel}>Subject</p>
          <strong>{revision.subject}</strong>
          <p className={styles.compareLabel}>Message</p>
          <pre>{revision.body}</pre>
        </div>}
      <h4>Line changes</h4>
      <p className={styles.meta}>{compare.summary}</p>
      <ol className={styles.diff} aria-label="Line by line changes">
        {compare.lines.map((line, index) => {
          const kindLabel = line.kind === 'added' ? 'Added' : line.kind === 'removed' ? 'Removed' : 'Unchanged';
          return <li key={`${index}:${line.kind}`} data-kind={line.kind}
            aria-label={`${kindLabel}: ${line.text || 'blank line'}`}>
            <span className={styles.diffMark} aria-hidden>{mark[line.kind]}</span>
            <span>{line.text || ' '}</span>
          </li>;
        })}
      </ol>
    </section>

    <ReviewForm templateId={template.id} revision={revision.revision} closeHref={closeHref}
      returnUseCase={useCase} returnQuery={query} />
  </TemplateDialog>;
}

function LibraryDialog({ brand, importedNames, templatesUnavailable, libraryGroup, libraryQuery,
  useCase, query, onNavigate, onClose }: {
  brand: BrandLibraryEntry[];
  importedNames: string[];
  templatesUnavailable: boolean;
  libraryGroup: string | null;
  libraryQuery: string;
  useCase: EmailUseCase | null;
  query: string;
  onNavigate: (href: string) => void;
  onClose: () => void;
}) {
  const summary = brandLibrarySummary(brand, importedNames);
  const groups = brandLibraryGroups(brand, importedNames, { group: libraryGroup, query: libraryQuery });
  const libraryHref = (group: string | null, search: string) =>
    templateHref({ useCase, query, panel: 'library', libraryGroup: group, libraryQuery: search });
  const total = summary.total;

  return <TemplateDialog key="library" id="template-library-dialog" titleId="template-library-title"
    eyebrow="Studio communication · Owner library" title="Own. brand library"
    meta={`${summary.total} branded emails · ${summary.pdfMasters} PDF masters · ${summary.studioEmails} studio emails · ${summary.systemEmails} system reference messages`}
    onClose={onClose} wide>
    <section className={styles.dialogSection} aria-label="About the brand library">
      <p className="muted">
        The {summary.studioEmails} studio emails are the branded masters for client documents. Import them to approve them as templates
        that can send from Today. The {summary.systemEmails} account access, security and Desk notices are reference only: the system
        writes them when that event happens. Use Email, Sample and PDF to check any master in a new tab.
      </p>
      {templatesUnavailable
        ? <p role="alert" className="notice">Library status is unavailable because the templates could not be loaded. Close this dialog and refresh before importing.</p>
        : summary.missingStudio > 0
          ? <form action={importLibraryTemplates} className="stack">
            <p>{summary.imported > 0 ? `Imported ${summary.imported} of ${summary.studioEmails} studio emails. ` : ''}
              The remaining {summary.missingStudio} {summary.missingStudio === 1 ? 'email is' : 'emails are'} not in your template library.
              Importing approves them so they can send from Today.</p>
            <button className="button secondary" type="submit">
              Import {summary.missingStudio} studio {summary.missingStudio === 1 ? 'email' : 'emails'}
            </button>
          </form>
          : <p role="status" className="notice">All {summary.studioEmails} studio emails are in your template library.</p>}
    </section>

    <section className={styles.dialogSection} aria-label="Browse the brand library">
      <div className={styles.libraryTools}>
        <nav className={styles.filterChips} aria-label="Filter library by group">
          <Link className={styles.filterChip} href={libraryHref(null, libraryQuery)} scroll={false} prefetch={false}
            aria-current={!libraryGroup ? 'true' : undefined}>All <small>{total}</small></Link>
          {summary.groups.map((group) => {
            const count = brand.filter((item) => item.group === group).length;
            return <Link key={group} className={styles.filterChip} href={libraryHref(libraryGroup === group ? null : group, libraryQuery)}
              scroll={false} prefetch={false} aria-current={libraryGroup === group ? 'true' : undefined}>
              {group} <small>{count}</small>
            </Link>;
          })}
        </nav>
        <form className={styles.searchForm} role="search" aria-label="Search the brand library"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const next = parseTemplateQuery(form.get('library_q'));
            onNavigate(libraryHref(libraryGroup, next));
          }}>
          <label>Search the library
            <input key={libraryQuery} type="search" name="library_q" defaultValue={libraryQuery} maxLength={80}
              placeholder="Number, title, area or key" />
          </label>
          <button className="button secondary" type="submit">Search</button>
          {(libraryQuery || libraryGroup) && <Link className="text-link" href={libraryHref(null, '')} scroll={false} prefetch={false}>
            Clear library filter
          </Link>}
        </form>
      </div>

      {groups.length === 0
        ? <p className="muted">No library email matches this group or search. <Link className="text-link" href={libraryHref(null, '')} scroll={false} prefetch={false}>Show all {total}</Link></p>
        : groups.map((group) => <div className={styles.libraryGroup} key={group.group}>
          <h4>{group.group} · {group.items.length}</h4>
          <div className={styles.libraryList}>
            {group.items.map((item) => <article className={styles.libraryItem} key={item.key}>
              <div className={styles.libraryHead}>
                <code>{item.id}</code>
                <strong>{item.title}</strong>
                <span className={styles.chip}>{item.isSystem ? 'Reference only · system written' : 'Studio email'}</span>
                {item.hasPdf && <span className={styles.chip}>PDF master</span>}
                {item.imported && <span className={styles.chip} data-tone="done">Imported</span>}
              </div>
              <p className={styles.meta}>{item.area} · {item.isSystem
                ? 'Written by the system when this event happens. Not part of the send library.'
                : 'Can be filled in and saved for owner review.'}</p>
              <div className={styles.libraryLinks}>
                {!item.isSystem && <Link href={`/templates/fill/${item.key}`} aria-label={`Fill in ${item.title}`}>
                  Fill in <ArrowRight size={12} aria-hidden />
                </Link>}
                <a href={`/templates/library?key=${item.key}`} target="_blank" rel="noreferrer"
                  aria-label={`View ${item.title} email placeholders in a new tab`}>Email <ExternalLink size={12} aria-hidden /></a>
                <a href={`/templates/library?key=${item.key}&format=sample`} target="_blank" rel="noreferrer"
                  aria-label={`View ${item.title} sample in a new tab`}>Sample <ExternalLink size={12} aria-hidden /></a>
                {item.hasPdf && <a href={`/templates/library?key=${item.key}&format=pdf`} target="_blank" rel="noreferrer"
                  aria-label={`Open ${item.title} PDF master in a new tab`}>PDF <ExternalLink size={12} aria-hidden /></a>}
              </div>
            </article>)}
          </div>
        </div>)}
    </section>

    <div className={styles.dialogActions}>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </TemplateDialog>;
}

/** One dialogs switch: every panel has its own URL and lands back on the same list. */
export function TemplateDialogs(props: TemplateDialogProps) {
  const { panel, openTemplateId, openRevision, templates, revisions, errors, owner, viewer, roles, rolesUnavailable,
    outbox, outboxUnavailable, brand, importedNames, useCase, query, today, libraryGroup, libraryQuery,
    closeHref, onClose, onNavigate } = props;
  if (!panel) return null;

  if (panel === 'new') {
    return <TemplateDialog key="new" id="template-new-dialog" titleId="template-new-title" eyebrow="New template" title="Write a reusable email"
      meta="Starts as needs review. Only the owner approves it; only an approved version can send from Today." onClose={onClose} wide>
      <TemplateEditorForm mode="create" initialNote="First version." closeHref={closeHref} today={today}
        returnUseCase={useCase} returnQuery={query} />
    </TemplateDialog>;
  }

  if (panel === 'library') {
    if (!owner) return <MessageDialog titleId="template-library-denied-title" eyebrow="Own. brand library" title="Owner library" onClose={onClose}>
      <p>The brand library and fill-in pages are for the studio owner. Approved templates are in the library list.</p>
    </MessageDialog>;
    return <LibraryDialog brand={brand} importedNames={importedNames} templatesUnavailable={errors.templates}
      libraryGroup={libraryGroup} libraryQuery={libraryQuery} useCase={useCase} query={query}
      onNavigate={onNavigate} onClose={onClose} />;
  }

  if (errors.templates) {
    return <MessageDialog titleId="template-unavailable-title" eyebrow="Email templates" title="Templates unavailable" onClose={onClose}>
      <p role="alert">Templates could not be loaded right now. Close this dialog and try again.</p>
    </MessageDialog>;
  }

  const template = openTemplateId ? templates.find((item) => item.id === openTemplateId) ?? null : null;

  if (panel === 'read') {
    if (!template) return <MessageDialog titleId="template-missing-title" eyebrow="Email templates" title="Template not found" onClose={onClose}>
      <p>This template could not be found. It may have been removed, or your account cannot see it. Close this dialog to see the current list.</p>
    </MessageDialog>;
    return <ReadDialog template={template} revisions={revisions} revisionsUnavailable={errors.revisions} owner={owner}
      viewer={viewer} roles={roles} rolesUnavailable={rolesUnavailable} outbox={outbox} outboxUnavailable={outboxUnavailable}
      useCase={useCase} query={query} today={today} onClose={onClose} onNavigate={onNavigate} />;
  }

  if (panel === 'compare') {
    if (!owner) return <MessageDialog titleId="template-review-denied-title" eyebrow="Revision review" title="Owner review only" onClose={onClose}>
      <p>Only the studio owner can approve or reject template revisions.</p>
    </MessageDialog>;
    if (errors.revisions) return <MessageDialog titleId="template-review-unavailable-title" eyebrow="Revision review" title="Revision unavailable" onClose={onClose}>
      <p role="alert">The revision text could not be loaded. Close this dialog and try again.</p>
    </MessageDialog>;
    const revision = template && openRevision
      ? revisions.find((item) => item.template_id === template.id && item.revision === openRevision) ?? null : null;
    if (!template || !revision) return <MessageDialog titleId="template-revision-missing-title" eyebrow="Revision review" title="Revision not found" onClose={onClose}>
      <p>That revision could not be found for this template. Close this dialog to see the current state.</p>
    </MessageDialog>;
    if (revision.status !== 'needs_review') return <MessageDialog titleId="template-revision-decided-title" eyebrow="Revision review" title="No longer waiting for review" onClose={onClose}>
      <p>Revision {revision.revision} was already approved or rejected, or a newer decision replaced it. Close this dialog to see the current state.</p>
    </MessageDialog>;
    return <CompareDialog template={template} revision={revision} revisions={revisions} viewer={viewer} roles={roles}
      rolesUnavailable={rolesUnavailable} useCase={useCase} query={query} closeHref={closeHref} onClose={onClose} />;
  }

  if (panel === 'revise') {
    if (!template) return <MessageDialog titleId="template-revise-missing-title" eyebrow="Propose revision" title="Template not found" onClose={onClose}>
      <p>This template could not be found. Close this dialog to see the current list.</p>
    </MessageDialog>;
    if (errors.revisions) return <MessageDialog titleId="template-revise-unavailable-title" eyebrow="Propose revision" title="Wording unavailable" onClose={onClose}>
      <p role="alert">The current wording could not be loaded, so a revision cannot start. Close this dialog and try again.</p>
    </MessageDialog>;
    const pending = pendingTemplateRevision(template.id, revisions);
    if (pending) {
      return <MessageDialog titleId="template-revise-pending-title" eyebrow="Propose revision" title="Revision already waiting" onClose={onClose}>
        <p>Revision {pending.revision} was submitted on {emailDate(pending.submitted_at)} and is waiting for owner review.
          Wait for the decision before proposing another revision.</p>
        <div className={styles.actions}>
          {owner && <Link className="button" href={templateHref({ useCase, query, template: template.id, revision: pending.revision, panel: 'compare' })}
            scroll={false} prefetch={false} aria-haspopup="dialog">Review revision {pending.revision}</Link>}
        </div>
      </MessageDialog>;
    }
    const latest = templateRevisions(template.id, revisions)[0] ?? null;
    return <TemplateDialog key={`revise:${template.id}`} id="template-revise-dialog" titleId="template-revise-title"
      eyebrow={`${emailUseCases[template.use_case]} · ${template.name}`}
      title={template.version > 0 ? 'Propose a revision' : 'Revise before approval'}
      meta={template.version > 0
        ? `Approved version ${template.version} stays in use for sends until the owner approves your revision.`
        : 'This template is not approved yet. Revising replaces the text that waits for owner review.'}
      onClose={onClose} wide>
      <TemplateEditorForm mode="revise" template={template} initialSubject={latest?.subject ?? ''} initialBody={latest?.body ?? ''}
        initialNote="" closeHref={closeHref} today={today} returnUseCase={useCase} returnQuery={query} />
    </TemplateDialog>;
  }

  return null;
}
