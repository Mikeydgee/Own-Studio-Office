import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import {
  handoffMapSections, handoffQuestionView, handoffRequestSummary, handoffStepView,
  type Handoff, type HandoffMapTasks
} from '../../lib/handoffs';
import { taskQuestionRoute, type TaskQuestion } from '../../lib/task-questions';
import { team } from '../../lib/studio';

const when = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short'
});

function factLabel(key: string) {
  return key.replace(/[_-]+/g, ' ').replace(/^\w/, (character) => character.toUpperCase());
}

function factValue(value: unknown) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function at(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : when.format(date);
}

/**
 * The handoff page is a short list: one row per request, and one row per step
 * inside it. A closed row says what the step is and what it waits on. Opening
 * it shows the exact message and facts.
 */
export function HandoffsView({ handoffs, tasks, questions = [], unavailable }: {
  handoffs: Handoff[]; tasks: HandoffMapTasks; questions?: TaskQuestion[]; unavailable?: boolean;
}) {
  const sections = handoffMapSections(handoffs, tasks, questions);
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Agent communication</p><h1>Handoffs<span className="period">.</span></h1>
        <p>Messages between the agents. Open a request to read each step.</p></div>
    </header>
    {unavailable && <p className="notice" role="alert">Handoffs could not be loaded. Check the database migration, then refresh.</p>}
    {!sections.length && !unavailable && <p className="empty">No handoffs yet.</p>}
    <div className="handoff-requests">
      {sections.map(({ group, questions: groupQuestions }) => {
        const summary = handoffRequestSummary(group, groupQuestions, tasks);
        return <details className="handoff-request" key={group.key} data-tone={summary.tone}>
          <summary>
            <span className="handoff-request-main">
              <strong>{summary.title}</strong>
              <small>{summary.route || 'Question for Michael'}
                {summary.steps > 0 ? ` · ${summary.steps} ${summary.steps === 1 ? 'step' : 'steps'}` : ''}</small>
            </span>
            <span className="handoff-state" data-tone={summary.tone}>{summary.label}</span>
          </summary>
          <div className="handoff-request-body">
            {summary.origin !== summary.title && <p className="handoff-request-origin">
              <span className="muted">Started from</span> {summary.origin}
            </p>}
            {group.branches.map((branch) => <ol className="handoff-steps" key={branch.chainId}>
              {branch.rows.map((row) => {
                const task = row.task_id ? tasks[row.task_id] : undefined;
                const step = handoffStepView(row, task);
                const facts = Object.entries(row.payload ?? {});
                return <li key={row.id}>
                  <details className="handoff-step" data-tone={step.tone}>
                    <summary>
                      <span className="handoff-step-route">
                        <b>{team[row.from_agent].name}</b><ArrowRight size={12} aria-hidden="true" /><b>{team[row.to_agent].name}</b>
                      </span>
                      <span className="handoff-step-title">{row.subject}</span>
                      <span className="handoff-state" data-tone={step.tone}>{step.label}</span>
                      <time dateTime={row.created_at}>{at(row.created_at)}</time>
                    </summary>
                    <div className="handoff-step-body">
                      <p className="prose">{row.message}</p>
                      {row.exception_reason && <p className="handoff-reason"><b>Exception:</b> {row.exception_reason}</p>}
                      {facts.length > 0 && <details className="handoff-data">
                        <summary>Shared facts</summary>
                        <dl className="handoff-facts">
                          {facts.map(([key, value]) => <div key={key}>
                            <dt>{factLabel(key)}</dt>
                            <dd>{factValue(value)}</dd>
                          </div>)}
                        </dl>
                      </details>}
                      <div className="handoff-links">
                        {row.task_id && <Link className="text-link" href={`/?task=${row.task_id}#review`}>Open task</Link>}
                        {row.source_task_id && row.source_task_id !== row.task_id &&
                          <Link className="text-link" href={`/?task=${row.source_task_id}#review`}>Source task</Link>}
                      </div>
                    </div>
                  </details>
                </li>;
              })}
            </ol>)}
            {groupQuestions.map((question) => {
              const step = handoffQuestionView(question);
              return <details className="handoff-step handoff-step-question" key={question.id} data-tone={step.tone}>
                <summary>
                  <span className="handoff-step-route">{taskQuestionRoute(question)}</span>
                  <span className="handoff-step-title">{question.status === 'answered' ? 'Question answered' : 'Question for Michael'}</span>
                  <span className="handoff-state" data-tone={step.tone}>{step.label}</span>
                  <time dateTime={question.asked_at}>{at(question.asked_at)}</time>
                </summary>
                <div className="handoff-step-body">
                  <p className="prose"><span className="muted">Asked:</span> {question.question}</p>
                  {question.status === 'answered' && question.answer &&
                    <p className="prose handoff-step-answer"><span className="muted">Michael’s answer:</span> {question.answer}</p>}
                  <div className="handoff-links">
                    <Link className="text-link" href={`/?task=${question.task_id}#task-question`}>Open task question</Link>
                  </div>
                </div>
              </details>;
            })}
          </div>
        </details>;
      })}
    </div>
  </>;
}
