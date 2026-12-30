'use client';

import { useActionState } from 'react';
import { ClipboardList, MessageSquare, PencilLine } from 'lucide-react';
import {
  fields, isDateField, isListField, projectQuestions, type Field, type Project, type ProjectPanelState, type ProjectReview
} from '../../lib/project';
import { answerProjectQuestion, queueProjectReview, reviewProjectDraft, type AnswerState } from './actions';
import { ProjectDialog } from './dialog';
import { useProjectPanel } from './panel-state';
import styles from './projects.module.css';

const PANELS = ['supervisor-answer', 'supervisor-apply', 'supervisor-dismiss'] as const;

function AnswerInput({ field, name, initial, required }: {
  field: Field; name: string; initial?: string | null; required?: boolean;
}) {
  if (isListField(field) || field === 'description') {
    return <textarea name={name} rows={isListField(field) ? 3 : 4} defaultValue={initial ?? ''}
      maxLength={isListField(field) ? 3800 : fields[field].max} required={required}
      placeholder={field === 'team' ? 'One person per line, e.g. John Neal — Design Director'
        : field === 'rooms' ? 'One room per line' : undefined} />;
  }
  return <input name={name} type={isDateField(field) ? 'date' : 'text'} defaultValue={initial ?? ''}
    maxLength={fields[field].max} required={required} />;
}

function AnswerForm({ project, field, version, onCancel }: {
  project: Project; field: Field; version: number; onCancel: () => void;
}) {
  const [state, action, pending] = useActionState(answerProjectQuestion, {} as AnswerState);
  return <form action={action} className="stack">
    <p className="prose">{fields[field].prompt}</p>
    <p className="muted"><strong>{fields[field].label}</strong> · Owner only. The answer updates the project overview straight away.</p>
    <input type="hidden" name="project" value={project.id} />
    <input type="hidden" name="field" value={field} />
    <input type="hidden" name="version" value={project.version} />
    <label>{fields[field].label}<AnswerInput field={field} name="answer" initial={state.values?.answer} required /></label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Send answer'}</button>
      <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>
    </div>
  </form>;
}

export function SupervisorPanel({ project, review, model, owner, preview, initialPanel }: {
  project: Project; review: ProjectReview | null; model: boolean; owner: boolean;
  preview?: boolean; initialPanel?: ProjectPanelState | null;
}) {
  const { open, openPanel, close } = useProjectPanel(project.id, PANELS, initialPanel);
  const current = review?.project_version === project.version;
  const proposal = current && review?.status === 'review' ? review.project_proposal : null;
  const suggestions = Object.entries(proposal ?? {});
  const prompts = projectQuestions(project, proposal);
  const isSigned = project.signoff_status === 'signed';
  const canQueue = Boolean(project.source_brief && model && !isSigned && (!review || review.status === 'failed'));
  const openField = open?.panel === 'supervisor-answer' && open.field && prompts.includes(open.field) ? open.field : null;

  return <section className="panel project-card" id="supervisor" aria-labelledby="supervisor-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Project Supervisor</p><h2 id="supervisor-title">Brief and facts</h2></div>
      <span className="status">Holly Daze</span>
    </div>
    <div className={`project-card-body ${styles.stack}`}>
      {project.source_ref && <p className={styles.metaLine}><span>Source enquiry {project.source_ref}</span></p>}
      {review?.status === 'queued' || review?.status === 'running'
        ? <p className="muted">Holly Daze is reading the brief. Proposed facts appear here for confirmation.</p> : null}
      {review?.status === 'failed' && <p className="project-warning">The brief review failed. You can queue it again.</p>}
      {review?.status === 'review' && <>
        <h3>Details found in the brief</h3>
        {current ? suggestions.length ? <dl className={styles.proposalList}>
          {suggestions.map(([key, item]) => <div key={key}>
            <dt>{fields[key as Field].label}</dt>
            <dd>
              {Array.isArray(item.value) ? item.value.join(', ') : item.value}
              <blockquote><span className="eyebrow">Passage from the brief</span>{item.evidence}</blockquote>
            </dd>
          </div>)}
        </dl> : <p className="muted">The brief did not establish additional facts. The missing items below still need a person to confirm.</p>
          : <p className="project-warning">The project changed after this review, so these suggestions are stale. Close the draft and queue a fresh review.</p>}
        {!preview && current && <div className={styles.cardActions}>
          {!isSigned && suggestions.length > 0 && <button type="button" className="button" onClick={() => openPanel('supervisor-apply', { hash: 'supervisor' })}>
            Review and apply facts
          </button>}
          <button type="button" className="button secondary" onClick={() => openPanel('supervisor-dismiss', { hash: 'supervisor' })}>Close draft</button>
        </div>}
      </>}
      {!preview && canQueue && <form action={queueProjectReview} className={styles.inlineForm}>
        <input type="hidden" name="project" value={project.id} />
        <input type="hidden" name="version" value={project.version} />
        <button className="button secondary"><ClipboardList size={15} aria-hidden /> Review brief with Holly Daze</button>
        {!proposal && <span className="muted">Holly Daze reads the original brief and proposes only details backed by a passage.</span>}
      </form>}
      {!preview && !model && project.source_brief && !isSigned && <p className="muted">Connect the model in Integrations to run an automated brief review.</p>}
      {!isSigned && <div className={styles.promptList}>
        <h3><MessageSquare size={17} aria-hidden /> Questions for John <span className={styles.ownerTag}>Owner answers</span></h3>
        {prompts.length ? prompts.map((field) => <div key={field} className={styles.promptRow}>
          <div>
            <strong>{fields[field].label}</strong>
            <small>{fields[field].prompt}</small>
          </div>
          {owner && !preview
            ? <button type="button" className="button secondary" onClick={() => openPanel('supervisor-answer', { field, hash: 'supervisor' })}>
              <PencilLine size={14} aria-hidden /> Answer
            </button>
            : <span className="muted">{preview ? 'Preview: owner only' : 'Waiting for the studio owner'}</span>}
        </div>) : <p className="muted">Every overview fact is accounted for.</p>}
      </div>}
      {project.source_brief && <details className="project-source"><summary>Read original brief</summary><p className="prose">{project.source_brief}</p></details>}
    </div>

    {open?.panel === 'supervisor-answer' && <ProjectDialog titleId="supervisor-dialog-title" eyebrow="Owner only" title="Answer a Project Supervisor question"
      meta={openField ? <span>{fields[openField].label}</span> : undefined} onClose={close}>
      {openField && owner ? <AnswerForm project={project} field={openField} version={project.version} onCancel={close} />
        : <p className="notice" role="alert">{!owner ? 'Only the studio owner answers Project Supervisor questions.'
          : 'That question is already answered or is not on the project. Refresh the page and check the remaining questions.'}</p>}
    </ProjectDialog>}
    {open?.panel === 'supervisor-apply' && <ProjectDialog titleId="supervisor-dialog-title" eyebrow="Brief review" title="Apply reviewed details" wide
      onClose={close}>
      {review && current && proposal && suggestions.length > 0 && !isSigned ? <>
        <p className="prose">These details were found in the original brief. Applying them adds only the missing facts; existing values on the project stay unchanged. Closed decisions and the client link are not touched.</p>
        <ul className={styles.checkList}>
          {suggestions.map(([key, item]) => <li key={key}><strong>{fields[key as Field].label}:</strong> {Array.isArray(item.value) ? item.value.join(', ') : item.value}</li>)}
        </ul>
        <form action={reviewProjectDraft} className={styles.formActions}>
          <input type="hidden" name="project" value={project.id} />
          <input type="hidden" name="review" value={review.id} />
          <input type="hidden" name="version" value={project.version} />
          <button className="button" name="decision" value="apply">Apply confirmed facts</button>
          <button type="button" className="button secondary" onClick={close}>Cancel</button>
        </form>
      </> : <p className="notice" role="alert">This review is no longer current, or it has no facts to apply. Refresh the project and check the brief review.</p>}
    </ProjectDialog>}
    {open?.panel === 'supervisor-dismiss' && <ProjectDialog titleId="supervisor-dialog-title" eyebrow="Brief review" title="Close the brief draft?"
      onClose={close}>
      <p className="prose">The proposed facts will be discarded and the review task will close. You can queue a fresh review later. Nothing on the project changes.</p>
      {review && <form action={reviewProjectDraft} className={styles.formActions}>
        <input type="hidden" name="project" value={project.id} />
        <input type="hidden" name="review" value={review.id} />
        <input type="hidden" name="version" value={project.version} />
        <button className="button" name="decision" value="dismiss">Close draft</button>
        <button type="button" className="button secondary" onClick={close}>Keep draft</button>
      </form>}
    </ProjectDialog>}
  </section>;
}
