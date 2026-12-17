import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { briefingLine, ownerBriefing, type BriefingCounts } from '../lib/briefing';
import type { WaitingTaskQuestion } from '../lib/task-questions';
import { formatPounds } from '../lib/growth';
import { team, type Task } from '../lib/studio';

const day = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London'
});
const hour = new Intl.DateTimeFormat('en-GB', {
  hour: 'numeric', hour12: false, timeZone: 'Europe/London'
});

export function OwnerBriefing({ counts, waitingTaskQuestions = [], tasks = [], root = '/' }: {
  counts: BriefingCounts; waitingTaskQuestions?: WaitingTaskQuestion[]; tasks?: Task[]; root?: string;
}) {
  const items = ownerBriefing(counts, waitingTaskQuestions.length);
  const now = new Date();
  const time = Number(hour.format(now));
  const greeting = time < 12 ? 'Good morning' : time < 18 ? 'Good afternoon' : 'Good evening';
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  return <section className="briefing" aria-labelledby="briefing-title">
    <div className="briefing-intro">
      <p className="eyebrow">Owner briefing · {day.format(now)}</p>
      <h2 id="briefing-title">{greeting}, John.</h2>
      {root === '/' && <p className="briefing-links">
        <Link className="text-link" href="/brief">Open Studio brief</Link>
        {' · '}
        <Link className="text-link" href="/approvals">Open approvals</Link>
      </p>}
      <p className="briefing-line" role={counts.unavailable ? 'alert' : undefined}>
        {briefingLine(counts, waitingTaskQuestions.length)}
      </p>
      {!counts.unavailable && <dl className="briefing-week">
        <div><dt>Finished this week</dt><dd>{counts.completedThisWeek}</dd></div>
        <div><dt>Emails sent</dt><dd>{counts.sentThisWeek}</dd></div>
        <div><dt>Possible work</dt><dd>{formatPounds(counts.openPipelinePence)}</dd></div>
      </dl>}
      {waitingTaskQuestions.length > 0 && <div className="briefing-questions" aria-labelledby="briefing-questions-title">
        <p className="eyebrow">Needs you · {waitingTaskQuestions.length}</p>
        <h3 id="briefing-questions-title">Waiting on Robin Banks</h3>
        <ul>{waitingTaskQuestions.map((question) => {
          const task = taskById.get(question.task_id);
          return <li key={question.id}>
            <div className="briefing-question-head">
              <strong>{task?.title ?? question.task_title}</strong>
              <span>{team[question.asked_by].name} asked</span>
            </div>
            <p>{question.question}</p>
            <Link className="briefing-question-link" href={`${root}?task=${question.task_id}#task-question`}>
              Answer on the task <ArrowRight size={14} aria-hidden />
            </Link>
          </li>;
        })}</ul>
      </div>}
    </div>
    {items.length > 0 && <ol className="briefing-actions">
      {items.map((item) => <li key={item.key}>
        <Link className="briefing-action" href={root === '/preview' && ['questions', 'growth', 'followups'].includes(item.key)
          ? `/preview?view=${item.href.slice(1)}` : item.href} data-tone={item.tone}>
          <span className="briefing-count" aria-hidden>{item.key === 'clear' ? <Check size={17} /> : item.count}</span>
          <span className="briefing-copy"><strong>{item.label}</strong><span>{item.detail}</span></span>
          <span className="briefing-go">{item.action}<ArrowRight size={14} aria-hidden /></span>
        </Link>
      </li>)}
    </ol>}
  </section>;
}
