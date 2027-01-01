'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, FilePlus2, Library, Plus, Search } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { RefreshWorkspace } from '../refresh-workspace';
import {
  approvedTemplateRevision, authorLabel, emailDate, emailTemplateStatuses, emailUseCases, filterTemplateRecords,
  mergeFieldLabel, parseTemplateQuery, pendingTemplateRevision, renderEmail, sampleTemplateValues,
  templateFieldReport, templateHref, templateNextStep, templateRevisions, templateReviewImpact,
  type BrandLibraryEntry, type EmailTemplateRecord, type EmailTemplateRevision, type TemplateSendRow,
  type EmailUseCase, type TemplatePanel
} from '../../lib/email-template';
import { TemplateDialogs } from './dialogs';
import styles from './templates.module.css';

export interface TemplatesViewProps {
  owner: boolean;
  viewer: string;
  notice?: string;
  imported: number | null;
  failed: number | null;
  templates: EmailTemplateRecord[];
  revisions: EmailTemplateRevision[];
  roles: Record<string, string>;
  rolesUnavailable: boolean;
  outbox: TemplateSendRow[];
  outboxUnavailable: boolean;
  outbound: boolean;
  errors: { templates: boolean; revisions: boolean };
  brand: BrandLibraryEntry[];
  useCase: EmailUseCase | null;
  query: string;
  panel: TemplatePanel | null;
  openTemplateId: string | null;
  openRevision: number | null;
  libraryGroup: string | null;
  libraryQuery: string;
  today: string;
}

const notices: Record<string, { text: string; error?: boolean }> = {
  created: { text: 'Template saved as needs review. It cannot send until the owner approves it.' },
  revised: { text: 'Revision saved as needs review. The approved copy stays available to send.' },
  approved: { text: 'Template approved. That version is now the one that sends from Today.' },
  rejected: { text: 'Revision rejected. The previous approved copy stays available to send.' },
  invalid: { text: 'Check the required fields, the field names and their lengths. A rejection needs a reason of at least 3 characters.', error: true },
  failed: { text: 'The change could not be saved. Refresh and try again.', error: true },
  denied: { text: 'Only the studio owner can approve or reject templates.', error: true }
};

function importNotice(imported: number | null, failed: number | null) {
  if (failed && failed > 0) {
    return { error: true, text: `Imported ${imported ?? 0} studio ${imported === 1 ? 'email' : 'emails'}. ${failed} could not be imported. Check the brand library and try again.` };
  }
  if (imported && imported > 0) {
    return { error: false, text: `Imported ${imported} studio ${imported === 1 ? 'email' : 'emails'}. ${imported === 1 ? 'It is' : 'They are'} approved and ready to send from Today.` };
  }
  return { error: false, text: 'All studio emails are already in your template library.' };
}

function CardFields({ subject, body }: { subject: string; body: string }) {
  const report = templateFieldReport(subject, body);
  if (report.fields.length === 0) return <p className="muted">No fields — the wording is fixed.</p>;
  const shown = report.fields.slice(0, 6);
  const rest = report.fields.length - shown.length;
  return <div className={styles.fieldChips} aria-label={`Fields needed: ${report.fields.map(mergeFieldLabel).join(', ')}`}>
    {shown.map((key) => {
      const kind = report.protectedFields.includes(key) ? 'protected'
        : report.custom.includes(key) ? 'custom' : 'standard';
      const suffix = kind === 'protected' ? ' · sign-in managed' : kind === 'custom' ? ' · custom' : '';
      return <span key={key} className={styles.fieldChip} data-kind={kind}>
        <code>{`{{${key}}}`}</code>{suffix}
      </span>;
    })}
    {rest > 0 && <span className={styles.fieldChip}>+{rest} more</span>}
  </div>;
}

function SummaryTile({ value, label, note, href }: { value: number | string; label: string; note: string; href?: string | null }) {
  const content = <><strong>{value}</strong><span>{label}</span><small>{note}</small></>;
  return href
    ? <a className={styles.tile} href={href}>{content}</a>
    : <div className={styles.tile}>{content}</div>;
}

function StatusChip({ template }: { template: EmailTemplateRecord }) {
  const tone = template.status === 'approved' ? 'done' : template.status === 'rejected' ? 'failed' : 'review';
  return <span className={styles.chip} data-tone={tone}>
    {template.status === 'approved' ? `Approved · v${template.version}` : emailTemplateStatuses[template.status]}
  </span>;
}

export function TemplatesView({ owner, viewer, notice, imported, failed, templates, revisions, roles, rolesUnavailable,
  outbox, outboxUnavailable, outbound, errors, brand, useCase, query, panel, openTemplateId, openRevision,
  libraryGroup, libraryQuery, today }: TemplatesViewProps) {
  const router = useRouter();
  const closeHref = templateHref({ useCase, query });
  const close = () => router.push(closeHref, { scroll: false });
  const navigate = (href: string) => router.push(href, { scroll: false });

  const byId = new Map(templates.map((template) => [template.id, template]));
  const approved = templates.filter((template) => template.status === 'approved');
  const waiting = revisions
    .filter((revision) => revision.status === 'needs_review' && byId.has(revision.template_id))
    .sort((first, second) => first.submitted_at.localeCompare(second.submitted_at));
  const pending = templates.filter((template) => template.status !== 'approved');
  const missing = errors.revisions;
  const visibleApproved = filterTemplateRecords(approved, revisions, { useCase, query: missing ? '' : query });
  const visibleGroups = Object.entries(emailUseCases)
    .map(([id, label]) => ({ id, label, items: visibleApproved.filter((template) => template.use_case === id) }))
    .filter((group) => group.items.length);
  const sentCount = outbox.filter((row) => row.status === 'sent').length;
  const showTemplates = !errors.templates;
  const noticeEntry = notice && Object.hasOwn(notices, notice) ? notices[notice] : null;
  const importedEntry = notice === 'imported' ? importNotice(imported, failed) : null;
  const waitingLabel = owner ? 'Waiting for your review' : 'Waiting for owner review';
  const filterHref = (nextUseCase: EmailUseCase | null) => templateHref({ useCase: nextUseCase, query, anchor: 'templates-library' });
  const sample = (template: EmailTemplateRecord) => sampleTemplateValues(template.use_case, today);

  return <>
    <RefreshWorkspace />
    <header className="page-heading">
      <div>
        <p className="eyebrow">Studio communication</p>
        <h1>Email templates<span className="period" aria-hidden="true" /></h1>
        <p>Reusable email wording by use case. Staff can draft a template or propose a revision. Only the owner approves a template, and only an approved version can send from Today.</p>
      </div>
      <div className={styles.pageActions}>
        <Link className="button" href={templateHref({ useCase, query, panel: 'new' })} scroll={false} prefetch={false} aria-haspopup="dialog">
          <Plus size={15} aria-hidden /> New template
        </Link>
        {owner && <Link className="button secondary" href={templateHref({ useCase, query, panel: 'library' })} scroll={false} prefetch={false} aria-haspopup="dialog">
          <Library size={15} aria-hidden /> Brand library · {brand.length}
        </Link>}
      </div>
    </header>
    <SectionTabs section="studio" active="templates" owner={owner} />

    {noticeEntry && <p role={noticeEntry.error ? 'alert' : 'status'} className="notice">{noticeEntry.text}</p>}
    {importedEntry && <p role={importedEntry.error ? 'alert' : 'status'} className="notice">{importedEntry.text}</p>}
    {!outbound && <p className="notice">Email sending is not configured. Templates can be reviewed and approved, but sending from Today stays off until the sending key is added in Integrations. <Link className="text-link" href="/integrations">Open Integrations</Link></p>}
    {errors.templates && <div role="alert" className="notice">
      <p>Templates could not be loaded right now. Counts and lists below are hidden so nothing looks empty by mistake.</p>
      <button type="button" className="button secondary" onClick={() => router.refresh()}>Try again</button>
    </div>}
    {!errors.templates && errors.revisions && <div role="alert" className="notice">
      <p>Template wording and revisions could not be loaded. Approval states below may be incomplete.</p>
      <button type="button" className="button secondary" onClick={() => router.refresh()}>Try again</button>
    </div>}
    {showTemplates && rolesUnavailable && owner && <p className="muted">Author roles could not be loaded, so authors show as “Studio member”.</p>}

    {showTemplates && <section className={styles.summary} aria-label="Template summary">
      <SummaryTile value={approved.length} label="Approved to send" href="#templates-library"
        note="Only an approved version can send from Today." />
      <SummaryTile value={missing ? '—' : waiting.length} label={waitingLabel}
        href={owner ? '#templates-review' : pending.length > 0 ? '#templates-pending' : null}
        note={missing ? 'Revisions could not be loaded.' : owner ? 'Revisions that need your decision.' : 'Owner approval is needed before these can send.'} />
      <SummaryTile value={pending.length} label="Not yet approved" href={pending.length > 0 ? '#templates-pending' : null}
        note="Drafts waiting for a decision or rejected." />
      {owner && <SummaryTile value={outboxUnavailable ? '—' : sentCount} label="Sent from templates"
        note={outboxUnavailable ? 'Recent sends could not be loaded.' : 'Latest 60 template emails in the queue. Open a template to see sends.'} />}
    </section>}

    {showTemplates && owner && <section className="panel" id="templates-review" aria-labelledby="templates-review-title">
      <div className={styles.sectionHead}>
        <h2 id="templates-review-title">Needs your review</h2>
        {!missing && <span className="status" data-status={waiting.length ? 'review' : 'done'}>{waiting.length ? `${waiting.length} waiting` : 'Nothing waiting'}</span>}
      </div>
      {missing
        ? <p className="muted">Waiting revisions are hidden until the wording loads.</p>
        : waiting.length === 0
          ? <p className="muted">No template revisions are waiting for owner review. New submissions and revisions appear here.</p>
          : <>
            <p className="muted">Approve a revision to make it the version that sends, or reject it with a short reason. The current approved copy stays in use until you decide.</p>
            <div className={styles.grid}>
              {waiting.map((revision) => {
                const template = byId.get(revision.template_id);
                if (!template) return null;
                const report = templateFieldReport(revision.subject, revision.body);
                return <article className={styles.card} key={revision.id}>
                  <div className={styles.cardHead}>
                    <div className={styles.chips}>
                      <span className={styles.chip}>{emailUseCases[template.use_case]}</span>
                      <span className={styles.chip} data-tone="review">Revision {revision.revision}</span>
                    </div>
                    <span className="status" data-status="review">Needs your decision</span>
                  </div>
                  <h3>{template.name}</h3>
                  <p className={styles.meta}>Submitted by {authorLabel(revision.submitted_by, viewer, roles)} on {emailDate(revision.submitted_at)}</p>
                  <p className={styles.changeNote}>{revision.change_note}</p>
                  <p className={styles.meta}>{templateReviewImpact(template, revision)}</p>
                  <div className={styles.fieldChips} aria-label="Fields needed">
                    <span className={styles.fieldChip}>{report.fields.length} {report.fields.length === 1 ? 'field' : 'fields'}</span>
                    {report.custom.length > 0 && <span className={styles.fieldChip} data-kind="custom">{report.custom.length} custom</span>}
                    {report.protectedFields.length > 0 && <span className={styles.fieldChip} data-kind="protected">Sign-in field — cannot send</span>}
                  </div>
                  <div className={styles.actions}>
                    <Link className="button" href={templateHref({ useCase, query, template: template.id, revision: revision.revision, panel: 'compare' })}
                      scroll={false} prefetch={false} aria-haspopup="dialog">
                      Compare and review <ArrowRight size={13} aria-hidden />
                    </Link>
                  </div>
                </article>;
              })}
            </div>
          </>}
    </section>}

    {showTemplates && <section className="panel" id="templates-library" aria-labelledby="templates-library-title">
      <div className={styles.sectionHead}>
        <h2 id="templates-library-title">Approved templates</h2>
        <span className="status" data-status={approved.length ? 'done' : 'queued'}>{approved.length} approved</span>
      </div>
      <p className="muted">Only approved versions can send. Open a template to read the sample preview, copy the wording or propose a revision.</p>

      {approved.length > 0 && <>
        <div className={styles.filterBar}>
          <nav className={styles.filterChips} aria-label="Filter approved templates by use case">
            <Link className={styles.filterChip} href={filterHref(null)} scroll={false} prefetch={false}
              aria-current={!useCase ? 'true' : undefined}>All <small>{approved.length}</small></Link>
            {Object.entries(emailUseCases).map(([id, label]) => {
              const count = approved.filter((template) => template.use_case === id).length;
              if (count === 0 && useCase !== id) return null;
              return <Link key={id} className={styles.filterChip} href={filterHref(id as EmailUseCase)}
                scroll={false} prefetch={false} aria-current={useCase === id ? 'true' : undefined}>
                {label} <small>{count}</small>
              </Link>;
            })}
          </nav>
          <form className={styles.searchForm} role="search" aria-label="Search approved templates"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const next = parseTemplateQuery(form.get('q'));
              navigate(templateHref({ useCase, query: next, anchor: 'templates-library' }));
            }}>
            <label>Search approved templates
              <input key={query} type="search" name="q" defaultValue={query} maxLength={80}
                placeholder="Name, subject or wording" />
            </label>
            <button className="button secondary" type="submit"><Search size={14} aria-hidden /> Search</button>
            {(query || useCase) && <Link className="text-link" href="/templates" scroll={false} prefetch={false}>Clear filter</Link>}
          </form>
          {(query || useCase) && !missing && <p className="muted" role="status">Showing {visibleApproved.length} of {approved.length} approved templates{query ? ` for “${query}”` : ''}{useCase ? ` in ${emailUseCases[useCase]}` : ''}.</p>}
        </div>

        {!missing && visibleGroups.length === 0
          ? <div className="empty">
            <p>No approved templates match this filter or search.</p>
            <Link className="button secondary" href="/templates" scroll={false} prefetch={false}>Clear filter</Link>
          </div>
          : visibleGroups.map((group) => <div key={group.id}>
            <div className={styles.sectionHead}>
              <h3>{group.label}</h3>
              <span className="muted">{group.items.length} {group.items.length === 1 ? 'template' : 'templates'}</span>
            </div>
            <div className={styles.grid}>
              {group.items.map((template) => {
                const active = approvedTemplateRevision(template, revisions);
                const pendingRevision = pendingTemplateRevision(template.id, revisions);
                const next = templateNextStep(template, revisions);
                const values = sample(template);
                const canRevise = !missing && !pendingRevision && Boolean(active);
                return <article className={`${styles.card} ${styles.cardTarget}`} id={`template-${template.id}`} key={template.id}>
                  <div className={styles.cardHead}>
                    <div className={styles.chips}>
                      <span className={styles.chip}>{emailUseCases[template.use_case]}</span>
                      <StatusChip template={template} />
                    </div>
                  </div>
                  <h3>{template.name}</h3>
                  <p className={styles.next}><strong>Next: {next.label}</strong><span>{next.text}</span></p>
                  {missing
                    ? <p role="alert" className="notice">The approved wording could not be loaded for this card.</p>
                    : active
                      ? <>
                        <p className={styles.sampleLine}><strong>Sample subject:</strong> {renderEmail(active.subject, values)}</p>
                        <CardFields subject={active.subject} body={active.body} />
                      </>
                      : <p role="alert" className="notice">The approved text could not be loaded.</p>}
                  {pendingRevision && <p className="muted">
                    Revision {pendingRevision.revision} waits for owner review (submitted {emailDate(pendingRevision.submitted_at)} by {authorLabel(pendingRevision.submitted_by, viewer, roles)}).
                    {template.version > 0 ? ` Version ${template.version} stays in use for sends.` : ' Nothing can send yet.'}
                  </p>}
                  {active && template.status === 'approved' && template.updated_at
                    ? <p className="muted">Version {template.version} · updated {emailDate(template.updated_at)}</p> : null}
                  <div className={styles.actions}>
                    <Link className="button" href={templateHref({ useCase, query, template: template.id, panel: 'read' })}
                      scroll={false} prefetch={false} aria-haspopup="dialog">Preview</Link>
                    {owner && pendingRevision && <Link className="button secondary"
                      href={templateHref({ useCase, query, template: template.id, revision: pendingRevision.revision, panel: 'compare' })}
                      scroll={false} prefetch={false} aria-haspopup="dialog">Review revision {pendingRevision.revision}</Link>}
                    {canRevise && <Link className="button secondary" href={templateHref({ useCase, query, template: template.id, panel: 'revise' })}
                      scroll={false} prefetch={false} aria-haspopup="dialog">Propose revision</Link>}
                  </div>
                </article>;
              })}
            </div>
          </div>)}
      </>}

      {approved.length === 0 && !missing && <div className="empty">
        <p>No approved templates yet. {owner ? 'Import the studio emails from the brand library, or write a new template and approve it.' : 'Ask the studio owner to approve one before it can send.'}</p>
        {owner && <Link className="button secondary" href={templateHref({ useCase, query, panel: 'library' })} scroll={false} prefetch={false} aria-haspopup="dialog">
          Open brand library
        </Link>}
      </div>}
    </section>}

    {showTemplates && pending.length > 0 && <section className="panel" id="templates-pending" aria-labelledby="templates-pending-title">
      <div className={styles.sectionHead}>
        <h2 id="templates-pending-title">Awaiting a decision or rejected</h2>
        <span className="status" data-status="review">{pending.length}</span>
      </div>
      <p className="muted">These templates cannot send yet. Only the owner can approve them; rejected templates must be revised and resubmitted.</p>
      <div className={styles.grid}>
        {pending.map((template) => {
          const latest = templateRevisions(template.id, revisions)[0] ?? null;
          const next = templateNextStep(template, revisions);
          const canRevise = owner || template.created_by === viewer;
          return <article className={`${styles.card} ${styles.cardTarget}`} id={`template-${template.id}`} key={template.id}>
            <div className={styles.cardHead}>
              <div className={styles.chips}>
                <span className={styles.chip}>{emailUseCases[template.use_case]}</span>
                <StatusChip template={template} />
              </div>
            </div>
            <h3>{template.name}</h3>
            <p className={styles.next}><strong>Next: {next.label}</strong><span>{next.text}</span></p>
            <p className={styles.meta}>Created by {authorLabel(template.created_by, viewer, roles)} on {emailDate(template.created_at)}
              {template.created_by === viewer ? ' · your submission' : ''}</p>
            {template.review_note && template.status === 'rejected' && <p className={styles.changeNote}><strong>Review note:</strong> {template.review_note}</p>}
            {missing
              ? <p role="alert" className="notice">The proposed wording could not be loaded for this draft.</p>
              : latest
                ? <>
                  <p className={styles.changeNote}>{latest.change_note}</p>
                  <CardFields subject={latest.subject} body={latest.body} />
                </>
                : <p className="muted">No revision text is stored yet.</p>}
            <div className={styles.actions}>
              <Link className="button secondary" href={templateHref({ useCase, query, template: template.id, panel: 'read' })}
                scroll={false} prefetch={false} aria-haspopup="dialog"><FilePlus2 size={14} aria-hidden /> Read</Link>
              {latest && latest.status === 'needs_review' && owner && <Link className="button"
                href={templateHref({ useCase, query, template: template.id, revision: latest.revision, panel: 'compare' })}
                scroll={false} prefetch={false} aria-haspopup="dialog">Review revision {latest.revision}</Link>}
              {latest && latest.status !== 'needs_review' && canRevise && <Link className="button"
                href={templateHref({ useCase, query, template: template.id, panel: 'revise' })}
                scroll={false} prefetch={false} aria-haspopup="dialog">Revise and resubmit</Link>}
            </div>
          </article>;
        })}
      </div>
    </section>}

    <section className="panel" aria-labelledby="templates-rule">
      <h2 id="templates-rule">How approval works</h2>
      <ul className={styles.ruleList}>
        <li><strong>A new template or revision starts as needs review.</strong> Staff can draft a template or propose a revision at any time.</li>
        <li><strong>Only the owner approves or rejects it.</strong> Only an approved version can send, and a rejection needs a short reason.</li>
        <li><strong>A revision waits while the approved copy stays in use.</strong> Every change keeps its note, author and approval record.</li>
        <li><strong>Sending always uses the approved-email queue.</strong> On a Today task the owner fills the fields, confirms the exact recipient, subject and message, and the queue records the template version. Delivery states show on the task.</li>
      </ul>
      <p className="muted">Templates live in the Desk’s private database. The brand library and fill-in pages are owner-only; approved studio emails can be filled in and saved for review, and system notices stay reference only.</p>
    </section>

    <TemplateDialogs panel={panel} openTemplateId={openTemplateId} openRevision={openRevision} templates={templates}
      revisions={revisions} errors={errors} owner={owner} viewer={viewer} roles={roles} rolesUnavailable={rolesUnavailable}
      outbox={outbox} outboxUnavailable={outboxUnavailable} brand={brand} importedNames={templates.map((template) => template.name)}
      useCase={useCase} query={query} today={today} libraryGroup={libraryGroup} libraryQuery={libraryQuery}
      closeHref={closeHref} onClose={close} onNavigate={navigate} />
  </>;
}
