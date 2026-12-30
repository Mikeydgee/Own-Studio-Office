import Link from 'next/link';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import { requireMember } from '../../lib/access';
import { modelConfigured, outboundConfigured } from '../../lib/config';
import { mailRetryNoticeOk, mailRetryNotices } from '../../lib/mail-retry';
import { team, taskStatusLabel, ukDate, type Task } from '../../lib/studio';
import { readLatestTaskQuestions, taskQuestionState } from '../../lib/task-questions';
import { taskAuditPage } from '../../lib/task-decision-history';
import { workQueueFilters } from '../../lib/work-activity-navigation';
import type { DashboardParams } from '../dashboard';
import { SectionTabs } from '../daybook/SectionTabs';
import { TaskReview } from '../task-review';
import { WorkForm } from '../work-form';
import { loadTaskReviewData, TASK_FULL_SELECT } from './review-data';
import { workAlertNotices, workNotices } from './notices';

type Query = Record<string, string | string[] | undefined>;

const STATUS_TONE: Record<string, string> = {
  review: 'attention', failed: 'attention', queued: 'progress', running: 'progress', done: 'done'
};

/**
 * Work: the real studio task queue. Reads exactly what the old Today queue
 * read (filters, assignee, paging, new task form, full review panel) and
 * keeps every server action redirect working, including on /?task=...
 */
export async function WorkScreen({ params }: { params: Query }) {
  const { db, owner, uid } = await requireMember();
  const get = (key: string) => (typeof params[key] === 'string' ? params[key] as string : undefined);
  const taskParam = get('task');
  const exactTask = taskParam && /^[\da-f-]{36}$/i.test(taskParam) ? taskParam : null;
  const reviewOnly = Boolean(exactTask);
  const filterParam = get('filter');
  const filter = filterParam === 'review' || filterParam === 'due' || filterParam === 'queue' || filterParam === 'done' ? filterParam : 'all';
  const agentParam = get('agent');
  const agent = agentParam && Object.hasOwn(team, agentParam) && (owner || agentParam !== 'oscar')
    ? agentParam as keyof typeof team : undefined;
  const pageRaw = get('page');
  const page = pageRaw && /^\d{1,5}$/.test(pageRaw) ? Math.max(1, Number(pageRaw)) : 1;
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const newTask = get('new') === '1' && !exactTask;
  const historyOpen = typeof get('history') === 'string';
  const auditPage = taskAuditPage(get('history'));

  let scoped = db.from('studio_tasks').select('id,title,lane,agent,status,due_at', { count: 'exact' });
  if (filter === 'review') scoped = scoped.in('status', ['review', 'failed']);
  else if (filter === 'queue') scoped = scoped.in('status', ['queued', 'running']);
  else if (filter === 'done') scoped = scoped.eq('status', 'done');
  else scoped = scoped.neq('status', 'done');
  if (filter === 'due') scoped = scoped.not('due_at', 'is', null);
  if (agent) scoped = scoped.eq('agent', agent);

  const [scopedTasks, selected, reviewMetric, dueMetric, queueMetric] = await Promise.all([
    !reviewOnly
      ? scoped.order(filter === 'done' ? 'closed_at' : filter === 'due' ? 'due_at' : 'created_at',
        { ascending: filter === 'due', nullsFirst: false }).order('id').range(offset, offset + pageSize - 1)
      : null,
    exactTask
      ? db.from('studio_tasks').select(TASK_FULL_SELECT).eq('id', exactTask).maybeSingle()
      : null,
    db.from('studio_tasks').select('id', { count: 'exact', head: true }).in('status', ['review', 'failed']),
    db.from('studio_tasks').select('id', { count: 'exact', head: true }).neq('status', 'done').not('due_at', 'is', null),
    db.from('studio_tasks').select('id', { count: 'exact', head: true }).in('status', ['queued', 'running'])
  ]);

  const queue = (scopedTasks?.data ?? []) as Task[];
  const scopedTotal = scopedTasks?.count ?? null;
  const selectedTask = (selected?.data ?? null) as Task | null;
  const reviewData = selectedTask
    ? await loadTaskReviewData(db, selectedTask, owner, { historyPage: auditPage, historyOpen })
    : null;

  const questionIds = [...new Set([...queue.map((task) => task.id), ...(selectedTask ? [selectedTask.id] : [])])];
  const { questions: taskQuestions, error: taskQuestionError } = questionIds.length
    ? await readLatestTaskQuestions(db, questionIds)
    : { questions: {}, error: false };

  const unavailable = Boolean(scopedTasks?.error || selected?.error || reviewMetric?.error || dueMetric?.error
    || queueMetric?.error || taskQuestionError || reviewData?.unavailable);

  const queueHref = (nextFilter: string, nextAgent?: string, task?: string, nextPage = 1) => {
    const query = new URLSearchParams();
    if (nextFilter !== 'all') query.set('filter', nextFilter);
    if (nextAgent) query.set('agent', nextAgent);
    if (nextPage > 1) query.set('page', String(nextPage));
    if (task) query.set('task', task);
    const search = query.toString();
    return `/work${search ? `?${search}` : ''}${task ? '#review' : ''}`;
  };

  const filterCounts: Record<string, number | null | undefined> = {
    review: reviewMetric?.count, due: dueMetric?.count, queue: queueMetric?.count
  };
  const backLabel = filter !== 'all' || agent || page > 1 ? 'Back to filtered queue' : 'Back to Work';
  const feedback = <>
    {get('notice') && workNotices[get('notice')!] && <p role={workAlertNotices.has(get('notice')!) ? 'alert' : 'status'} className="db-notice">{workNotices[get('notice')!]}</p>}
    {get('mail') && mailRetryNotices[get('mail')!] && <p role={mailRetryNoticeOk(get('mail')!) ? 'status' : 'alert'} className="db-notice">{mailRetryNotices[get('mail')!]}</p>}
    {unavailable && <p role="alert" className="db-notice db-notice--alert">Some studio records could not be loaded. Refresh to try again.</p>}
  </>;

  return <>
    <header className="db-page-head" id="work-queue">
      <div className="db-page-head-copy">
        <p className="db-eyebrow">Studio work</p>
        <h1>Work<span className="db-period" aria-hidden="true" /></h1>
        <p className="db-lede">Decisions, drafts and tasks across the studio. Choose a task to review it without leaving the queue.</p>
      </div>
      <div className="db-page-head-aside">
        {exactTask
          ? <Link className="db-btn db-btn--ghost" href={queueHref(filter, agent, undefined, page)} prefetch={false}><ArrowLeft size={15} aria-hidden="true" /> {backLabel}</Link>
          : !newTask && <Link className="db-btn db-btn--primary" href="/work?new=1#new-task"><Plus size={15} aria-hidden="true" /> New task</Link>}
      </div>
    </header>
    <SectionTabs section="work" active="queue" owner={owner} />
    {feedback}

    {exactTask ? (
      reviewData
        ? <div className="db-work-single sheet-review"><TaskReview
          task={selectedTask!} mail={reviewData.mail} model={modelConfigured()} outbound={owner && outboundConfigured()}
          owner={owner} history={reviewData.history} viewer={uid} files={reviewData.files} templates={reviewData.templates}
          handoffs={reviewData.handoffs} handoffTasks={reviewData.handoffTasks} mailboxes={reviewData.mailboxes}
          taskQuestion={taskQuestions[selectedTask!.id]} chatMessageId={reviewData.chatMessageId}
          audit={reviewData.audit} taskHref={queueHref(filter, agent, selectedTask!.id, page)}
        /></div>
        : <p id="review" className="db-empty">{unavailable ? 'Task could not be loaded. Refresh to try again.' : 'This task is unavailable.'}</p>
    ) : newTask ? (
      <WorkForm params={params as DashboardParams} owner={owner} />
    ) : <div className="db-work-grid">
      <section className="db-work-list" aria-labelledby="work-title">
        <div className="db-needs-head">
          <div className="db-needs-title"><h2 id="work-title">Queue</h2></div>
          <p className="db-needs-hint">{scopedTotal != null ? `${scopedTotal} ${scopedTotal === 1 ? 'task' : 'tasks'}` : 'Newest first'}</p>
        </div>
        <nav className="db-work-filters" aria-label="Filter tasks">
          {Object.entries(workQueueFilters).map(([id, label]) => <Link
            key={id}
            href={queueHref(id, agent)}
            className="db-filter-btn"
            aria-current={id === filter ? 'page' : undefined}
            prefetch={false}
          >{label}{filterCounts[id] != null && <span aria-hidden="true">{filterCounts[id]}</span>}</Link>)}
        </nav>
        <form className="db-assignee" action="/work" method="get">
          {filter !== 'all' && <input type="hidden" name="filter" value={filter} />}
          <label htmlFor="work-assignee">Assigned to</label>
          <select id="work-assignee" name="agent" key={agent ?? 'all'} defaultValue={agent ?? ''}>
            <option value="">All agents</option>
            {Object.entries(team).filter(([id]) => owner || id !== 'oscar').map(([id, person]) =>
              <option key={id} value={id}>{person.name}</option>)}
          </select>
          <button type="submit" className="db-link">Apply</button>
          {agent && <Link className="db-link" href={queueHref(filter)}>Show all agents</Link>}
        </form>
        {agent && <p className="db-queue-note">Showing work for {team[agent].name}.</p>}

        {queue.length ? <ul className="db-work-rows">{queue.map((task) => {
          const selectedRow = task.id === exactTask;
          return <li key={task.id}>
            <Link
              className="db-work-row"
              href={queueHref(filter, agent, task.id, page)}
              prefetch={false}
              data-selected={selectedRow ? 'true' : undefined}
              aria-current={selectedRow ? 'true' : undefined}
            >
              <span className="db-work-row-main">
                <small>{task.lane} · {team[task.agent].name}</small>
                <strong>{task.title}</strong>
                <small>
                  {[task.due_at ? `Review by ${ukDate.format(new Date(task.due_at))}` : null,
                    taskQuestions[task.id] ? taskQuestionState(taskQuestions[task.id]) : null].filter(Boolean).join(' · ')
                    || 'No deadline set'}
                </small>
              </span>
              <span className="db-pill" data-tone={STATUS_TONE[task.status] ?? 'quiet'}>{taskStatusLabel[task.status]}</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </li>;
        })}</ul> : <div className="db-empty">
          <strong>{unavailable ? 'Records unavailable.' : 'Nothing in this view.'}</strong>
          <p>{filter === 'review' ? 'No decisions are waiting. New drafts and failed tasks will land here.'
            : filter === 'done' ? 'No finished tasks match this view yet.'
            : 'Try another filter or clear the assignee.'}</p>
        </div>}

        {scopedTotal != null && (page > 1 || scopedTotal > pageSize) && <nav className="db-pager" aria-label="Work queue pages">
          {page > 1 && <Link href={queueHref(filter, agent, undefined, page - 1)}>Previous page</Link>}
          <span>Page {page} of {Math.max(1, Math.ceil(scopedTotal / pageSize))}</span>
          {page * pageSize < scopedTotal && <Link href={queueHref(filter, agent, undefined, page + 1)}>Next page</Link>}
        </nav>}

        <div className="db-work-foot">
          <Link className="db-link" href="/handoffs">Handoff archive</Link>
          {owner && <Link className="db-link" href="/work/activity">Studio activity</Link>}
        </div>
      </section>

      <aside className="db-work-review sheet-review" id={selectedTask && reviewData ? undefined : 'review'} aria-label="Task review">
        {selectedTask && reviewData
          ? <TaskReview
            task={selectedTask} mail={reviewData.mail} model={modelConfigured()} outbound={owner && outboundConfigured()}
            owner={owner} history={reviewData.history} viewer={uid} files={reviewData.files} templates={reviewData.templates}
            handoffs={reviewData.handoffs} handoffTasks={reviewData.handoffTasks} mailboxes={reviewData.mailboxes}
            taskQuestion={taskQuestions[selectedTask.id]} chatMessageId={reviewData.chatMessageId}
            audit={reviewData.audit} taskHref={queueHref(filter, agent, selectedTask.id, page)}
          />
          : <div className="db-panel db-work-placeholder" id="review">
            <p className="db-eyebrow">Review</p>
            <h2>{selectedTask ? 'Task unavailable' : 'Choose a task'}</h2>
            <p>{selectedTask
              ? 'This task could not be loaded into the review panel. Refresh to try again.'
              : 'Pick a task from the queue and its full review opens here. Decisions, email drafts, files and history stay beside the list.'}</p>
          </div>}
      </aside>
    </div>}
  </>;
}
