import Link from 'next/link';
import { HandoffForm } from './handoff-form';
import { defaultHandoffPayload, handoffSummary, type Handoff } from '../../lib/handoffs';
import { team, ukDate, type Task } from '../../lib/studio';

const statusLabel = {
  queued: 'Queued',
  accepted: 'With the agent',
  completed: 'Complete'
} as const;

export function HandoffThread({ rows, currentTaskId }: { rows: Handoff[]; currentTaskId?: string }) {
  return <ol className="handoff-thread">
    {rows.map((row) => <li className="handoff-row" key={row.id}>
      <div className="handoff-meta">
        <span>Hop {row.hop}</span>
        <span>{team[row.from_agent].name} → {team[row.to_agent].name}</span>
        <span className="handoff-status" data-status={row.status}>{statusLabel[row.status]}</span>
        <time dateTime={row.created_at}>{ukDate.format(new Date(row.created_at))}</time>
      </div>
      <strong>{row.subject}</strong>
      <p className="prose">{row.message}</p>
      {row.exception_reason && <p className="handoff-reason"><b>Exception:</b> {row.exception_reason}</p>}
      <details className="handoff-data">
        <summary>Shared data</summary>
        <pre>{JSON.stringify(row.payload, null, 2)}</pre>
      </details>
      <div className="handoff-links">
        {row.task_id && row.task_id !== currentTaskId && <Link className="text-link" href={`/?task=${row.task_id}#review`}>Open receiving task</Link>}
        {row.source_task_id && row.source_task_id !== currentTaskId && <Link className="text-link" href={`/?task=${row.source_task_id}#review`}>Open source task</Link>}
        {!row.task_id && <small className="muted">The receiving task was removed.</small>}
      </div>
    </li>)}
  </ol>;
}

export function HandoffPanel({ task, handoffs, owner }: {
  task: Task; handoffs: Handoff[]; owner: boolean;
}) {
  const summary = handoffSummary(handoffs);
  const canSend = task.status !== 'running';
  const payload = JSON.stringify(defaultHandoffPayload(task), null, 2);
  return <details className="mail handoff-panel" open={handoffs.length > 0}>
    <summary>Agent handoffs{handoffs.length ? ` · ${summary.open} open across ${summary.messages} ${summary.messages === 1 ? 'hop' : 'hops'}` : ''}</summary>
    <p className="muted">Agents pass work and data to each other here. Every chain is stored, and Michael is the default route. Direct routing is allowed only with a recorded exception reason.</p>
    {handoffs.length ? <HandoffThread rows={handoffs} currentTaskId={task.id} /> : <p className="muted">No handoffs yet. Send this task to the agent who should act next.</p>}
    {canSend && <HandoffForm task={task} owner={owner} defaultPayload={payload} />}
  </details>;
}
