import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { handoffMapGroups, handoffMapTaskIds, type Handoff, type HandoffMapGroup, type HandoffMapTask, type HandoffMapTasks } from '../../lib/handoffs';
import { taskQuestionLabel, taskQuestionRoute, type TaskQuestion } from '../../lib/task-questions';
import { team, ukDate } from '../../lib/studio';

const handoffLabel = {
  queued: 'Queued',
  accepted: 'With the agent',
  completed: 'Complete'
} as const;

const taskLabel = {
  queued: 'In queue',
  running: 'In progress',
  review: 'Needs review',
  done: 'Complete',
  failed: 'Check needed'
} as const;

/** A diagram of one or more requests: origin, route hops, progress and return. */
export function HandoffMap({ rows, tasks = {}, questions = [], task }: {
  rows: Handoff[]; tasks?: HandoffMapTasks; questions?: TaskQuestion[]; task?: HandoffMapTask;
}) {
  const groups = handoffMapGroups(rows, tasks);
  // A task can ask Michael for facts before it has any handoff. Give that
  // question its own small map instead of hiding the leg.
  const questionOnly = groups.length === 0 && task && questions.length > 0;
  const waiting = questions.some((question) => question.status === 'waiting');
  const allGroups: HandoffMapGroup[] = groups.length ? groups : questionOnly ? [{
    key: task!.id, rootTaskId: task!.id, title: task!.title, rootTask: task!, branches: [],
    complete: 0, open: 0, state: waiting ? 'open' : 'complete',
    label: waiting ? 'With Michael for information' : 'Answer returned'
  }] : [];
  if (!allGroups.length) return null;

  return <div className="handoff-map">
    {allGroups.map((group) => {
      const groupQuestions = questions.filter((question) => handoffMapTaskIds(group).has(question.task_id));
      return <section className="handoff-map-group" key={group.key}
      data-state={group.state} aria-label={`Task map for ${group.title}`}>
      <div className="handoff-map-origin">
        <span className="eyebrow">Origin</span>
        {group.rootTaskId
          ? <Link href={`/?task=${group.rootTaskId}#review`}><strong>{group.title}</strong></Link>
          : <strong>{group.title}</strong>}
        <span className="handoff-map-origin-meta">
          {group.rootTask && <>
            <span className="status" data-status={group.rootTask.status}>{taskLabel[group.rootTask.status]}</span>
            <span>{team[group.rootTask.agent].name}</span>
          </>}
          {group.branches.length > 0 && <span>{group.branches.length === 1 ? 'One route' : `${group.branches.length} routes`}</span>}
          {group.branches.length > 0 && groupQuestions.some((question) => question.status === 'waiting') && <span className="handoff-map-waiting">With Michael for information</span>}
        </span>
        <span className="handoff-map-state" data-state={group.state}>{group.label}</span>
      </div>

      <div className="handoff-map-branches">
        {group.branches.map((branch) => {
          const last = branch.rows[branch.rows.length - 1];
          return <div className="handoff-map-branch" key={branch.chainId}>
            <ol className="handoff-map-route">
              {branch.rows.map((row) => {
                const task = row.task_id ? tasks[row.task_id] : undefined;
                const sameTitle = task?.title.trim().toLowerCase() === row.subject.trim().toLowerCase();
                return <li className="handoff-map-node" key={row.id} data-status={row.status}>
                  <span className="handoff-map-hop">Hop {row.hop}</span>
                  <span className="handoff-map-route-label">
                    <b>{team[row.from_agent].name}</b>
                    <ArrowRight size={12} aria-hidden="true" />
                    <b>{team[row.to_agent].name}</b>
                  </span>
                  <strong>{row.subject}</strong>
                  {task && <small>
                    <Link className="text-link" href={`/?task=${task.id}#review`}>{sameTitle ? 'Open task' : task.title}</Link>
                    {' · '}{taskLabel[task.status]}
                  </small>}
                  <span className="handoff-map-foot">
                    <span className="handoff-status" data-status={row.status}>{handoffLabel[row.status]}</span>
                    <time dateTime={row.created_at}>{ukDate.format(new Date(row.created_at))}</time>
                  </span>
                </li>;
              })}
            </ol>
            <div className="handoff-map-return" data-state={branch.state}>
              <span>{branch.label}</span>
              {last?.task_id && <Link className="text-link" href={`/?task=${last.task_id}#review`}>Open last task</Link>}
            </div>
          </div>;
        })}
        {groupQuestions.length > 0 && <div className="handoff-map-questions">
          {groupQuestions.map((question) => <article className="handoff-map-question" data-state={question.status} key={question.id}>
            <div className="handoff-map-question-head">
              <span className="eyebrow">Information request · not a handoff</span>
              <span className="handoff-map-state" data-state={question.status}>{taskQuestionLabel(question)}</span>
            </div>
            <p className="handoff-map-question-route">{taskQuestionRoute(question)}</p>
            <p className="handoff-map-question-text"><span className="muted">Asked:</span> {question.question}</p>
            {question.status === 'answered' && question.answer && <p className="handoff-map-question-answer">
              <b>Michael’s answer:</b> {question.answer}
            </p>}
            <time dateTime={question.asked_at}>{ukDate.format(new Date(question.asked_at))}</time>
          </article>)}
        </div>}
      </div>
    </section>;
    })}
  </div>;
}
