import Link from 'next/link';
import { HandoffForm } from './handoff-form';
import { HandoffMap } from './map';
import { defaultHandoffPayload, handoffStatusLabel, handoffSummary, type Handoff, type HandoffMapTasks } from '../../lib/handoffs';
import { taskQuestionBlocked, type TaskQuestion } from '../../lib/task-questions';
import { team, ukDate, type Task } from '../../lib/studio';

function factLabel(key: string) {
  return key.replace(/[_-]+/g, ' ').replace(/^\w/, (character) => character.toUpperCase());
}

function factValue(value: unknown) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export function HandoffThread({ rows, currentTaskId }: { rows: Handoff[]; currentTaskId?: string }) {
  return <ol className="handoff-thread">
    {rows.map((row) => <li className="handoff-row" key={row.id}>
      <div className="handoff-meta">
        <span>Hop {row.hop}</span>
        <span>{team[row.from_agent].name} → {team[row.to_agent].name}</span>
        <span className="handoff-status" data-status={row.status}>{handoffStatusLabel[row.status]}</span>
        <time dateTime={row.created_at}>{ukDate.format(new Date(row.created_at))}</time>
      </div>
      <strong>{row.subject}</strong>
      <p className="prose">{row.message}</p>
      {row.exception_reason && <p className="handoff-reason"><b>Exception:</b> {row.exception_reason}</p>}
      <details className="handoff-data">
        <summary>Shared facts</summary>
        {Object.keys(row.payload ?? {}).length
          ? <>
            <dl className="handoff-facts">
              {Object.entries(row.payload).map(([key, value]) => <div key={key}>
                <dt>{factLabel(key)}</dt>
                <dd>{factValue(value)}</dd>
              </div>)}
            </dl>
            <details className="handoff-raw">
              <summary>Raw JSON</summary>
              <pre>{JSON.stringify(row.payload, null, 2)}</pre>
            </details>
          </>
          : <p className="muted">No shared facts.</p>}
      </details>
      <div className="handoff-links">
        {row.task_id && row.task_id !== currentTaskId && <Link className="text-link" href={`/?task=${row.task_id}#review`}>Open receiving task</Link>}
        {row.source_task_id && row.source_task_id !== currentTaskId && <Link className="text-link" href={`/?task=${row.source_task_id}#review`}>Open source task</Link>}
        {!row.task_id && <small className="muted">The receiving task was removed.</small>}
      </div>
    </li>)}
  </ol>;
}

export function HandoffPanel({ task, handoffs, tasks, questions = [], owner, readOnly = false }: {
  task: Task; handoffs: Handoff[]; tasks: HandoffMapTasks; questions?: TaskQuestion[]; owner: boolean;
  readOnly?: boolean;
}) {
  const summary = handoffSummary(handoffs);
  // One pause source: the question rows this panel already holds.
  const waiting = questions.some((question) => taskQuestionBlocked(question));
  const hasMap = handoffs.length > 0 || questions.length > 0;
  const canSend = task.status !== 'running' && !waiting;
  const payload = JSON.stringify(defaultHandoffPayload(task), null, 2);
  return <details className="mail handoff-panel" open={hasMap}>
    <summary>Agent handoffs{handoffs.length ? ` · ${summary.open} open across ${summary.messages} ${summary.messages === 1 ? 'hop' : 'hops'}` : ''}{waiting ? ' · waiting on Robin Banks' : ''}</summary>
    <p className="muted">Agents pass work and data to each other here. Every chain is stored, and Robin Banks is the default route. Direct routing is allowed only with a recorded exception reason.</p>
    {hasMap ? <>
      <div className="handoff-map-wrap">
        <p className="eyebrow">Task map</p>
        <HandoffMap rows={handoffs} tasks={tasks} questions={questions} task={task} />
      </div>
      {handoffs.length > 0 && <HandoffThread rows={handoffs} currentTaskId={task.id} />}
    </> : <p className="muted">No handoffs yet. Send this task to the agent who should act next.</p>}
    {canSend && !readOnly && <HandoffForm task={task} owner={owner} defaultPayload={payload} />}
  </details>;
}
