import Link from 'next/link';
import { chatMessageFromTask, chatMessageHref } from '../lib/chat';
import { taskStatusLabel, team, type Mail, type Task } from '../lib/studio';
import type { EmailTemplate } from '../lib/email-template';
import type { Mailbox } from '../lib/mailboxes';
import { TaskHistory, type StudioEvent } from './task-history';
import { HandoffPanel } from './handoffs/panel';
import type { Handoff, HandoffMapTasks } from '../lib/handoffs';
import { taskQuestionBlocked, type TaskQuestion } from '../lib/task-questions';
import { TaskQuestionPanel } from './task-question-panel';
import { TaskPlanningActions } from './task-planning-actions';
import { TaskStateActions } from './task-state-actions';
import { TaskMail } from './task-mail';
import type { StudioFile } from '../lib/intake-files';


export function TaskReview({ task, mail, model, outbound, preview, owner, history, viewer, files, templates, handoffs, handoffTasks, mailboxes, taskQuestion }: {
  task: Task; mail?: Mail; model: boolean; outbound: boolean; preview?: boolean; owner: boolean;
  history: StudioEvent[]; viewer?: string; files: StudioFile[]; templates: EmailTemplate[]; handoffs: Handoff[];
  handoffTasks: HandoffMapTasks; mailboxes: Mailbox[]; taskQuestion?: TaskQuestion;
}) {
  const chatMessage = chatMessageFromTask(task.source_ref);
  const waiting = taskQuestionBlocked(taskQuestion);
  const showActions = !preview || handoffs.length > 0 || !!taskQuestion;
  return <section className="review panel" aria-labelledby="review-title" id="review">
    <div className="panel-heading">
      <div><p className="eyebrow">{task.lane} · {team[task.agent].name}</p><h2 id="review-title">{task.title}</h2></div>
      <span className="status" data-status={task.status}>{taskStatusLabel[task.status]}</span>
    </div>
    <div className="review-columns">
      <div><h3>Original brief</h3>{chatMessage
        ? <p className="muted">From {owner
          ? <a className="text-link" href={chatMessageHref(task.id, chatMessage)}>the chat with Michael</a>
          : 'the chat with Michael'}</p>
        : task.source_ref && <p className="muted">Reference {task.source_ref}</p>}<p className="prose">{task.detail}</p></div>
      <div><h3>Studio review</h3>{task.draft_sections ? <dl className="proposal-list">
        <div><dt>Missing information</dt><dd>{task.draft_sections.missing.length ? <ul>{task.draft_sections.missing.map((item, index) => <li key={index}>{item}</li>)}</ul> : 'None identified'}</dd></div>
        <div><dt>Summary</dt><dd className="prose">{task.draft_sections.summary}</dd></div>
        <div><dt>Recommended next action</dt><dd className="prose">{task.draft_sections.nextAction}</dd></div>
        {task.draft_sections.draft && <div><dt>Draft</dt><dd className="prose">{task.draft_sections.draft}</dd></div>}
      </dl> : task.result ? <p className="prose">{task.result}</p> :
        <p className="muted">{task.status === 'failed' ? 'Automatic drafting failed. Open the task for manual review.' : 'The draft will appear here when it is ready.'}</p>}</div>
    </div>
    {showActions && <div className="review-actions">
      {preview ? <>
        {taskQuestion && <TaskQuestionPanel task={task} question={taskQuestion} owner={owner} preview />}
        <HandoffPanel task={task} handoffs={handoffs} tasks={handoffTasks} questions={taskQuestion ? [taskQuestion] : []} owner={owner} readOnly />
      </> : <>
        {files.length > 0 && <details className="mail" open>
          <summary>Attachments</summary>
          <ul>{files.map((file) => <li key={file.id}><a className="text-link" href={`/api/files/${file.id}`}>{file.name}</a>
            {' '}<small className="muted">{Math.ceil(file.bytes / 1024)} KB</small></li>)}</ul>
        </details>}
        {task.project_id && <Link className="text-link" href={`/projects/${task.project_id}#supervisor`}>Open project review</Link>}
        {task.reopen_reason && <p className="prose">Reopened · {task.reopen_reason}</p>}
        <TaskQuestionPanel task={task} question={taskQuestion} owner={owner} />
        <HandoffPanel task={task} handoffs={handoffs} tasks={handoffTasks} questions={taskQuestion ? [taskQuestion] : []} owner={owner} />
        <TaskPlanningActions task={task} owner={owner} mail={mail} waiting={waiting} />
        <TaskStateActions task={task} owner={owner} model={model} mail={mail} waiting={waiting} />
        <TaskMail task={task} mail={mail} outbound={outbound} templates={templates} mailboxes={mailboxes} waiting={waiting} />
        <details className="mail"><summary>History</summary><TaskHistory events={history} viewer={viewer} /></details>
      </>}
    </div>}
  </section>;
}
