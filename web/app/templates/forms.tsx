'use client';

import Link from 'next/link';
import { useActionState, useRef, useState } from 'react';
import {
  emailUseCases, hasInvalidMergeToken, maxMergeFields, sampleTemplateValues, templateFieldReport,
  type EmailTemplateRecord, type EmailUseCase, type TemplateFormState
} from '../../lib/email-template';
import { TemplateMessagePreview } from './message-preview';
import { reviewTemplateAction, submitTemplateAction } from './actions';
import styles from './templates.module.css';

const controlCharacters = /[\u0000-\u001f\u007f]/;

/** Create a template or propose a revision. Keeps input on error and shows a live sample preview. */
export function TemplateEditorForm({ mode, template, initialSubject = '', initialBody = '', initialNote = '',
  closeHref, today, returnUseCase = null, returnQuery = '' }: {
  mode: 'create' | 'revise';
  template?: EmailTemplateRecord;
  initialSubject?: string;
  initialBody?: string;
  initialNote?: string;
  closeHref: string;
  today: string;
  returnUseCase?: EmailUseCase | null;
  returnQuery?: string;
}) {
  const [state, action, pending] = useActionState<TemplateFormState, FormData>(submitTemplateAction, {});
  const [name, setName] = useState(template?.name ?? '');
  const [useCase, setUseCase] = useState<EmailUseCase>(template?.use_case ?? 'enquiry_reply');
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [note, setNote] = useState(initialNote);

  const report = templateFieldReport(subject, body);
  const invalidTokens = hasInvalidMergeToken(subject) || hasInvalidMergeToken(body);
  const tooManyFields = report.fields.length > maxMergeFields;
  const issues: string[] = [];
  if (invalidTokens) issues.push('Use lowercase field names with underscores inside double braces, such as {{client_name}}.');
  if (tooManyFields) issues.push(`Use up to ${maxMergeFields} different fields.`);
  if (report.protectedFields.length > 0) {
    issues.push(`Remove sign-in fields managed by authentication: ${report.protectedFields.map((key) => `{{${key}}}`).join(', ')}.`);
  }
  if (mode === 'create' && !name.trim()) issues.push('Enter a template name.');
  if (mode === 'create' && name.length > 120) issues.push('Keep the name under 120 characters.');
  if (!subject.trim()) issues.push('Enter a subject.');
  if (subject.length > 160 || controlCharacters.test(subject)) issues.push('Keep the subject under 160 characters, on one line.');
  if (!body.trim()) issues.push('Write the message.');
  if (body.length > 10000) issues.push('Keep the message under 10,000 characters.');
  if (note.trim().length < 3) issues.push('Add a change note of at least 3 characters.');
  if (note.length > 400) issues.push('Keep the change note under 400 characters.');
  const blocked = issues.length > 0;
  const sample = sampleTemplateValues(useCase, today);
  const error = state.error;
  const submitLabel = mode === 'create' ? 'Save as needs review' : 'Save revision for review';

  return <form action={action} className="stack" noValidate>
    <input type="hidden" name="intent" value={mode} />
    {template && <input type="hidden" name="template" value={template.id} />}
    {returnUseCase && <input type="hidden" name="ret_use_case" value={returnUseCase} />}
    {returnQuery && <input type="hidden" name="ret_q" value={returnQuery} />}
    {mode === 'create'
      ? <>
        <label>Name
          <input name="name" required maxLength={120} value={name} placeholder="Enquiry acknowledgement"
            onChange={(event) => setName(event.target.value)} autoComplete="off" />
        </label>
        <label>Use case
          <select name="use_case" value={useCase} onChange={(event) => setUseCase(event.target.value as EmailUseCase)}>
            {Object.entries(emailUseCases).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </>
      : <p className={styles.meta}>
        <strong>{template?.name}</strong> · {template ? emailUseCases[template.use_case] : ''}
        {template && template.version > 0 ? ` · currently approved version ${template.version}` : ' · not yet approved'}
      </p>}

    <label>Subject
      <input name="subject" required maxLength={160} value={subject}
        placeholder="Thank you for your enquiry, {{client_name}}"
        onChange={(event) => setSubject(event.target.value)} />
      <span className={styles.counter}>{subject.length} / 160 characters</span>
    </label>
    <label>Message
      <textarea name="body" required maxLength={10000} rows={10} value={body}
        placeholder={'Hello {{client_name}},\n\nThank you for your enquiry about {{project_name}}. I will reply by {{reply_by}}.\n\nJohn'}
        onChange={(event) => setBody(event.target.value)} />
      <span className={styles.counter}>{body.length} / 10,000 characters</span>
    </label>
    <label>{mode === 'create' ? 'Why this template exists' : 'What changed in this revision'}
      <textarea name="change_note" required minLength={3} maxLength={400} rows={2} value={note}
        placeholder={mode === 'create' ? 'First version. What is it for?' : 'What changed and why?'}
        onChange={(event) => setNote(event.target.value)} />
    </label>
    <p className="muted">
      Field names use double braces and lower case, such as <code>{'{{client_name}}'}</code>. Up to {maxMergeFields} fields.
      Only an approved version can send.
    </p>

    {issues.length > 0
      ? (mode === 'create' && !name.trim() && !subject.trim() && !body.trim() && !error
        ? <p id="template-form-issue" className="muted">Add a name, a subject and a message. The sample preview updates as you type.</p>
        : <p id="template-form-issue" role="alert" className={styles.formError}>{issues.join(' ')}</p>)
      : <p id="template-form-issue" role="status" className="muted">Ready to save for owner review.{mode === 'revise' && template && template.version > 0
        ? ` Version ${template.version} stays in use for sends until the owner decides.` : ''}</p>}
    {error && <p role="alert" className={styles.formError}>{error}</p>}

    <div className={styles.formSplit}>
      <div className="stack">
        <div className={styles.actions}>
          <button className="button" type="submit" disabled={blocked || pending} aria-describedby="template-form-issue">
            {pending ? 'Saving…' : submitLabel}
          </button>
          <Link className="button secondary" href={closeHref} scroll={false} prefetch={false}>Cancel</Link>
        </div>
        <p className="muted">
          {mode === 'create'
            ? 'A new template starts as needs review. Only the owner approves it. Nothing can send until then.'
            : 'Proposed changes wait for owner approval. The approved copy stays available to send until it is approved.'}
        </p>
      </div>
      <div>
        {subject.trim() || body.trim()
          ? <TemplateMessagePreview recipient="Sample recipient (not sent)" subject={subject} body={body} values={sample}
            label="Sample preview — nothing is sent from here"
            note="Standard fields use sample values. Custom fields stay as placeholders until someone fills them when sending." />
          : <p className={styles.quietLine}>Start typing a subject and message to see the exact sample preview.</p>}
      </div>
    </div>
  </form>;
}

/** Approve or reject a waiting revision, with the reason rule checked before submit. */
export function ReviewForm({ templateId, revision, closeHref, returnUseCase = null, returnQuery = '' }: {
  templateId: string;
  revision: number;
  closeHref: string;
  returnUseCase?: EmailUseCase | null;
  returnQuery?: string;
}) {
  const [state, action, pending] = useActionState<TemplateFormState, FormData>(reviewTemplateAction, {});
  const [note, setNote] = useState('');
  const [clientError, setClientError] = useState('');
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const error = clientError || state.error;

  return <form action={action} className={`stack ${styles.reviewBox}`} onSubmit={(event) => {
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (note.length > 800) {
      event.preventDefault();
      setClientError('Keep the review note under 800 characters.');
      noteRef.current?.focus();
      return;
    }
    if (submitter?.value === 'reject' && note.trim().length < 3) {
      event.preventDefault();
      setClientError('Add a short reason (at least 3 characters) so the author knows what to change.');
      noteRef.current?.focus();
      return;
    }
    setClientError('');
  }}>
    <input type="hidden" name="template" value={templateId} />
    <input type="hidden" name="revision" value={revision} />
    {returnUseCase && <input type="hidden" name="ret_use_case" value={returnUseCase} />}
    {returnQuery && <input type="hidden" name="ret_q" value={returnQuery} />}
    <h3>Your decision</h3>
    <p className="muted">
      Approve makes this the only version that can send. Reject keeps the current copy in use and needs a short reason.
      Your name and the time are recorded in London time.
    </p>
    <label>Review note <span className={styles.counter}>(required to reject, optional to approve)</span>
      <textarea ref={noteRef} name="note" rows={3} maxLength={800} value={note}
        placeholder="Optional when approving. Required when rejecting."
        onChange={(event) => { setNote(event.target.value); if (clientError) setClientError(''); }} />
    </label>
    {error && <p role="alert" className={styles.formError}>{error}</p>}
    <div className="project-buttons">
      <button className="button" type="submit" name="decision" value="approve" disabled={pending}>
        {pending ? 'Saving…' : 'Approve to send'}
      </button>
      <button className="button secondary" type="submit" name="decision" value="reject" disabled={pending}>
        Reject revision
      </button>
      <Link className="button secondary" href={closeHref} scroll={false} prefetch={false}>Cancel</Link>
    </div>
  </form>;
}
