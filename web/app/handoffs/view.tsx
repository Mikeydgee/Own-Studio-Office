import Link from 'next/link';
import { SectionTabs } from '../daybook/SectionTabs';
import {
  handoffGroupTask, handoffMapSections, handoffOutcome, handoffRequestSummary,
  type Handoff, type HandoffMapTasks
} from '../../lib/handoffs';
import { team } from '../../lib/studio';
import type { TaskQuestion } from '../../lib/task-questions';
import { HandoffMap } from './map';
import { EmailOutcome } from './email-outcome';
import { DocumentWindow } from './document-window';

/**
 * The handoff page is the map, the action still needed, or the outcome.
 * Raw step messages and shared facts stay on the task itself.
 */
export function HandoffsView({ handoffs, tasks, questions = [], owner, unavailable }: {
  handoffs: Handoff[]; tasks: HandoffMapTasks; questions?: TaskQuestion[];
  owner: boolean; unavailable?: boolean;
}) {
  const sections = handoffMapSections(handoffs, tasks, questions);
  const hasMap = handoffs.length > 0 || questions.length > 0;
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Agent communication</p><h1>Handoffs<span className="period" aria-hidden="true" /></h1>
        <p>The map, the action still needed, or the outcome.</p></div>
    </header>
    <SectionTabs section="work" active="handoffs" owner={owner} />
    {unavailable && <p className="notice" role="alert">Handoffs could not be loaded. Check the database migration, then refresh.</p>}
    {hasMap && <section className="panel handoff-map-panel" aria-labelledby="handoff-map-title">
      <div className="panel-heading"><div><p className="eyebrow">Task map</p><h2 id="handoff-map-title">How the work travels</h2></div></div>
      <div className="handoff-map-body">
        <HandoffMap rows={handoffs} tasks={tasks} questions={questions} />
      </div>
    </section>}
    {!sections.length && !unavailable && <p className="empty">No handoffs yet.</p>}
    <div className="handoff-requests">
      {sections.map(({ group, questions: groupQuestions }) => {
        const summary = handoffRequestSummary(group, groupQuestions, tasks);
        const task = handoffGroupTask(group, tasks);
        const outcome = handoffOutcome(task, groupQuestions, owner);
        const waiting = groupQuestions.find((question) => question.status === 'waiting');
        return <article className="handoff-request" key={group.key} data-tone={summary.tone}>
          <div className="handoff-request-head">
            <span className="handoff-request-main">
              <strong>{summary.title}</strong>
              <small>{summary.route || 'Question for Robin Banks'}</small>
            </span>
            <span className="handoff-state" data-tone={summary.tone}>{summary.label}</span>
          </div>
          <div className="handoff-request-body">
            {summary.origin !== summary.title && <p className="handoff-request-origin">
              <span className="muted">Started from</span> {summary.origin}
            </p>}
            {outcome.kind === 'working' && <p className="handoff-outcome handoff-outcome-working">
              <span className="feed-pulse" data-pulse="working" aria-hidden="true" />
              {team[outcome.agent].name} is working on it.
            </p>}
            {outcome.kind === 'action' && <div className="handoff-outcome handoff-outcome-action">
              <div>
                <p className="eyebrow">Action needed</p>
                <strong>{outcome.label}</strong>
                {waiting && <p className="prose">{waiting.question}</p>}
              </div>
              <Link className="button secondary" href={outcome.href}>Open task</Link>
            </div>}
            {outcome.kind === 'internal' && <div className="handoff-outcome handoff-outcome-internal">
              <p className="eyebrow">Internal note · sent to chat</p>
              {outcome.body && <p className="prose handoff-outcome-text">{outcome.body}</p>}
              <div className="handoff-outcome-actions">
                {outcome.chatMessageId
                  ? <Link className="text-link" href={`/ask?chat=${outcome.chatMessageId}`}>Open in chat</Link>
                  : <span className="muted">Waiting for Robin Banks to send the note to chat.</span>}
              </div>
            </div>}
            {outcome.kind === 'email' && <div className="handoff-outcome handoff-outcome-wrap">
              <EmailOutcome taskId={outcome.taskId} recipient={outcome.recipient} subject={outcome.subject}
                body={outcome.body} mailStatus={outcome.mailStatus} canSend={outcome.canSend} />
            </div>}
            {outcome.kind === 'document' && <div className="handoff-outcome handoff-outcome-wrap">
              <DocumentWindow title={outcome.title} body={outcome.body} />
            </div>}
            {outcome.kind === 'result' && <div className="handoff-outcome handoff-outcome-wrap">
              <p className="eyebrow">Outcome</p>
              <p className="prose handoff-outcome-text">{outcome.body}</p>
            </div>}
            {outcome.kind === 'none' && <p className="handoff-outcome muted">Nothing further to show.</p>}
            {task && <div className="handoff-outcome-actions">
              <Link className="text-link" href={`/?task=${task.id}#review`}>Open task</Link>
            </div>}
          </div>
        </article>;
      })}
    </div>
  </>;
}
