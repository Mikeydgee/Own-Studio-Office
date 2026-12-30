import Link from 'next/link';
import { ArrowLeft, ArrowRight, CalendarClock, Check, CircleAlert, Clock3, Inbox, Plus, Sparkles } from 'lucide-react';
import { mailRetryNoticeOk, mailRetryNotices } from '../lib/mail-retry';
import { OwnerBriefing } from './owner-briefing';
import type { BriefingCounts } from '../lib/briefing';
import { taskStatusLabel, team, type Mail, type Task, ukDate } from '../lib/studio';
import type { Mailbox } from '../lib/mailboxes';
import type { Handoff, HandoffMapTasks } from '../lib/handoffs';
import { taskQuestionState, type TaskQuestion, type WaitingTaskQuestion } from '../lib/task-questions';
import type { StudioFile } from '../lib/intake-files';
import type { EmailTemplate } from '../lib/email-template';
import type { StudioEvent } from './task-history';
import type { TaskAuditPage } from './task-decision-history';
import { TaskReview } from './task-review';
import { WorkForm } from './work-form';
import { StudioFeed } from './studio-feed';
import type { StudioFeed as StudioFeedData } from '../lib/studio-feed';
import { workActivityNavigation, workQueueFilters } from '../lib/work-activity-navigation';
import './work-queue.css';

const notices: Record<string, string> = {
  created: 'Work added to the queue.',
  updated: 'Task updated.',
  approved: 'This exact email was approved and queued. Delivery is not confirmed yet.',
  'approval-stale': 'The draft changed after you opened it. Review the latest version before approving.',
  'approval-blocked': 'Review the missing facts or provisional assumptions before approving a client email.',
  duplicate: 'This task already has an approved email.',
  deleted: 'Finished task deleted.',
  failed: 'The change could not be saved. Refresh and try again.',
  denied: 'This action requires the studio owner and a configured integration.',
  invalid: 'Check the required fields and their lengths.',
  'handoff-sent': 'Handoff sent. The next agent’s task is queued.',
  'question-sent': 'Question sent to Robin Banks. The task is waiting for his answer.',
  'question-answered': 'Answer sent back to the desk.',
  'question-continued': 'Answer saved. A new draft is queued for review.',
  'question-continue-refused': 'The task could not be restarted. Check its latest question and email history before trying again.',
  'internal-sent': 'Internal message sent to the chat with Robin Banks.',
  waiting: 'This task is waiting on Robin Banks. Answer the question before sending email.'
};

const alertNotices = new Set([
  'approval-stale', 'approval-blocked', 'duplicate', 'failed', 'denied', 'invalid', 'question-continue-refused', 'waiting'
]);


export interface DashboardParams {
  task?: string;
  page?: string;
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
  history?: string;
}

export function Dashboard({ tasks, complete = [], mail, params, owner, model, outbound, preview, unavailable, history = [], viewer, files = [], templates = [], handoffs = [], handoffTasks = {}, mailboxes = [], briefing, taskQuestions = {}, waitingTaskQuestions = [], feed, feedUnavailable, chatMessageId, scopedQueue, scopedTotal, queuePage = 1, pageSize = 50, selectedTask, metricCounts, focusedQueue = false, audit }: {
  tasks: Task[]; complete?: Task[]; mail: Mail[]; params: DashboardParams; owner: boolean; model: boolean; outbound: boolean; preview?: boolean; unavailable?: boolean; focusedQueue?: boolean;
  history?: StudioEvent[]; audit?: TaskAuditPage; viewer?: string; files?: StudioFile[]; templates?: EmailTemplate[]; handoffs?: Handoff[]; handoffTasks?: HandoffMapTasks; mailboxes?: Mailbox[];
  briefing?: BriefingCounts | null; taskQuestions?: Record<string, TaskQuestion>; waitingTaskQuestions?: WaitingTaskQuestion[];
  selectedTask?: Task | null; metricCounts?: Record<'review' | 'due' | 'queue', number | null>;
  scopedQueue?: Task[]; scopedTotal?: number | null; queuePage?: number; pageSize?: number;
  feed?: StudioFeedData | null; feedUnavailable?: boolean; chatMessageId?: string | null;
}) {
  const open = tasks.filter((t) => t.status !== 'done');
  const decisions = open.filter((t) => t.status === 'review' || t.status === 'failed');
  const due = open.filter((t) => t.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!));
  const queued = open.filter((t) => t.status === 'queued' || t.status === 'running');
  const selected = preview ? tasks.find((task) => task.id === params.task) : selectedTask;
  const root = preview ? '/preview' : '/';
  const filter = params.filter === 'review' || params.filter === 'due' || params.filter === 'queue' || params.filter === 'done' ? params.filter : 'all';
  const shown = filter === 'review' ? decisions : filter === 'due' ? due : filter === 'queue' ? queued : filter === 'done' ? complete : open;
  const agent = params.agent && Object.hasOwn(team, params.agent) && (owner || params.agent !== 'oscar') ? params.agent : undefined;
  const filtered = scopedQueue ?? (agent ? shown.filter((t) => t.agent === agent) : shown);
  const queueUrl = (nextFilter: string, nextAgent?: string, task?: string, nextPage = 1) => {
    const query = new URLSearchParams(focusedQueue ? { view: 'queue', filter: nextFilter } : { filter: nextFilter });
    if (nextAgent) query.set('agent', nextAgent);
    if (nextPage > 1) query.set('page', String(nextPage));
    if (task) query.set('task', task);
    const hash = task ? '#review' : focusedQueue ? '' : '#work-queue';
    return `${root}?${query.toString()}${hash}`;
  };
  const feedback = <>
    {params.notice && Object.hasOwn(notices, params.notice) && <p role={alertNotices.has(params.notice) ? 'alert' : 'status'} className="notice">{notices[params.notice]}</p>}
    {params.mail && mailRetryNotices[params.mail] && <p role={mailRetryNoticeOk(params.mail) ? 'status' : 'alert'} className="notice">{mailRetryNotices[params.mail]}</p>}
    {unavailable && <p role="alert" className="notice">Studio records could not be loaded. Refresh to try again.</p>}
  </>;
  const review = selected && <TaskReview task={selected} mail={mail.find((m) => m.task_id === selected.id)} model={model} outbound={outbound} preview={preview} owner={owner}
      history={history} viewer={viewer} files={files} templates={templates}
      handoffs={handoffs} handoffTasks={handoffTasks} mailboxes={mailboxes} taskQuestion={taskQuestions[selected.id]}
      chatMessageId={chatMessageId} audit={audit} taskHref={queueUrl(filter, agent, selected.id, queuePage)} />;
  const workQueue = <section className="panel queue" id={focusedQueue ? undefined : 'work-queue'} aria-labelledby="work-title">
    <div className="panel-heading"><div><p className="eyebrow">Studio work</p><h2 id="work-title">{focusedQueue ? 'Tasks' : 'Work queue'}</h2></div><Inbox size={19} strokeWidth={1.5} aria-hidden /></div>
    <nav className="filters" aria-label="Filter tasks">
      {Object.entries(workQueueFilters).map(([id, label]) =>
        <Link key={id} href={queueUrl(id, agent)} aria-current={id === filter ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {focusedQueue && <form className="queue-assignee" action={root}>
      <input type="hidden" name="view" value="queue" />
      <input type="hidden" name="filter" value={filter} />
      <label>Assigned to<select name="agent" key={agent ?? 'all'} defaultValue={agent ?? ''}>
        <option value="">All agents</option>
        {Object.entries(team).filter(([id]) => owner || id !== 'oscar').map(([id, person]) =>
          <option key={id} value={id}>{person.name}</option>)}
      </select></label>
      <button className="button secondary">Apply</button>
    </form>}
    {!focusedQueue && agent && <p className="muted">Showing {team[agent as keyof typeof team].name} · <Link className="text-link" href={queueUrl(filter)}>Show all agents</Link></p>}
    {filtered.length ? <ul className="task-list">{filtered.map((t) => (
      <li key={t.id}>
        <Link className="task-row" href={queueUrl(filter, agent, t.id, queuePage)} prefetch={false}>
          <div className="task-text"><small>{t.lane} · {team[t.agent].name}</small><strong>{t.title}</strong>
            {taskQuestions[t.id] && <small className="task-question-chip" data-state={taskQuestions[t.id].status}>{taskQuestionState(taskQuestions[t.id])}</small>}
            {t.due_at && <small>Review by {ukDate.format(new Date(t.due_at))}</small>}</div>
          <span className="status" data-status={t.status}>{taskStatusLabel[t.status]}</span><ArrowRight size={15} aria-hidden />
        </Link>
      </li>
    ))}</ul> : <p className="empty">{unavailable ? 'Records unavailable.' : 'Nothing in this view.'}</p>}
    {scopedTotal != null && (queuePage > 1 || scopedTotal > pageSize) && <nav className="filters" aria-label="Work queue pages">
      {queuePage > 1 && <Link href={queueUrl(filter, agent, undefined, queuePage - 1)}>Previous page</Link>}
      <span>Page {queuePage} of {Math.max(1, Math.ceil(scopedTotal / pageSize))}</span>
      {queuePage * pageSize < scopedTotal && <Link href={queueUrl(filter, agent, undefined, queuePage + 1)}>Next page</Link>}
    </nav>}
    {!preview && <div className="panel-heading">
      <Link className="text-link" href="/handoffs">Handoff archive</Link>
    </div>}
  </section>;
  if (focusedQueue) {
    const taskRequested = typeof params.task === 'string';
    const queueHref = queueUrl(filter, agent, undefined, queuePage);
    const backLabel = filter !== 'all' || agent || queuePage > 1 ? 'Back to filtered queue' : 'Back to Work queue';
    return <>
      <header className="page-heading" id="work-queue">
        <div><h1>Work queue</h1><p>{taskRequested ? 'Review this task.' : 'Find and review work across the studio.'}</p></div>
        {taskRequested
          ? <Link href={queueHref} className="button secondary"><ArrowLeft size={16} aria-hidden /> {backLabel}</Link>
          : !preview && params.new !== '1' &&
            <Link href={`${queueHref}&new=1#new-task`} className="button"><Plus size={16} aria-hidden /> New task</Link>}
      </header>
      {!preview && !taskRequested && params.new !== '1' &&
        <p><Link className="text-link" href={workActivityNavigation({ filter, agent, page: queuePage }).activityHref}>Studio activity</Link></p>}
      {feedback}
      {taskRequested ? review || <p id="review" className="empty">{unavailable ? 'Task could not be loaded.' : 'This task is unavailable.'}</p>
        : !preview && params.new === '1' ? <WorkForm params={params} owner={owner} /> : workQueue}
    </>;
  }
  const today = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London'
  }).format(preview ? new Date('2026-12-11T10:00:00Z') : new Date());
  const metrics = [
    { id: 'review', label: 'Needs a decision', count: decisions.length, icon: CircleAlert, note: decisions[0]?.title ?? 'View work decisions' },
    { id: 'due', label: 'Due next', count: due.length, icon: CalendarClock, note: due[0]?.due_at ? ukDate.format(new Date(due[0].due_at)) : 'View review deadlines' },
    { id: 'queue', label: 'In the queue', count: queued.length, icon: Clock3, note: queued[0] ? team[queued[0].agent].role : 'View tasks in progress' }
  ];
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">{today}</p><h1>Today<span className="period" aria-hidden="true" /></h1><p>Decisions, deadlines and work across the studio.</p></div>
      {!preview && <Link href="/?new=1#new-task" className="button"><Plus size={16} aria-hidden /> New task</Link>}
    </header>
    {briefing && <OwnerBriefing counts={briefing} waitingTaskQuestions={waitingTaskQuestions} tasks={tasks} root={root} />}
    {feed && <StudioFeed initial={feed} unavailable={feedUnavailable} />}
    {feedback}
    {!preview && params.new === '1' && <WorkForm params={params} owner={owner} />}
    {review}
    <div className="metrics">
      {metrics.map(({ id, label, count, icon: Icon, note }) =>
        <Link href={`${root}?filter=${id}#work-queue`} className="metric" key={id} data-tone={id}>
          <span className="metric-label"><Icon size={18} strokeWidth={1.6} aria-hidden /> {label} <ArrowRight size={15} className="metric-arrow" aria-hidden /></span>
          <span className="metric-count">{metricCounts ? (metricCounts[id as keyof typeof metricCounts] ?? '—') : unavailable ? '—' : count}</span>
          <small>{note}</small>
        </Link>
      )}
    </div>
    <div className="dashboard-grid">
      {workQueue}
      <section className="panel team" aria-labelledby="team-title">
        <div className="panel-heading"><div><p className="eyebrow">Studio roles</p><h2 id="team-title">Your team</h2></div><Sparkles size={19} strokeWidth={1.5} aria-hidden /></div>
        <ul>{Object.entries(team).filter(([id]) => owner || id !== 'oscar').map(([id, p]) =>
          <li key={id}><Link href={queueUrl(filter, id)} aria-current={agent === id ? 'true' : undefined}>
            <span className="initial" aria-hidden>{p.name[0]}</span>
            <span><strong>{p.name}</strong><small>{p.role}</small></span>
            {agent === id && <Check className="selected-agent" size={15} aria-hidden />}
          </Link></li>)}</ul>
      </section>
    </div>
  </>;
}
