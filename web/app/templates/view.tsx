import catalogue from '../../brand/emails/catalogue.json';
import { SectionTabs } from '../daybook/SectionTabs';
import { Check, FilePlus2, Mail, X } from 'lucide-react';
import {
  approvedTemplateRevision, emailDate, emailTemplateStatuses, emailUseCases, mergeFieldLabel,
  mergeFields, pendingTemplateRevision, suggestedMergeFields, templateRevisions,
  type EmailTemplateRecord, type EmailTemplateRevision
} from '../../lib/email-template';
import { createTemplate, importLibraryTemplates, reviewTemplate, reviseTemplate } from './actions';

const notices: Record<string, string> = {
  created: 'Template saved as needs review. It cannot send until the owner approves it.',
  revised: 'Revision saved as needs review. The approved copy stays available to send.',
  approved: 'Template approved. It is now available when sending from a task.',
  imported: 'Studio library imported. The new emails are approved and can send from a task.',
  rejected: 'Revision rejected. The previous approved copy stays available to send.',
  invalid: 'Check the required fields, the field names and their lengths.',
  failed: 'The change could not be saved. Refresh and try again.',
  denied: 'Only the studio owner can approve templates.'
};

const alertNotices = new Set(['invalid', 'failed', 'denied']);

function TemplateForm({ template, subject = '', body = '' }: {
  template?: EmailTemplateRecord; subject?: string; body?: string;
}) {
  return <form className="stack" action={template ? reviseTemplate : createTemplate}>
    {template && <input type="hidden" name="template" value={template.id} />}
    {!template && <label>Name<input name="name" required maxLength={120} placeholder="Enquiry acknowledgement" /></label>}
    {!template && <label>Use case<select name="use_case" defaultValue="enquiry_reply">
      {Object.entries(emailUseCases).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>}
    <label>Subject<input name="subject" required maxLength={160} defaultValue={subject}
      placeholder="Thank you for your enquiry, {{client_name}}" /></label>
    <label>Message<textarea name="body" required maxLength={10000} rows={9} defaultValue={body}
      placeholder={'Hello {{client_name}},\n\nThank you for your enquiry about {{project_name}}. I will reply by {{reply_by}}.\n\nJohn' } /></label>
    <label>What changed or why this exists<input name="change_note" required minLength={3} maxLength={400}
      defaultValue={template ? '' : 'First version.'} /></label>
    <button className="button secondary">{template ? 'Save revision for review' : 'Save as needs review'}</button>
  </form>;
}

export function TemplatesView({ templates, revisions, owner, viewer, notice, unavailable }: {
  templates: EmailTemplateRecord[]; revisions: EmailTemplateRevision[];
  owner: boolean; viewer: string; notice?: string; unavailable?: boolean;
}) {
  const approved = templates.filter((template) => template.status === 'approved');
  const waiting = revisions.filter((revision) => revision.status === 'needs_review');
  const pending = templates.filter((template) => template.status !== 'approved');
  const byId = new Map(templates.map((template) => [template.id, template]));
  const groups = Object.entries(emailUseCases).map(([useCase, label]) => ({
    useCase, label, items: approved.filter((template) => template.use_case === useCase)
  })).filter((group) => group.items.length);

  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Studio communication</p><h1>Email templates<span className="period" aria-hidden="true" /></h1>
        <p>Reusable email text by use case. Fill the fields, approve the exact message and send from a task.</p></div>
      <Mail size={22} strokeWidth={1.5} aria-hidden />
    </header>
    <SectionTabs section="studio" active="templates" owner={owner} />
    {notice && Object.hasOwn(notices, notice) && <p role={alertNotices.has(notice) ? 'alert' : 'status'} className="notice">{notices[notice]}</p>}
    {unavailable && <p role="alert" className="notice">Templates could not be loaded. Refresh to try again.</p>}

    <section className="panel" aria-labelledby="templates-rule">
      <h2 id="templates-rule">How approval works</h2>
      <p className="prose">A template has a use case, a subject and a message. Field names in double braces,
        such as <code>{'{{client_name}}'}</code>, become inputs when someone sends from the template.</p>
      <p className="prose">A new template or revision starts as <strong>needs review</strong>. Only the owner approves it,
        and only an approved version can send. A revision waits while the approved copy stays in use. Each change keeps its
        note, author and approval record.</p>
      <p className="muted">The Desk stores editable templates and approval records in its private database.</p>
    </section>

    {owner && <details className="panel brand-library">
      <summary>Own. template library · 48 emails and 27 PDF masters</summary>
      <p className="muted">Approved studio library. Open Email to see placeholders or Fill in to enter values. Samples show example wording. Re-approve a master after you edit it.</p>
      <form className="stack" action={importLibraryTemplates}>
        <p className="muted">Import the 27 studio emails so they appear in the approved list and can send from a task. The 21 account, security and Desk notices are system messages; they stay here as reference.</p>
        <button className="button secondary">Import the 27 studio emails</button>
      </form>
      {Object.values(catalogue).map((entry) => <div key={entry.key}>
        <a href={`/templates/fill/${entry.key}`}>{entry.id} · {entry.title} — Fill in</a>
        <a href={`/templates/library?key=${entry.key}`} target="_blank" rel="noreferrer" aria-label={`View ${entry.title} email placeholders`}>Email</a>
        <a href={`/templates/library?key=${entry.key}&format=sample`} target="_blank" rel="noreferrer" aria-label={`View ${entry.title} example`}>Sample</a>
        {'pdf' in entry && <a href={`/templates/library?key=${entry.key}&format=pdf`} target="_blank" rel="noreferrer"
          aria-label={`Open ${entry.title} master`}>PDF</a>}
      </div>)}
    </details>}

    {owner && waiting.length > 0 && <section className="panel" aria-labelledby="templates-review">
      <h2 id="templates-review">Needs your review</h2>
      <p>Approve the template for sending, or reject the revision with a reason.</p>
      <div className="integrations-grid">
        {waiting.map((revision) => {
          const template = byId.get(revision.template_id);
          if (!template) return null;
          return <article className="panel integration" key={revision.id}>
            <p className="eyebrow">{emailUseCases[template.use_case]} · revision {revision.revision}</p>
            <h3>{template.name}</h3>
            <p className="muted">{revision.change_note}</p>
            <details className="mail"><summary>Read the proposed email</summary>
              <p><strong>{revision.subject}</strong></p>
              <pre className="prose">{revision.body}</pre>
              <p className="muted">Fields: {mergeFields(revision.subject, revision.body).map(mergeFieldLabel).join(', ') || 'None'}</p>
            </details>
            <form className="stack" action={reviewTemplate}>
              <input type="hidden" name="template" value={template.id} />
              <input type="hidden" name="revision" value={revision.revision} />
              <label>Review note<input name="note" maxLength={800} placeholder="Optional reason for the decision" /></label>
              <div className="project-buttons">
                <button className="button" name="decision" value="approve"><Check size={15} aria-hidden /> Approve to send</button>
                <button className="button secondary" name="decision" value="reject"><X size={15} aria-hidden /> Reject</button>
              </div>
            </form>
          </article>;
        })}
      </div>
    </section>}

    <section className="panel" aria-labelledby="templates-library">
      <h2 id="templates-library">Approved templates</h2>
      {groups.length ? groups.map((group) => <div key={group.useCase}>
        <h3>{group.label}</h3>
        <div className="integrations-grid">
          {group.items.map((template) => {
            const revision = approvedTemplateRevision(template, revisions);
            const history = templateRevisions(template.id, revisions);
            const pendingVersion = pendingTemplateRevision(template.id, revisions);
            const fields = revision ? mergeFields(revision.subject, revision.body) : [];
            return <article className="panel integration" key={template.id}>
              <div className="integration-head"><FilePlus2 size={19} strokeWidth={1.6} aria-hidden />
                <span className="status" data-status="done">{emailUseCases[template.use_case]}</span></div>
              <h3>{template.name}</h3>
              <p className="muted">Version {template.version} · updated {emailDate(template.updated_at)}</p>
              {revision ? <>
                <p><strong>{revision.subject}</strong></p>
                <details className="mail"><summary>Read</summary><pre className="prose">{revision.body}</pre></details>
                <p className="muted">Fields: {fields.map(mergeFieldLabel).join(', ') || 'None'}</p>
              </> : <p role="alert">The approved text could not be loaded.</p>}
              {pendingVersion && <p className="notice">Revision {pendingVersion.revision} is waiting for owner approval.
                Sends still use version {template.version}.</p>}
              {history.length > 1 && <details className="mail"><summary>Revision history</summary>
                <ol className="project-activity">{history.map((item) => <li key={item.id}>
                  <strong>Revision {item.revision} · {item.status.replace('_', ' ')}</strong>
                  <span>{item.change_note}</span>
                  <small className="muted">{emailDate(item.submitted_at)}
                    {item.approved_at ? ` · approved ${emailDate(item.approved_at)}` : ''}</small>
                </li>)}</ol>
              </details>}
              <details className="integration-settings">
                <summary>Add a revision</summary>
                <TemplateForm template={template} subject={revision?.subject} body={revision?.body} />
              </details>
            </article>;
          })}
        </div>
      </div>) : <p className="muted">No approved templates yet. Approve one below, then send from a task.</p>}
    </section>

    {pending.length > 0 && <section className="panel" aria-labelledby="templates-pending">
      <h2 id="templates-pending">Awaiting a decision or rejected</h2>
      <ul className="task-list">{pending.map((template) => {
        const revision = templateRevisions(template.id, revisions)[0];
        const canRevise = owner || template.created_by === viewer;
        return <li key={template.id}><div className="task-text">
          <small>{emailUseCases[template.use_case]}{template.created_by === viewer ? ' · your submission' : ''}</small>
          <strong>{template.name}</strong>
          <small>{emailTemplateStatuses[template.status]}
            {template.review_note ? ` · ${template.review_note}` : ''}</small>
          {revision && <details className="mail"><summary>Read revision {revision.revision}</summary>
            <p><strong>{revision.subject}</strong></p>
            <pre className="prose">{revision.body}</pre>
          </details>}
          {canRevise && <details className="integration-settings">
            <summary>Revise before approval</summary>
            <TemplateForm template={template} subject={revision?.subject} body={revision?.body} />
          </details>}
        </div><span className="status" data-status={template.status === 'rejected' ? 'failed' : 'review'}>
          {emailTemplateStatuses[template.status]}</span></li>;
      })}</ul>
    </section>}

    <section className="panel" aria-labelledby="templates-new">
      <h2 id="templates-new">New template</h2>
      <p>Write the reusable text. It waits for the owner’s approval before it can send.</p>
      <p className="muted">Field names use lower case and underscores. Suggested fields:&nbsp;
        {suggestedMergeFields.map((field) => <code key={field}>{`{{${field}}}`} </code>)}
      </p>
      <TemplateForm />
    </section>
  </>;
}
