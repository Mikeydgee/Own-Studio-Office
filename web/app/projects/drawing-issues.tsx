import Link from 'next/link';
import { londonTime } from '../../lib/studio-time';
import { showProjectDate } from '../../lib/project';
import { recordDrawingIssue, voidDrawingIssue } from './actions';

export const drawingPageSize = 15;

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
  voided: 'Drawing issue marked as recorded in error.',
  duplicate: 'This revision is already recorded for that drawing. An owner can mark an incorrect entry before you record it again.',
  invalid: 'Enter a drawing reference, revision and a date on or before today.',
  failed: 'The drawing issue could not be saved. Refresh the project and try again.',
  'survey-required': 'Construction issue was not recorded. Name its surveyed room, check the measurements for that room and resolve any blocking assumptions first.'
};

export function DrawingIssues({ project, issues, owner, notice, page }: {
  project: string; issues: DrawingIssue[] | null; owner: boolean; notice?: string; page: number
}) {
  const today = londonTime().date;
  const pageUrl = (number: number) => `/projects/${project}?issues=${number}#drawing-issues`;
  return <section className="panel project-card" id="drawing-issues" aria-labelledby="drawing-issues-title">
    <div className="panel-heading"><h2 id="drawing-issues-title">Drawing issues</h2></div>
    <div className="project-card-body">
      {notice && Object.hasOwn(notices, notice) && <p className="notice" role={notice === 'recorded' || notice === 'voided' ? 'status' : 'alert'}>
        {notices[notice as keyof typeof notices]}
      </p>}
      {issues === null ? <p role="status">The drawing issue log is unavailable.</p> : <>
        {issues.length ? <ul className="project-activity" aria-label="Drawing revisions emailed to the client">
          {issues.slice(0, drawingPageSize).map((issue) => <li key={issue.id}>
            <strong>{issue.drawing_ref} · Rev {issue.revision}</strong>
            <time dateTime={issue.issued_on}>{issue.voided_at ? 'Entered date' : 'Emailed'} {showProjectDate(issue.issued_on)}</time>
            {issue.issue_purpose === 'concept' && <span>Concept only</span>}
            {issue.issue_purpose === 'construction' && <span>Construction · {issue.survey_room} · survey evidence retained</span>}
            {issue.email_subject && <span>{issue.email_subject}</span>}
            {issue.voided_at ? <span className="muted">Recorded in error</span> : <Link className="text-link"
              href={`/projects/${project}?decisionDrawing=${issue.id}#decisions`}>Add decision for this revision</Link>}
            {!issue.voided_at && owner && <details className="project-source">
              <summary>Correct this entry</summary>
              <form action={voidDrawingIssue} className="stack project-action">
                <input type="hidden" name="project" value={project} />
                <input type="hidden" name="issue" value={issue.id} />
                <button className="button secondary">Mark as recorded in error</button>
              </form>
            </details>}
          </li>)}
        </ul> : <p className="muted">{page ? 'There are no drawing issues on this page.' : 'No drawing issues recorded yet.'}</p>}
        {(page > 0 || issues.length > drawingPageSize) && <nav className="project-buttons project-action" aria-label="Drawing issue pages">
          {page > 0 && <Link className="text-link" href={pageUrl(page - 1)}>Newer issues</Link>}
          {issues.length > drawingPageSize && <Link className="text-link" href={pageUrl(page + 1)}>Older issues</Link>}
        </nav>}
        <details className="project-source" open={notice === 'invalid' || notice === 'duplicate' || notice === 'failed'}>
          <summary>Record a drawing issue</summary>
          <p>Log the revision after you email the DWG. Before sending anything for construction, check the <Link href={`/projects/${project}/operations#survey`}>project survey</Link>. This log never sends a file.</p>
          <form action={recordDrawingIssue} className="stack project-action">
            <input type="hidden" name="project" value={project} />
            <label>Drawing reference or DWG filename<input name="drawing_ref" maxLength={120} required /></label>
            <div className="form-grid">
              <label>Revision<input name="revision" maxLength={32} required /></label>
              <label>Date emailed<input name="issued_on" type="date" defaultValue={today} max={today} required /></label>
            </div>
            <label>Issue purpose<select name="issue_purpose" defaultValue="general">
              <option value="general">General record</option><option value="concept">Concept only</option>
              <option value="construction">For construction</option>
            </select></label>
            <label>Survey room (construction only)<input name="survey_room" maxLength={80} placeholder="Use the room name in the survey record" /></label>
            <label className="checkbox"><input type="checkbox" name="survey_checked" value="yes" /> For construction: I checked this drawing against the required survey measurements for the named room.</label>
            <label>Email subject (optional)<input name="email_subject" maxLength={180} /></label>
            <button className="button">Record issue</button>
          </form>
        </details>
      </>}
    </div>
  </section>;
}
