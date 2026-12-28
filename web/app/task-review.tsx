import Link from 'next/link';
import { chatMessageFromTask, chatMessageHref } from '../lib/chat';
import { taskStatusLabel, team, type Mail, type Task } from '../lib/studio';
import type { EmailTemplate } from '../lib/email-template';
import type { Mailbox } from '../lib/mailboxes';
import type { StudioEvent } from './task-history';
import { TaskDecisionHistory, type TaskAuditPage } from './task-decision-history';
import { projectForTaskHistory, taskHandoffPresentation } from '../lib/task-decision-history';
import { HandoffPanel } from './handoffs/panel';
import { isAgent, type Handoff, type HandoffMapTasks } from '../lib/handoffs';
import { taskQuestionBlocked, type TaskQuestion } from '../lib/task-questions';
import { parseTaskFacts, projectRecordPlan } from '../lib/task-project-facts';
import { TaskQuestionPanel } from './task-question-panel';
import { TaskPlanningActions } from './task-planning-actions';
import { TaskStateActions } from './task-state-actions';
import { TaskMail } from './task-mail';
import type { StudioFile } from '../lib/intake-files';
import { isInternalTask } from '../lib/internal-message';
import { sendInternalMessageToChat } from './michael-chat/actions';
import { taskReviewDecision } from '../lib/task-review-decision';
import { CopyText } from './copy-text';
import { TaskWorkContext } from './task-work-context';
import { loadProjectBriefReview, ProjectBriefNeeds, ProjectBriefRemedies } from './project-brief-review';


export async function TaskReview({ task, mail, model, outbound, preview, owner, history, viewer, files, templates, handoffs, handoffTasks, mailboxes, taskQuestion, chatMessageId, audit, taskHref }: {
  task: Task; mail?: Mail; model: boolean; outbound: boolean; preview?: boolean; owner: boolean;
  history: StudioEvent[]; viewer?: string; files: StudioFile[]; templates: EmailTemplate[]; handoffs: Handoff[];
  handoffTasks: HandoffMapTasks; mailboxes: Mailbox[]; taskQuestion?: TaskQuestion; chatMessageId?: string | null; audit?: TaskAuditPage; taskHref?: string;
}) {
  const linkedProject = projectForTaskHistory(task);
  const chatMessage = chatMessageFromTask(task.source_ref);
  const waiting = taskQuestionBlocked(taskQuestion);
  const internal = isInternalTask(task);
  const draft = task.draft_sections?.draft?.trim() ?? '';
  const confirmedFacts = parseTaskFacts(task.confirmed_facts);
  const projectRecordReady = Boolean(projectRecordPlan(task));
  const answeredRounds = Math.max(0, Number(task.answered_rounds ?? 0) || 0);
  const visibleMail = owner ? mail : undefined;
  const decision = taskReviewDecision(task, visibleMail, waiting, internal);
  const mailActive = Boolean(visibleMail && (visibleMail.status === 'queued' || visibleMail.status === 'sending'));
  const brief = await loadProjectBriefReview(task, owner, mailActive);
  const briefMode = Boolean(brief) && !waiting;
  const liveHandoffs = handoffs.filter((row) => taskHandoffPresentation(row).live);
  const liveHandoffTasks = Object.fromEntries(Object.entries(handoffTasks).filter(([, row]) => isAgent(row.agent)));
  const showActions = !preview || handoffs.length > 0 || !!taskQuestion;
  return <section className="review panel" aria-labelledby="review-title" id="review">
    <div className="panel-heading">
      <div><p className="eyebrow">{task.lane} · {team[task.agent].name}</p><h2 id="review-title">{task.title}</h2></div>
      <span className="status" data-status={task.status}>{taskStatusLabel[task.status]}</span>
    </div>
    {!preview && linkedProject && !brief && <p className="muted">
      <Link className="text-link" href={`/projects/${linkedProject}#decisions`}>Project decisions</Link>
    </p>}
    {!owner && !preview && !internal && <p className="muted">
      {draft && decision.canApprove && 'Read-only email draft. '}Only the studio owner can prepare, approve or send a client email.
    </p>}
    {(!brief || waiting) && decision.kind !== 'idle' && <section className="review-message" aria-labelledby="task-decision-heading">
      <p className="eyebrow">Next decision</p>
      <h3 id="task-decision-heading">{decision.title}</h3>
      <p className="muted">{decision.detail}</p>
      {decision.href && decision.action && !preview && <a className="text-link" href={decision.href}>{decision.action}</a>}
    </section>}
    {brief && briefMode && <ProjectBriefNeeds brief={brief} />}
    {internal
      ? (chatMessageId || draft)
        ? <section className="review-message" aria-label="Internal message">
          <div className="review-message-head">
            <p className="eyebrow">Internal message · not an email</p>
            {chatMessageId && <Link className="text-link" href={`/ask?chat=${chatMessageId}`}>Open in chat</Link>}
          </div>
          {draft && <p className="review-message-text">{draft}</p>}
          {!chatMessageId && <>
            <p className="muted">Robin Banks wrote this for you, not for a customer. Send it to the chat as a direct message.</p>
            {draft && !preview && owner && !task.context_criteria_needs_redraft && <form action={sendInternalMessageToChat}>
              <input type="hidden" name="task" value={task.id} />
              <button className="button">Send to chat</button>
            </form>}
          </>}
        </section>
        : null
      : draft && decision.canApprove
        ? <section className="suggested-reply" aria-label="Suggested email response">
          <div className="suggested-reply-head">
            <div>
              <p className="eyebrow">Suggested email response</p>
              <p className="muted">{task.source_email ? `To ${task.source_email}`
                : owner ? 'Check the words, then add the recipient' : 'No recipient on the task.'}</p>
            </div>
            <CopyText value={draft} label={owner ? "Copy reply" : "Copy draft"} />
          </div>
          <p className="suggested-reply-text">{draft}</p>
          {owner && !preview && !visibleMail && outbound &&
            <a className="button" href="#prepare-email">Use this reply</a>}
        </section>
        : null}
    {!brief && <div className="review-columns" id="review-evidence">
      <div><h3>Original brief</h3>{chatMessage
        ? <p className="muted">From {owner
          ? <a className="text-link" href={chatMessageHref(task.id, chatMessage)}>the chat with Robin Banks</a>
          : 'the chat with Robin Banks'}</p>
        : task.source_ref && <p className="muted">Reference {task.source_ref}</p>}<p className="prose">{task.detail}</p></div>
      <div><h3>{task.context_criteria_needs_redraft ? 'Previous studio review' : 'Studio review'}</h3>{task.draft_sections ? <dl className="proposal-list">
        <div><dt>Blocking the next step</dt><dd>{task.draft_sections.missing.length ? <ul>{task.draft_sections.missing.map((item, index) => <li key={index}>{item}</li>)}</ul> : 'None identified'}</dd></div>
        {task.draft_sections.heldForVerification && <div>
          <dt>Suggested reply held</dt>
          <dd>Verify the evidence and recheck the affected work before preparing a client reply.</dd>
        </div>}
        {Boolean(task.draft_sections.assumptions?.length) && <div>
          <dt>Provisional · internal only</dt>
          <dd><ul>{task.draft_sections.assumptions?.map((assumption, index) => <li key={index}>
            {assumption.statement}. Check: {assumption.verify}. Revisit: {assumption.affects}.
          </li>)}</ul></dd>
        </div>}
        {answeredRounds > 0 && <div>
          <dt>Rounds answered</dt>
          <dd>{answeredRounds}</dd>
        </div>}
        {confirmedFacts.length > 0 && <div>
          <dt>Confirmed facts from John</dt>
          <dd><ul>{confirmedFacts.map((fact, index) => <li key={index}>{fact.label}: {fact.value}</li>)}</ul></dd>
        </div>}
        <div><dt>Summary</dt><dd className="prose">{task.draft_sections.summary}</dd></div>
        <div><dt>Recommended next action</dt><dd className="prose">{task.draft_sections.nextAction}</dd></div>
      </dl> : task.result ? <p className="prose">{task.result}</p> :
        <p className="muted">{task.status === 'failed' ? 'Automatic drafting failed. Open the task for manual review.' : 'The draft will appear here when it is ready.'}</p>}</div>
    </div>}
    {showActions && <div className="review-actions">
      {owner && liveHandoffs.length < handoffs.length &&
        <p className="muted">Some older handoffs are shown only in <a href="#decision-history">Decision history</a>.</p>}
      {preview ? <>
        {taskQuestion && <TaskQuestionPanel task={task} question={taskQuestion} owner={owner} preview />}
        <HandoffPanel task={task} handoffs={liveHandoffs} tasks={liveHandoffTasks} questions={taskQuestion ? [taskQuestion] : []} owner={owner} readOnly />
      </> : <>
        {files.length > 0 && <details className="mail" open>
          <summary>Attachments</summary>
          <ul>{files.map((file) => <li key={file.id}><a className="text-link" href={`/api/files/${file.id}`}>{file.name}</a>
            {' '}<small className="muted">{Math.ceil(file.bytes / 1024)} KB</small></li>)}</ul>
        </details>}
        {brief ? <>
          {briefMode
            ? <ProjectBriefRemedies task={task} brief={brief} owner={owner} outbound={outbound} mailboxes={mailboxes} mail={visibleMail} />
            : <p><Link className="text-link" href={`/projects/${brief.projectId}#supervisor`}>Open project review</Link></p>}
          {taskQuestion && <TaskQuestionPanel task={task} question={taskQuestion} owner={owner} />}
          {visibleMail && <TaskMail task={task} mail={visibleMail} outbound={outbound} owner={owner} templates={templates} mailboxes={mailboxes}
            waiting={waiting} internal={internal} />}
          {liveHandoffs.length > 0 && <HandoffPanel task={task} handoffs={liveHandoffs} tasks={liveHandoffTasks} questions={taskQuestion ? [taskQuestion] : []} owner={owner} />}
        </> : <>
          {task.project_id && <Link className="text-link" href={`/projects/${task.project_id}#supervisor`}>Open project review</Link>}
          {task.reopen_reason && <p className="prose">Reopened · {task.reopen_reason}</p>}
          {projectRecordReady && !task.project_id && <p>
            <Link className="text-link" href={`/projects/new?task=${task.id}`}>Create project record from these facts</Link>
          </p>}
          <TaskQuestionPanel task={task} question={taskQuestion} owner={owner} />
          <HandoffPanel task={task} handoffs={liveHandoffs} tasks={liveHandoffTasks} questions={taskQuestion ? [taskQuestion] : []} owner={owner} />
          <TaskWorkContext taskId={task.id} model={model} hasMail={Boolean(mail)} activeMail={mail?.status === 'queued' || mail?.status === 'sending'} waiting={waiting} />
          <TaskPlanningActions task={task} owner={owner} mail={mail} waiting={waiting} />
          <TaskStateActions task={task} owner={owner} model={model} mail={mail} waiting={waiting} />
          <TaskMail task={task} mail={visibleMail} outbound={outbound} owner={owner} templates={templates} mailboxes={mailboxes}
            waiting={waiting} internal={internal} />
        </>}
      </>}
      <TaskDecisionHistory taskId={task.id} events={history} viewer={viewer} owner={owner} handoffs={handoffs}
        tasks={handoffTasks} audit={audit} taskHref={taskHref} />
    </div>}
  </section>;
}
