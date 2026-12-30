import Link from 'next/link';
import { requireMember } from '../lib/access';
import { systemClient } from '../lib/supabase';
import { parseStoredWorkContext } from '../lib/studio-work-context';
import { readWorkEvidence } from '../lib/studio-work-evidence-server';
import { measurementLabels, type MeasurementKey } from '../lib/studio-work-evidence';
import { requestCriteriaRedraft, requestEvidenceRecheck, saveTaskAcceptance } from './task-work-context-actions';

export async function TaskWorkContext({ taskId, model, hasMail, activeMail, waiting }: { taskId: string; model: boolean; hasMail: boolean; activeMail: boolean; waiting: boolean }) {
  const { db } = await requireMember();
  const { data: row, error } = await db.from('studio_tasks')
    .select('id,title,detail,status,context_project_id,context_room_id,project_id,work_goal,done_when,context_criteria_needs_redraft')
    .eq('id', taskId).maybeSingle();
  if (error || !row) return null;
  const scope = parseStoredWorkContext(row.context_project_id ?? row.project_id, row.context_room_id);
  const [pack, check] = await Promise.all([
    scope ? readWorkEvidence(systemClient(), scope, [row.title, row.detail, row.work_goal, row.done_when].filter(Boolean).join(' '), { goal: row.work_goal, doneWhen: row.done_when }, { includePolicy: true }) : null,
    scope ? db.rpc('studio_task_evidence_stale', { target: taskId }) : null
  ]);
  const stale = check?.data === true;
  const editable = !activeMail && !row.project_id && ['queued', 'review', 'failed'].includes(row.status);
  const measurements = pack?.verifiedMeasurements ?? [];
  return <section className="panel integration" id="task-evidence" aria-labelledby="task-evidence-title">
    <h3 id="task-evidence-title">Goal and project evidence</h3>
    {scope && <p>
      <Link className="text-link" href={`/projects/${scope.projectId}/design-context`}>{pack?.project?.title ?? 'Project'}</Link>
      {pack?.room && <> · {pack.room}</>}
    </p>}
    {row.context_criteria_needs_redraft && <div className="notice notice--quiet" role="status">
      <p>The goal or done criteria changed. The previous draft cannot be approved or retried.</p>
      {hasMail ? <p>The existing email stays in history. Start a fresh task for corrected copy.</p>
        : waiting ? <p>Answer the open question before re-drafting.</p>
        : model && ['review', 'failed'].includes(row.status) && <form action={requestCriteriaRedraft}>
          <input type="hidden" name="task" value={taskId} />
          <button className="button secondary">Re-draft with current criteria</button>
        </form>}
    </div>}
    {row.project_id ? <p className="muted">This project review extracts facts from the source brief.</p> : editable ? <details className="mail" open={Boolean(row.work_goal || row.done_when)}>
      <summary>Goal and done criteria</summary>
      <form action={saveTaskAcceptance} className="stack">
        <input type="hidden" name="task" value={taskId} />
        <label>Goal<textarea name="goal" defaultValue={row.work_goal ?? ''} maxLength={800} rows={2} /></label>
        <label>Done when<textarea name="outcome" defaultValue={row.done_when ?? ''} maxLength={800} rows={2} /></label>
        <button className="button secondary">Save criteria</button>
      </form>
    </details> : <dl className="proposal-list">
      <div><dt>Goal</dt><dd>{row.work_goal || 'Not set'}</dd></div>
      <div><dt>Done when</dt><dd>{row.done_when || 'Not set'}</dd></div>
    </dl>}
    {scope && <>
      {(check?.error || pack?.available === false) && <p className="notice notice--quiet" role="status">Project evidence could not be checked in full.</p>}
      {stale && <div className="notice">
        <p>This draft needs rechecking before approval. Its measurement source changed or could not be checked.</p>
        {model && !hasMail && !waiting && !row.context_criteria_needs_redraft && row.context_project_id && row.status === 'review' &&
          <form action={requestEvidenceRecheck}><input type="hidden" name="task" value={taskId} />
            <button className="button secondary">Recheck the draft</button>
          </form>}
        {hasMail && <p>Do not retry the prior email. Start a fresh task for the corrected message.</p>}
      </div>}
      {measurements.length ? <ul aria-label="Current project measurements">{measurements.map((item) => <li key={item.id}>
        <Link className="text-link" href={`/projects/${scope.projectId}/design-context#measurement-${item.id}`}>
          {item.room} · {measurementLabels[item.metric as MeasurementKey]} {item.valueMm} mm
        </Link> <small>{item.source.reference} rev {item.source.revision} · measurement rev {item.revision}</small>
      </li>)}</ul> : pack?.available && <p>No current verified measurements for this task.</p>}
      {pack?.approvedInternalPolicies.length ? <ul aria-label="Approved studio policy">
        {pack.approvedInternalPolicies.map((policy) => <li key={policy.id}>
          <Link className="text-link" href={`/knowledge#knowledge-${policy.id}`}>{policy.title}</Link> · version {policy.revision}
        </li>)}
      </ul> : null}
      {pack?.playbook && <><p>{pack.playbook.summary}</p>{pack.playbook.references.map((reference) =>
        <p key={reference.key}><a className="text-link" href={reference.url}>{reference.label}</a> · {reference.applies}</p>)}</>}
    </>}
  </section>;
}
