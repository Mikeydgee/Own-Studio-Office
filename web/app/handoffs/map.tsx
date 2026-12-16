import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { handoffMapSections, handoffStatusLabel, type Handoff, type HandoffMapTask, type HandoffMapTasks } from '../../lib/handoffs';
import { taskQuestionLabel, taskQuestionRoute, type TaskQuestion } from '../../lib/task-questions';
import { taskStatusLabel, team, ukDate } from '../../lib/studio';

/** A diagram of one or more requests: origin, route hops, progress and return. */
export function HandoffMap({ rows, tasks = {}, questions = [], task }: {
  rows: Handoff[]; tasks?: HandoffMapTasks; questions?: TaskQuestion[]; task?: HandoffMapTask;
}) {
  const sections = handoffMapSections(rows, tasks, questions, task);
  if (!sections.length) return null;

  return <div className="handoff-map">
    {sections.map(({ group, questions: groupQuestions }) => <section className="handoff-map-group" key={group.key}
      data-state={group.state} aria-label={`Task map for ${group.title}`}>
      <div className="handoff-map-origin">
        <span className="eyebrow">Origin</span>
        {group.rootTaskId
          ? <Link href={`/?task=${group.rootTaskId}#review`}><strong>{group.title}</strong></Link>
          : <strong>{group.title}</strong>}
        <span className="handoff-map-origin-meta">
          {group.rootTask && <>
            <span className="status" data-status={group.rootTask.status}>{taskStatusLabel[group.rootTask.status]}</span>
            <span>{team[group.rootTask.agent].name}</span>
          </>}
          {group.branches.length > 0 && <span>{group.branches.length === 1 ? 'One route' : `${group.branches.length} routes`}</span>}
          {group.branches.length > 0 && groupQuestions.some((question) => question.status === 'waiting') && <span className="handoff-map-waiting">With Robin Banks for information</span>}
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
                    {' · '}{taskStatusLabel[task.status]}
                  </small>}
                  <span className="handoff-map-foot">
                    <span className="handoff-status" data-status={row.status}>{handoffStatusLabel[row.status]}</span>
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
              <b>Robin Banks’s answer:</b> {question.answer}
            </p>}
            <time dateTime={question.asked_at}>{ukDate.format(new Date(question.asked_at))}</time>
          </article>)}
        </div>}
      </div>
    </section>)}
  </div>;
}
