'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { CircleAlert, Plus } from 'lucide-react';
import { showProjectDate, type ProjectPanelState } from '../../lib/project';
import { londonTime } from '../../lib/studio-time';
import { recordDrawingIssue, voidDrawingIssue, type DrawingIssueState } from './actions';
import { ProjectDialog } from './dialog';
import { useProjectPanel } from './panel-state';
import { drawingPageSize } from './project-limits';
import styles from './projects.module.css';

const PANELS = ['drawing-new', 'drawing-void'] as const;

type DrawingIssue = {
  id: string;
  drawing_ref: string;
  revision: string;
  issued_on: string;
  email_subject: string | null;
  voided_at: string | null;
  issue_purpose?: 'general' | 'concept' | 'construction';
  survey_room?: string | null;
};

const notices = {
  recorded: 'Drawing issue recorded.',
  voided: 'Drawing issue marked as recorded in error. Staff can record the corrected revision.',
  duplicate: 'This revision is already recorded for that drawing. An owner can mark an incorrect entry before you record it again.',
  invalid: 'Enter a drawing reference, revision and a date on or before today.',
  failed: 'The drawing issue could not be saved. Refresh the project and try again.',
  'survey-required': 'Construction issue was not recorded. Name its surveyed room, check the measurements for that room and resolve any blocking assumptions first.'
};

function RecordForm({ project, today, onCancel }: { project: string; today: string; onCancel: () => void }) {
  const [state, action, pending] = useActionState(recordDrawingIssue, {} as DrawingIssueState);
  const entered = state.values;
  const purpose = entered?.issue_purpose ?? 'general';
  return <form action={action} className="stack">
    <p className="prose">Log the revision after you email the DWG. Before sending anything for construction, check the <Link href={`/projects/${project}/operations#survey`}>project survey</Link>. This log never sends a file.</p>
    <input type="hidden" name="project" value={project} />
    <label>Drawing reference or DWG filename<input name="drawing_ref" maxLength={120} defaultValue={entered?.drawing_ref ?? ''} required autoFocus /></label>
    <div className="form-grid">
      <label>Revision<input name="revision" maxLength={32} defaultValue={entered?.revision ?? ''} required /></label>
      <label>Date emailed<input name="issued_on" type="date" defaultValue={entered?.issued_on ?? today} max={today} required /></label>
    </div>
    <label>Issue purpose<select name="issue_purpose" defaultValue={purpose}>
      <option value="general">General record</option><option value="concept">Concept only</option>
      <option value="construction">For construction</option>
    </select></label>
    <label>Survey room (construction only)<input name="survey_room" maxLength={80} defaultValue={entered?.survey_room ?? ''} placeholder="Use the room name in the survey record" /></label>
    <label className="checkbox"><input type="checkbox" name="survey_checked" value="yes" defaultChecked={entered?.survey_checked === true} /> For construction: I checked this drawing against the required survey measurements for the named room.</label>
    <label>Email subject (optional)<input name="email_subject" maxLength={180} defaultValue={entered?.email_subject ?? ''} /></label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Recording…' : 'Record issue'}</button>
      <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>
    </div>
  </form>;
}

export function DrawingIssues({ project, issues, owner, notice, page, initialPanel }: {
  project: string; issues: DrawingIssue[] | null; owner: boolean; notice?: string; page: number;
  initialPanel?: ProjectPanelState | null;
}) {
  const today = londonTime().date;
  const { open, openPanel, close } = useProjectPanel(project, PANELS, initialPanel);
  const pageUrl = (number: number) => `/projects/${project}?issues=${number}#drawing-issues`;
  const active = issues?.filter((issue) => !issue.voided_at) ?? [];
  const selected = open?.issue && issues ? issues.find((issue) => issue.id === open.issue) ?? null : null;

  return <section className="panel project-card" id="drawing-issues" aria-labelledby="drawing-issues-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Register</p><h2 id="drawing-issues-title">Drawing issues</h2></div>
      {issues !== null && <button type="button" className="button secondary" onClick={() => openPanel('drawing-new', { hash: 'drawing-issues' })}>
        <Plus size={15} aria-hidden /> Record issue
      </button>}
    </div>
    <div className={`project-card-body ${styles.stack}`}>
      {notice && Object.hasOwn(notices, notice) && <p className="notice" role={notice === 'recorded' || notice === 'voided' ? 'status' : 'alert'}>
        {notices[notice as keyof typeof notices]}
      </p>}
      <p className="muted">Log each DWG emailed to the client. The register is staff-only and never appears on the public client link.</p>
      <p><Link className="button secondary" href={`/projects/${project}/drawings`}>Open drawings and checks</Link></p>
      {issues === null ? <p role="status" className="notice">The drawing issue log is unavailable. Refresh the project and try again.</p>
        : issues.length ? <ul className={styles.cardList} aria-label="Drawing revisions emailed to the client">
          {issues.slice(0, drawingPageSize).map((issue) => <li key={issue.id} id={`drawing-issue-${issue.id}`} className={styles.card} data-tone={issue.voided_at ? 'info' : 'clear'}>
            <div className={styles.cardHead}>
              <div className={styles.cardTitle}>
                <small className="eyebrow">{issue.voided_at ? 'Recorded in error' : 'Issued drawing'}</small>
                <h3>{issue.drawing_ref} · Rev {issue.revision}</h3>
              </div>
              <span className="status" data-status={issue.voided_at ? undefined : 'done'}>{issue.voided_at ? 'Voided' : 'Current'}</span>
            </div>
            <p className={styles.metaLine}>
              <time dateTime={issue.issued_on}>{issue.voided_at ? 'Entered date' : 'Emailed'} {showProjectDate(issue.issued_on)}</time>
              {issue.issue_purpose === 'concept' && <span>Concept only</span>}
              {issue.issue_purpose === 'construction' && <span>Construction · {issue.survey_room} · survey evidence retained</span>}
              {issue.email_subject && <span>Subject: {issue.email_subject}</span>}
            </p>
            {!issue.voided_at && <div className={styles.cardActions}>
              <Link className="button secondary" href={`/projects/${project}?decisionDrawing=${issue.id}#decisions`}>Add decision for this revision</Link>
              {owner && <button type="button" className="button secondary" onClick={() => openPanel('drawing-void', { issue: issue.id, hash: `drawing-issue-${issue.id}` })}>Correct this entry</button>}
            </div>}
          </li>)}
        </ul> : <div className={styles.empty}>
          <p>{page ? 'There are no drawing issues on this page.' : 'No drawing issues recorded yet. After emailing a DWG to the client, record the reference, revision and sent date.'}</p>
          {page === 0 && <button type="button" className="button" onClick={() => openPanel('drawing-new', { hash: 'drawing-issues' })}><Plus size={15} aria-hidden /> Record the first issue</button>}
        </div>}
      {issues !== null && (page > 0 || issues.length > drawingPageSize) && <nav className="project-buttons" aria-label="Drawing issue pages">
        {page > 0 && <Link className="text-link" href={pageUrl(page - 1)}>Newer issues</Link>}
        {issues.length > drawingPageSize && <Link className="text-link" href={pageUrl(page + 1)}>Older issues</Link>}
      </nav>}
    </div>

    {open?.panel === 'drawing-new' && <ProjectDialog titleId="drawing-dialog-title" eyebrow="Drawing issues" title="Record a drawing issue"
      meta={<span>{active.length ? `${active.length} current ${active.length === 1 ? 'revision' : 'revisions'} on record.` : 'No current drawing revision is on record yet.'}</span>}
      onClose={close}>
      <RecordForm project={project} today={today} onCancel={close} />
    </ProjectDialog>}
    {open?.panel === 'drawing-void' && <ProjectDialog titleId="drawing-dialog-title" eyebrow="Owner only" title="Mark as recorded in error"
      onClose={close}>
      {selected && owner ? <>
        <p className="notice" role="alert"><CircleAlert size={15} aria-hidden /> <strong>{selected.drawing_ref} · Rev {selected.revision}</strong> will be kept in the register as recorded in error. It is removed from current drawings, so a corrected revision can be recorded. Open decisions cannot link it afterwards.</p>
        <form action={voidDrawingIssue} className={styles.formActions}>
          <input type="hidden" name="project" value={project} />
          <input type="hidden" name="issue" value={selected.id} />
          <button className="button">Mark as recorded in error</button>
          <button type="button" className="button secondary" onClick={close}>Keep this issue</button>
        </form>
      </> : <p className="notice" role="alert">Only the studio owner can correct a drawing issue, and only for an issue on this page.</p>}
    </ProjectDialog>}
  </section>;
}
