import Link from 'next/link';
import { handoffsForTaskHistory, taskAuditActor, taskAuditLabel, taskAuditPageHref, taskHandoffPresentation, taskHandoffTimes, taskHistoryRelatedHref } from '../lib/task-decision-history';
import type { Handoff, HandoffMapTasks } from '../lib/handoffs';
import { team, type Agent } from '../lib/studio';
import type { StudioEvent } from './task-history';

const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' });

export interface TaskAuditPage {
  page: number;
  hasMore: boolean;
  open: boolean;
  unavailable: boolean;
  handoffsUnavailable: boolean;
}

function RecordedTime({ at }: { at: string }) {
  const value = new Date(at);
  return Number.isFinite(value.getTime())
    ? <time dateTime={at}>{date.format(value)}</time>
    : <small className="muted">Time not recorded</small>;
}

/** Read-only provenance, separate from changing/approving the current task. */
export function TaskDecisionHistory({ taskId, events, viewer, owner, handoffs, tasks, audit, taskHref }: {
  taskId: string; events: StudioEvent[]; viewer?: string; owner: boolean;
  handoffs: Handoff[]; tasks: HandoffMapTasks; audit?: TaskAuditPage; taskHref?: string;
}) {
  const linked = handoffsForTaskHistory(handoffs, taskId, new Set(Object.keys(tasks)), owner);
  const page = audit?.page ?? 1;
  return <details className="mail" id="decision-history" open={audit?.open}>
    <summary>Decision history</summary>
    {!owner && <p className="muted">Only the studio owner can see delivery details or retry an email.</p>}
    <section aria-label="Recorded task actions">
      <h4>Recorded task actions</h4>
      {audit?.unavailable ? <p role="status">Task history could not be loaded. Refresh to try again.</p>
        : events.length ? <ol className="project-activity">{events.map((event) => <li key={event.id}>
          <strong>{taskAuditLabel(event.action)}</strong>
          {event.action === 'Task reassigned' && Object.hasOwn(team, event.detail) &&
            <span>Assigned to {team[event.detail as Agent].name}</span>}
          <small className="muted">{taskAuditActor(event.actor, viewer)}</small>
          <RecordedTime at={event.at} />
        </li>)}</ol> : <p className="muted">{page > 1 ? 'No actions on this page.' : 'No task actions recorded.'}</p>}
      {!audit?.unavailable && taskHref && (page > 1 || audit?.hasMore) &&
        <nav className="project-buttons" aria-label="Task history pages">
          {page > 1 && <Link className="text-link" href={taskAuditPageHref(taskHref, page - 1)}>Newer actions</Link>}
          <span>Page {page}</span>
          {audit?.hasMore && <Link className="text-link" href={taskAuditPageHref(taskHref, page + 1)}>Older actions</Link>}
        </nav>}
    </section>
    <section aria-label="Handoffs involving this task">
      <h4>Handoffs involving this task</h4>
      {audit?.handoffsUnavailable && <p role="status">Handoff history could not be checked in full.</p>}
      {linked.length ? <ol className="project-activity">{linked.map((row) => {
        const counterpart = (row.source_task_id === taskId ? row.task_id : row.source_task_id) ?? '';
        const related = tasks[counterpart];
        const handoff = taskHandoffPresentation(row);
        return <li key={row.id}>
          <strong>{row.subject}</strong>
          <span>{handoff.from} → {handoff.to} · {handoff.status}</span>
          {row.created_by && <small className="muted">Recorded by {taskAuditActor(row.created_by, viewer)}</small>}
          {row.exception_reason && <p className="prose">Recorded routing reason: {row.exception_reason}</p>}
          <dl className="project-facts">{taskHandoffTimes(row).map(({ label, at }) =>
            <div key={label}><dt>{label}</dt><dd><RecordedTime at={at} /></dd></div>)}</dl>
          {related && related.id !== taskId && <Link className="text-link" href={taskHistoryRelatedHref(taskHref ?? '/', related.id)}>Open {related.title}</Link>}
        </li>;
      })}</ol> : !audit?.handoffsUnavailable ? <p className="muted">No handoffs recorded directly on this task.</p> : null}
    </section>
  </details>;
}
