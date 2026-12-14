import Link from 'next/link';
import { ArrowRight, CalendarClock, Check, CircleAlert, Clock3, Inbox, Plus, Sparkles } from 'lucide-react';
import { approveEmail, changeTask, createTask, deleteFinishedTask, modifyTask } from './studio-actions';
import { retryMail } from './mail-actions';
import { mailDeliveryLabel, mailRetryNoticeOk, mailRetryNotices } from '../lib/mail-retry';
import { forwardDecision } from './knowledge/actions';
import { TemplateEmailForm } from './template-email-form';
import type { EmailTemplate } from '../lib/email-template';
import { OwnerBriefing } from './owner-briefing';
import type { BriefingCounts } from '../lib/briefing';
import { chatMessageFromTask, chatMessageHref } from '../lib/chat';
import { isEnquiryId, lanes, team, ukDate, type Mail, type Task } from '../lib/studio';
import type { Mailbox } from '../lib/mailboxes';
import { TaskHistory, type StudioEvent } from './task-history';
import { HandoffPanel } from './handoffs/panel';
import type { Handoff, HandoffMapTasks } from '../lib/handoffs';
import { taskQuestionState, type TaskQuestion } from '../lib/task-questions';
import { TaskQuestionPanel } from './task-question-panel';
import type { StudioFile } from '../lib/intake-files';

const notices: Record<string, string> = {
  created: 'Work added to the queue.',
  updated: 'Task updated.',
  approved: 'Email approved and queued for sending.',
  duplicate: 'This task already has an approved email.',
  deleted: 'Finished task deleted.',
  failed: 'The change could not be saved. Refresh and try again.',
  denied: 'This action requires the studio owner and a configured integration.',
  invalid: 'Check the required fields and their lengths.',
  'handoff-sent': 'Handoff sent. The next agent’s task is queued.',
  'question-sent': 'Question sent to Michael. The task is waiting for his answer.',
  'question-answered': 'Answer sent back to the desk.'
};

const statusLabel = { queued: 'In queue', running: 'In progress', review: 'Needs review', done: 'Complete', failed: 'Check needed' };

export interface DashboardParams {
  task?: string;
  view?: string;
  filter?: string;
  agent?: string;
  new?: string;
  reference?: string;
  assignee?: string;
  enquiry?: string;
  lane?: string;
  notice?: string;
  mail?: string;
  chat?: string;
}

function TaskReview({ task, mail, model, outbound, preview, owner, history, viewer, files, templates, handoffs, handoffTasks, mailboxes, taskQuestion }: {
  task: Task; mail?: Mail; model: boolean; outbound: boolean; preview?: boolean; owner: boolean;
  history: StudioEvent[]; viewer?: string; files: StudioFile[]; templates: EmailTemplate[]; handoffs: Handoff[];
  handoffTasks: HandoffMapTasks; mailboxes: Mailbox[]; taskQuestion?: TaskQuestion;
}) {
  const sendMailboxes = mailboxes.filter((mailbox) => mailbox.enabled && mailbox.send_agents.includes(task.agent));
  const defaultMailbox = sendMailboxes.find((mailbox) => mailbox.id === task.mailbox_id)?.id ?? '';
  const sentFrom = mail?.mailbox_id ? mailboxes.find((mailbox) => mailbox.id === mail.mailbox_id) : null;
  const chatMessage = chatMessageFromTask(task.source_ref);
  const waiting = taskQuestion?.status === 'waiting';
  return <section className="review panel" aria-labelledby="review-title" id="review">
    <div className="panel-heading">
      <div><p className="eyebrow">{task.lane} · {team[task.agent].name}</p><h2 id="review-title">{task.title}</h2></div>
      <span className="status" data-status={task.status}>{statusLabel[task.status]}</span>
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
    {!preview && <div className="review-actions">
      {files.length > 0 && <details className="mail" open>
        <summary>Attachments</summary>
        <ul>{files.map((file) => <li key={file.id}><a className="text-link" href={`/api/files/${file.id}`}>{file.name}</a>
          {' '}<small className="muted">{Math.ceil(file.bytes / 1024)} KB</small></li>)}</ul>
      </details>}
      {task.project_id && <Link className="text-link" href={`/projects/${task.project_id}#supervisor`}>Open project review</Link>}
      {task.reopen_reason && <p className="prose">Reopened · {task.reopen_reason}</p>}
      {!preview && <TaskQuestionPanel task={task} question={taskQuestion} owner={owner} />}
      {!preview && <HandoffPanel task={task} handoffs={handoffs} tasks={handoffTasks} questions={taskQuestion ? [taskQuestion] : []} owner={owner} />}
      {!task.project_id && task.status !== 'running' && mail?.status !== 'queued' && mail?.status !== 'sending' && <details className="mail">
        <summary>{task.status === 'done' ? 'Reopen task' : waiting ? 'Edit or reschedule' : 'Edit, reassign or reschedule'}</summary>
        {task.status === 'done' ? <form className="stack" action={modifyTask}>
          <input type="hidden" name="task" value={task.id} />
          <label>Reason<input name="reason" required maxLength={400} /></label>
          <button className="button secondary" name="operation" value="reopen">Reopen task</button>
        </form> : <div className="stack">
          <form className="stack" action={modifyTask}>
            <input type="hidden" name="task" value={task.id} />
            <label>Title<input name="title" required maxLength={160} defaultValue={task.title} /></label>
            <label>Brief<textarea name="detail" required maxLength={8000} defaultValue={task.detail} rows={4} /></label>
            <button className="button secondary" name="operation" value="edit">Save task details</button>
          </form>
          {!waiting && <form className="stack" action={modifyTask}>
            <input type="hidden" name="task" value={task.id} />
            <label>Assign to<select name="agent" defaultValue={task.agent}>{Object.entries(team).filter(([id]) => owner || id !== 'oscar')
              .map(([id, person]) => <option key={id} value={id}>{person.name} · {person.role}</option>)}</select></label>
            <button className="button secondary" name="operation" value="assign">Reassign task</button>
          </form>}
          <form className="stack" action={modifyTask}>
            <input type="hidden" name="task" value={task.id} />
            <label>Review by<input name="due" type="date" defaultValue={task.due_at?.slice(0, 10)} /></label>
            <button className="button secondary" name="operation" value="reschedule">Set review date</button>
          </form>
        </div>}
      </details>}
      {!waiting && !task.project_id && (['queued', 'failed', 'review'].includes(task.status) && mail?.status !== 'queued' && mail?.status !== 'sending') && <form action={changeTask}>
        <input type="hidden" name="task" value={task.id} />
        <button className="button secondary" name="transition" value={task.status === 'review' ? 'close' : 'manual'}>
          {task.status === 'review' ? 'Mark complete' : 'Review manually'}
        </button>
        {model && task.status === 'review' && (task.source_email || task.source_ref) && !task.result && !mail &&
          <button className="button secondary" name="transition" value="draft">Ask for a draft</button>}
      </form>}
      {!waiting && !preview && task.status === 'review' && task.agent !== 'iris' && <form action={forwardDecision}>
        <input type="hidden" name="task" value={task.id} />
        <button className="button secondary">Send to documentation writer</button>
      </form>}
      {mail ? <details className="mail" open={mail.status === 'attention'}>
        <summary>Email {mail.status === 'attention' ? 'needs attention' : mail.status}</summary>
        <p><strong>{mail.recipient}</strong> · {mail.subject}</p>
        {sentFrom && <p className="muted">From {sentFrom.label} · {sentFrom.address}</p>}
        <p className="prose">{mail.body}</p>
        {mail.delivery_status && <p className="muted">Delivery: {mailDeliveryLabel(mail.delivery_status)}
          {mail.delivery_event_at ? ` · ${ukDate.format(new Date(mail.delivery_event_at))}` : ''}</p>}
        {mail.template_version ? <p className="muted">From an approved template, version {mail.template_version}.</p> : null}
        {mail.status === 'attention' && <>
          <p className="muted">{mail.failure_reason ?? 'Check the sending provider before trying again.'}</p>
          <form action={retryMail}>
            <input type="hidden" name="mail" value={mail.id} />
            <input type="hidden" name="view" value="task" />
            <input type="hidden" name="task" value={task.id} />
            <button className="button secondary">Retry send</button>
          </form>
        </>}
      </details> : outbound && task.status === 'review' && <>
        <details className="mail">
          <summary>Prepare an email</summary>
          <form action={approveEmail} className="stack">
            <input type="hidden" name="task" value={task.id} />
            <label>Recipient<input name="recipient" type="email" required maxLength={254} defaultValue={task.source_email ?? ''} /></label>
            <label>Subject<input name="subject" required maxLength={160} defaultValue={task.inbound_message_id && !/^re:/i.test(task.title) ? `Re: ${task.title}`.slice(0, 160) : task.title} /></label>
            {task.inbound_message_id && <p className="muted">Sending to the original sender keeps this reply in their email thread.</p>}
            {sendMailboxes.length > 0 && <label>Send from<select name="mailbox" defaultValue={defaultMailbox}>
              {!task.mailbox_id && <option value="">Studio Desk default</option>}
              {sendMailboxes.map((mailbox) => <option key={mailbox.id} value={mailbox.id}>{mailbox.label} · {mailbox.address}</option>)}
            </select></label>}
            <label>Message<textarea name="body" required maxLength={10000} rows={7} defaultValue={task.draft_sections?.draft} placeholder="Write the exact message to send" /></label>
            <label className="checkbox"><input name="confirmed" type="checkbox" value="yes" required /> I approve this exact message and recipient.</label>
            <button className="button">Approve and queue send</button>
          </form>
        </details>
        {templates.length > 0 && <details className="mail">
          <summary>Send from a template</summary>
          <p className="muted">Fill the fields. The preview shows the exact subject and message. Only an owner can approve and queue it.</p>
          <TemplateEmailForm task={task.id} defaultRecipient={task.source_email ?? ''} templates={templates} />
        </details>}
      </>}
      <details className="mail"><summary>History</summary><TaskHistory events={history} viewer={viewer} /></details>
      {owner && task.status === 'done' && <details className="mail">
        <summary>Delete finished task</summary>
        <form className="stack" action={deleteFinishedTask}>
          <input type="hidden" name="task" value={task.id} />
          <label className="checkbox"><input type="checkbox" name="confirm" value="delete" required /> Permanently delete this task and its stored email content.</label>
          <button className="button secondary">Delete task</button>
        </form>
      </details>}
    </div>}
    {preview && (handoffs.length > 0 || taskQuestion) && <div className="review-actions">
      <HandoffPanel task={task} handoffs={handoffs} tasks={handoffTasks} questions={taskQuestion ? [taskQuestion] : []} owner={owner} readOnly />
    </div>}
  </section>;
}

function WorkForm({ params, owner }: { params: DashboardParams; owner: boolean }) {
  const lane = lanes.find((l) => l === params.lane) ?? 'eDesign';
  const reference = typeof params.reference === 'string' ? params.reference.slice(0, 200) : '';
  return <section className="panel work-form" id="new-task">
    <div className="panel-heading"><div><p className="eyebrow">Studio work</p><h2>New task</h2></div></div>
    <form className="stack" action={createTask}>
      {isEnquiryId(params.enquiry) && <input type="hidden" name="enquiry" value={params.enquiry} />}
      <label>Title<input name="title" required maxLength={160} placeholder="Review the brief for the main bedroom" /></label>
      <div className="form-grid">
        <label>Service<select name="lane" defaultValue={lane}>{lanes.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Assign to<select name="agent" defaultValue={params.assignee === 'pam' ? 'pam' : 'michael'}>
          {Object.entries(team).filter(([id]) => owner || id !== 'oscar').map(([id, person]) =>
            <option value={id} key={id}>{person.name} · {person.role}</option>)}
        </select></label>
        <label>Enquiry or work reference<input name="reference" maxLength={200} defaultValue={reference} /></label>
        <label>Review by<input name="due" type="date" /></label>
      </div>
      <label>Brief<textarea name="detail" required maxLength={8000} rows={5} placeholder="Add the relevant brief, measurements or decisions." /></label>
      <button className="button">Add to queue</button>
    </form>
  </section>;
}

export function Dashboard({ tasks, complete = [], mail, params, owner, model, outbound, preview, unavailable, history = [], viewer, files = [], templates = [], handoffs = [], handoffTasks = {}, mailboxes = [], briefing, taskQuestions = {} }: {
  tasks: Task[]; complete?: Task[]; mail: Mail[]; params: DashboardParams; owner: boolean; model: boolean; outbound: boolean; preview?: boolean; unavailable?: boolean;
  history?: StudioEvent[]; viewer?: string; files?: StudioFile[]; templates?: EmailTemplate[]; handoffs?: Handoff[]; handoffTasks?: HandoffMapTasks; mailboxes?: Mailbox[];
  briefing?: BriefingCounts | null; taskQuestions?: Record<string, TaskQuestion>;
}) {
  const open = tasks.filter((t) => t.status !== 'done');
  const decisions = open.filter((t) => t.status === 'review' || t.status === 'failed');
  const due = open.filter((t) => t.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!));
  const queued = open.filter((t) => t.status === 'queued' || t.status === 'running');
  const selected = tasks.find((task) => task.id === params.task);
  const root = preview ? '/preview' : '/';
  const filter = params.filter === 'review' || params.filter === 'due' || params.filter === 'queue' || params.filter === 'done' ? params.filter : 'all';
  const shown = filter === 'review' ? decisions : filter === 'due' ? due : filter === 'queue' ? queued : filter === 'done' ? complete : open;
  const filtered = Object.hasOwn(team, params.agent ?? '') ? shown.filter((t) => t.agent === params.agent) : shown;
  const today = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London'
  }).format(preview ? new Date('2026-12-11T10:00:00Z') : new Date());
  const metrics = [
    { id: 'review', label: 'Needs a decision', count: decisions.length, icon: CircleAlert, note: decisions[0]?.title ?? 'Awaiting a studio decision' },
    { id: 'due', label: 'Due next', count: due.length, icon: CalendarClock, note: due[0]?.due_at ? ukDate.format(new Date(due[0].due_at)) : 'No review deadlines' },
    { id: 'queue', label: 'In the queue', count: queued.length, icon: Clock3, note: queued[0] ? team[queued[0].agent].role : 'No tasks in progress' }
  ];
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">{today}</p><h1>Today<span className="period">.</span></h1><p>Decisions, deadlines and work across the studio.</p></div>
      {!preview && <Link href="/?new=1#new-task" className="button"><Plus size={16} aria-hidden /> New task</Link>}
    </header>
    {briefing && <OwnerBriefing counts={briefing} />}
    {params.notice && Object.hasOwn(notices, params.notice) && <p role="status" className="notice">{notices[params.notice]}</p>}
    {params.mail && mailRetryNotices[params.mail] && <p role={mailRetryNoticeOk(params.mail) ? 'status' : 'alert'} className="notice">{mailRetryNotices[params.mail]}</p>}
    {unavailable && <p role="alert" className="notice">Studio records could not be loaded. Refresh to try again.</p>}
    {!preview && params.new === '1' && <WorkForm params={params} owner={owner} />}
    {selected && <TaskReview task={selected} mail={mail.find((m) => m.task_id === selected.id)} model={model} outbound={outbound} preview={preview} owner={owner}
      history={history} viewer={viewer} files={files} templates={templates}
      handoffs={handoffs} handoffTasks={handoffTasks} mailboxes={mailboxes} taskQuestion={taskQuestions[selected.id]} />}
    <div className="metrics">
      {metrics.map(({ id, label, count, icon: Icon, note }) =>
        <Link href={`${root}?filter=${id}#work-queue`} className="metric" key={id} data-tone={id}>
          <span className="metric-label"><Icon size={18} strokeWidth={1.6} aria-hidden /> {label} <ArrowRight size={15} className="metric-arrow" aria-hidden /></span>
          <span className="metric-count">{unavailable ? '—' : count}</span>
          <small>{note}</small>
        </Link>
      )}
    </div>
    <div className="dashboard-grid">
      <section className="panel queue" id="work-queue" aria-labelledby="work-title">
        <div className="panel-heading"><div><p className="eyebrow">Studio work</p><h2 id="work-title">Work queue</h2></div><Inbox size={19} strokeWidth={1.5} aria-hidden /></div>
        <nav className="filters" aria-label="Filter tasks">
          {[['all', 'All work'], ['review', 'Decisions'], ['due', 'Due next'], ['queue', 'In progress'], ['done', 'Complete']].map(([id, label]) =>
            <Link key={id} href={`${root}?filter=${id}#work-queue`} aria-current={id === filter ? 'page' : undefined}>{label}</Link>)}
        </nav>
        {filtered.length ? <ul className="task-list">{filtered.map((t) => (
          <li key={t.id}>
            <Link className="task-row" href={`${root}?filter=${filter}&task=${t.id}#review`} prefetch={false}>
              <div className="task-text"><small>{t.lane} · {team[t.agent].name}</small><strong>{t.title}</strong>
                {taskQuestions[t.id] && <small className="task-question-chip" data-state={taskQuestions[t.id].status}>{taskQuestionState(taskQuestions[t.id]).label}</small>}
                {t.due_at && <small>Review by {ukDate.format(new Date(t.due_at))}</small>}</div>
              <span className="status" data-status={t.status}>{statusLabel[t.status]}</span><ArrowRight size={15} aria-hidden />
            </Link>
          </li>
        ))}</ul> : <p className="empty">{unavailable ? 'Records unavailable.' : 'Nothing in this view.'}</p>}
      </section>
      <section className="panel team" aria-labelledby="team-title">
        <div className="panel-heading"><div><p className="eyebrow">Studio roles</p><h2 id="team-title">Your team</h2></div><Sparkles size={19} strokeWidth={1.5} aria-hidden /></div>
        <ul>{Object.entries(team).filter(([id]) => owner || id !== 'oscar').map(([id, p]) =>
          <li key={id}><Link href={`${root}?agent=${id}#work-queue`}>
            <span className="initial" aria-hidden>{p.name[0]}</span>
            <span><strong>{p.name}</strong><small>{p.role}</small></span>
            {params.agent === id && <Check className="selected-agent" size={15} aria-hidden />}
          </Link></li>)}</ul>
      </section>
    </div>
  </>;
}
