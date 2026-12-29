'use client';

import { useActionState } from 'react';
import { Check, CircleAlert, Clock3, ShieldCheck } from 'lucide-react';
import { projectStatus, signoffSteps, type Project, type ProjectPanelState } from '../../lib/project';
import { projectSignoff, type SignoffState } from './actions';
import { ProjectDialog } from './dialog';
import { useProjectPanel } from './panel-state';
import styles from './projects.module.css';

const PANELS = ['signoff-request', 'signoff-record'] as const;

const stepStateLabel = { done: 'Done', blocked: 'Blocked', next: 'Next step', waiting: 'Waiting' } as const;
const whoLabel = { owner: 'Owner only', staff: 'Studio team', client: 'Client' } as const;

function SignoffForm({ project, kind, onCancel }: { project: Project; kind: 'request' | 'record'; onCancel: () => void }) {
  const [state, action, pending] = useActionState(projectSignoff, {} as SignoffState);
  return <form action={action} className="stack">
    <input type="hidden" name="project" value={project.id} />
    <input type="hidden" name="version" value={project.version} />
    <input type="hidden" name="action" value={kind} />
    {kind === 'request'
      ? <p className="prose">Mark sign-off as requested. The client can then approve on their project link. The project completes only after the client signs on that link, or the owner records the client approval evidence here.</p>
      : <>
        <p className="prose">Record the client’s approval evidence. This completes the project, marks it 100% and at Handover, and starts the six-week follow-up.</p>
        <label>Client approval evidence<textarea name="note" required maxLength={800} rows={3}
          defaultValue={state.values?.note ?? ''} autoFocus placeholder="For example, approval email of 18 December from Alex Sample" /></label>
      </>}
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>
        {pending ? 'Saving…' : kind === 'request' ? 'Mark sign-off requested' : 'Record sign-off and complete project'}
      </button>
      <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>
    </div>
  </form>;
}

export function SignOffPanel({ project, owner, preview, initialPanel }: {
  project: Project; owner: boolean; preview?: boolean; initialPanel?: ProjectPanelState | null;
}) {
  const { open, openPanel, close } = useProjectPanel(project.id, PANELS, initialPanel);
  const label = projectStatus(project);
  const signed = project.signoff_status === 'signed';
  const clean = project.open_snags === 0;
  const eligible = project.progress >= 60 || project.current_stage >= 4;
  const steps = signoffSteps(project);
  const message = project.signoff_note || (signed ? 'Final approval has been recorded.'
    : project.signoff_status === 'pending' ? 'Awaiting final client approval before handover.'
    : label === 'Ready to sign' ? 'Confirm the project is ready, then request client sign-off.'
    : 'Record updates to the design stages as the project progresses.');

  return <section className="panel project-card" id="sign-off" aria-labelledby="sign-off-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Handover</p><h2 id="sign-off-title">Final sign-off</h2></div>
      <span className="status" data-status={signed ? 'done' : 'review'}>{label}</span>
    </div>
    <div className={`project-card-body ${styles.stack}`}>
      <p className="prose">{message}</p>
      <ol className={styles.stepList} aria-label="Sign-off steps">
        {steps.map((step) => <li key={step.key} data-state={step.state}>
          <span className={styles.stepIcon} aria-hidden>
            {step.state === 'done' ? <Check size={14} /> : step.state === 'blocked' ? <CircleAlert size={14} /> : <Clock3 size={14} />}
          </span>
          <div>
            <div className={styles.stepHead}>
              <strong>{step.label}</strong>
              <span className={styles.stepState}>{stepStateLabel[step.state]} · {whoLabel[step.who]}</span>
            </div>
            <p>{step.detail}</p>
          </div>
        </li>)}
      </ol>
      {!signed && !clean && <p className="project-warning"><CircleAlert aria-hidden size={16} />
        {project.open_snags === null ? 'Confirm the open snag count before sign-off.' : `${project.open_snags} open ${project.open_snags === 1 ? 'snag' : 'snags'}. Resolve them before sign-off.`}
      </p>}
      {!preview && !signed && <div className={styles.cardActions}>
        {project.signoff_status === 'pending' && owner && <button type="button" className="button" onClick={() => openPanel('signoff-record', { hash: 'sign-off' })}>
          Record sign-off
        </button>}
        {project.signoff_status === 'pending' && !owner && <p className="muted"><ShieldCheck size={14} aria-hidden /> <strong>Owner only:</strong> the studio owner records the client approval evidence and completes the project.</p>}
        {project.signoff_status === null && clean && eligible && <button type="button" className="button secondary" onClick={() => openPanel('signoff-request', { hash: 'sign-off' })}>
          Mark sign-off requested
        </button>}
        {project.signoff_status === null && !(clean && eligible) && <p className="muted">Next step: {steps.find((step) => step.state === 'blocked')?.detail
          ?? 'Reach 60% progress or the Client Approval stage, with no open snags, to request sign-off.'}</p>}
      </div>}
    </div>

    {open?.panel === 'signoff-request' && <ProjectDialog titleId="signoff-dialog-title" eyebrow="Final sign-off" title="Request client sign-off" onClose={close}>
      <SignoffForm project={project} kind="request" onCancel={close} />
    </ProjectDialog>}
    {open?.panel === 'signoff-record' && <ProjectDialog titleId="signoff-dialog-title" eyebrow="Owner only" title="Record sign-off and complete the project" wide onClose={close}>
      {owner ? <SignoffForm project={project} kind="record" onCancel={close} />
        : <p className="notice" role="alert">Only the studio owner records the client approval evidence.</p>}
    </ProjectDialog>}
  </section>;
}
