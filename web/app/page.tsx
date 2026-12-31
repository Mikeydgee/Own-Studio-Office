import Link from 'next/link';
import { requireMember } from '../lib/access';
import { modelConfigured, outboundConfigured } from '../lib/config';
import type { EmailTemplate } from '../lib/email-template';
import { briefingReadsFailed, type BriefingCounts } from '../lib/briefing';
import { isOpenStage, type OpportunityStage } from '../lib/growth';
import { openPipelineStages, pipelineLimit, weekWindowIso } from '../lib/brief';
import { team, type Mail, type Task } from '../lib/studio';
import type { Handoff, HandoffMapTask, HandoffMapTasks } from '../lib/handoffs';
import { readLatestTaskQuestions, readWaitingTaskQuestions, type WaitingTaskQuestion } from '../lib/task-questions';
import { mailboxConfigFromEnv } from '../lib/mailboxes';
import { Dashboard, type DashboardParams } from './dashboard';
import { RefreshWorkspace } from './refresh-workspace';
import type { StudioEvent } from './task-history';
import { taskAuditPage, taskAuditPageSize } from '../lib/task-decision-history';
import type { StudioFile } from '../lib/intake-files';
import { readWaitingCounts } from '../lib/waiting';
import { readStudioFeed } from '../lib/studio-feed';
import { StudioFeed } from './studio-feed';
import { Shell } from './shell';
import { showRobinHome, showWorkQueue } from '../lib/robin-home';
import { readDeskWorkChecks } from '../lib/robin-desk-needs';
import { workActivityNavigation } from '../lib/work-activity-navigation';
import { RobinHome } from './robin-home';
import { MichaelChatPanel } from './michael-chat/panel';

export const dynamic = 'force-dynamic';

export default async function Today({ searchParams }: { searchParams: Promise<DashboardParams> }) {
  const { db, owner, uid, email } = await requireMember();
  const params = await searchParams;
  if (showRobinHome(owner, process.env.STUDIO_ROBIN_HOME_ENABLED, params)) {
    const [waiting, workChecks] = await Promise.all([
      readWaitingCounts(db, { requireComplete: true }).catch(() => null), readDeskWorkChecks(db)
    ]);
    return <Shell active="desk" owner={owner} inlineChat email={email} viewer={uid}>
      <RefreshWorkspace />
      <RobinHome viewer={uid} workChecks={workChecks} waiting={waiting && !waiting.error ? waiting.counts : null}
        conversation={<MichaelChatPanel presentation="inline" draftScope={uid}
          messageId={typeof params.chat === 'string' ? params.chat : undefined} />} />
    </Shell>;
  }
  if (params.view === 'activity' && showRobinHome(owner, process.env.STUDIO_ROBIN_HOME_ENABLED, {})) {
    const { workHref, returnContext } = workActivityNavigation(params);
    const { feed, error } = await readStudioFeed(db);
    return <Shell active="work-queue" owner={owner} email={email} viewer={uid} focusedQueue>
      <header className="page-heading">
        <div><h1>Studio activity</h1><p>Activity across the studio. Work filters only apply when you go back.</p>
          {returnContext && <p className="muted">Returning to Work: {returnContext}.</p>}
        </div>
        <Link className="button secondary" href={workHref}>Back to Work queue</Link>
      </header>
      {feed ? <StudioFeed initial={feed} unavailable={error} />
        : <p role="alert" className="notice">Studio activity could not be loaded. Refresh to try again.</p>}
    </Shell>;
  }
  const focusedQueue = showWorkQueue(owner, process.env.STUDIO_ROBIN_HOME_ENABLED, params);
  const exactTask = typeof params.task === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.task) ? params.task : null;
  const reviewOnly = focusedQueue && exactTask !== null;
  const auditPage = taskAuditPage(params.history);
  const auditOffset = (auditPage - 1) * taskAuditPageSize;
  const mailboxes = mailboxConfigFromEnv();
  const agent = typeof params.agent === 'string' && Object.hasOwn(team, params.agent) && (owner || params.agent !== 'oscar') ? params.agent : undefined;
  const filter = typeof params.filter === 'string' ? params.filter : 'all';
  let scoped = db.from('studio_tasks').select('id,title,lane,agent,status,due_at', { count: 'exact' });
  if (filter === 'review') scoped = scoped.in('status', ['review', 'failed']);
  else if (filter === 'queue') scoped = scoped.in('status', ['queued', 'running']);
  else if (filter === 'done') scoped = scoped.eq('status', 'done');
  else scoped = scoped.neq('status', 'done');
  if (filter === 'due') scoped = scoped.not('due_at', 'is', null);
  if (agent) scoped = scoped.eq('agent', agent);
  const page = typeof params.page === 'string' && /^\d{1,5}$/.test(params.page) ? Math.max(1, Number(params.page)) : 1;
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const [tasks, selected, mail, scopedTasks, history, files, templates, handoffs, chatLink, feed, reviewMetric, dueMetric, queueMetric] = await Promise.all([
    !focusedQueue ? db.from('studio_tasks').select('id,title,lane,agent,status,due_at')
      .neq('status', 'done').order('created_at', { ascending: false }).limit(100) : null,
    exactTask
      ? db.from('studio_tasks').select('id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,inbound_message_id,mailbox_id,reopen_reason,created_at,project_id,context_project_id,approval_revision,context_criteria_needs_redraft').eq('id', exactTask).maybeSingle()
      : null,
    owner && exactTask
      ? db.from('studio_outbox').select('id,task_id,recipient,subject,body,status,mailbox_id,template_version,failure_reason,delivery_status,delivery_event_at').eq('task_id', exactTask)
      : null,
    !reviewOnly ? scoped.order(filter === 'done' ? 'closed_at' : filter === 'due' ? 'due_at' : 'created_at',
      { ascending: filter === 'due', nullsFirst: false }).order('id').range(offset, offset + pageSize - 1) : null,
    exactTask ? db.from('studio_events').select('id,task_id,actor,action,at,detail')
      .eq('task_id', exactTask).order('at', { ascending: false }).order('id', { ascending: false })
      .range(auditOffset, auditOffset + taskAuditPageSize) : null,
    exactTask ? db.from('studio_files').select('id,name,media_type,bytes')
      .eq('task_id', exactTask).limit(5) : null,
    owner && exactTask && outboundConfigured() ? db.from('studio_email_templates')
      .select('id,name,use_case,version,studio_email_template_revisions(revision,subject,body,status)')
      .eq('status', 'approved').order('name').limit(50) : null,
    exactTask
      ? db.rpc('studio_task_handoffs', { target: exactTask }) : null,
    owner && exactTask
      ? db.from('studio_chat_messages').select('id').eq('task_id', exactTask).maybeSingle() : null,
    owner && !focusedQueue ? readStudioFeed(db) : null,
    !focusedQueue ? db.from('studio_tasks').select('id', { count: 'exact', head: true }).in('status', ['review', 'failed']) : null,
    !focusedQueue ? db.from('studio_tasks').select('id', { count: 'exact', head: true }).neq('status', 'done').not('due_at', 'is', null) : null,
    !focusedQueue ? db.from('studio_tasks').select('id', { count: 'exact', head: true }).in('status', ['queued', 'running']) : null
  ]);
  const emailTemplates: EmailTemplate[] = ((templates?.data ?? []) as {
    id: string; name: string; use_case: EmailTemplate['use_case']; version: number;
    studio_email_template_revisions?: { revision: number; subject: string; body: string; status: string }[];
  }[]).flatMap((template) => {
    const revision = template.studio_email_template_revisions?.find((item) =>
      item.revision === template.version && item.status === 'approved');
    return revision ? [{ id: template.id, name: template.name, use_case: template.use_case,
      version: template.version, subject: revision.subject, body: revision.body }] : [];
  });
  const selectedTask = selected?.data as Task | null | undefined;
  const queue = (tasks?.data ?? []) as Task[];
  if (selectedTask) {
    const index = queue.findIndex((task) => task.id === selectedTask.id);
    if (index === -1) queue.push(selectedTask);
    else queue[index] = selectedTask;
  }
  const scopedQueue = (scopedTasks?.data ?? []) as Task[];
  const taskQuestionIds = [...new Set([...queue, ...scopedQueue].map((task) => task.id))];

  // PERF-14: wave 2 runs every read that depends on wave 1 together: the owner
  // briefing, latest task questions, waiting questions and handoff task titles.
  // The briefing uses the same London week window as the brief.
  const { window: week, fromIso } = weekWindowIso();
  const briefingRead = owner && !focusedQueue
    ? (async (): Promise<BriefingCounts> => {
      const [waiting, sitesWaiting, leads, campaignsLive, mailSent, workDone] = await Promise.all([
        readWaitingCounts(db),
        db.from('studio_site_suggestions').select('code', { count: 'exact', head: true }).in('state', ['new', 'held']),
        // The same rows and limit as the brief: newest first, then open only.
        db.from('studio_opportunities').select('stage,value_pence,next_on')
          .in('stage', openPipelineStages)
          .order('updated_at', { ascending: false }).limit(pipelineLimit),
        db.from('studio_campaigns').select('id', { count: 'exact', head: true }).eq('status', 'live'),
        db.from('studio_outbox').select('id', { count: 'exact', head: true }).eq('status', 'sent').gte('sent_at', fromIso),
        db.from('studio_tasks').select('id', { count: 'exact', head: true }).eq('status', 'done').gte('closed_at', fromIso)
      ]);
      const openLeads = ((leads.data ?? []) as { stage: OpportunityStage; value_pence: number | null; next_on: string | null }[])
        .filter((lead) => isOpenStage(lead.stage));
      const review = queue.filter((task) => task.status === 'review');
      return {
        unavailable: briefingReadsFailed(waiting, leads, sitesWaiting, campaignsLive, mailSent, workDone),
        reviewTasks: waiting.counts.reviewTasks,
        reviewTitle: review[0]?.title ?? null,
        pendingDocuments: waiting.counts.documents,
        pendingTemplates: waiting.counts.templates,
        waitingQuestions: waiting.counts.questions,
        dueFollowups: waiting.counts.followups,
        openOpportunities: openLeads.length,
        openPipelinePence: openLeads.reduce((sum, lead) => sum + (lead.value_pence ?? 0), 0),
        dueOpportunities: openLeads.filter((lead) => lead.next_on !== null && lead.next_on <= week.aheadTo).length,
        liveCampaigns: campaignsLive.count ?? 0,
        siteIdeas: sitesWaiting.count ?? 0,
        sentThisWeek: mailSent.count ?? 0,
        completedThisWeek: workDone.count ?? 0
      };
    })()
    : Promise.resolve(null);
  // The map uses the real task titles and statuses. RLS can hide a task, so it
  // falls back to the handoff subject when no row comes back.
  const handoffRows = (handoffs?.data ?? []) as Handoff[];
  const handoffTaskIds = [...new Set(handoffRows.flatMap((row) => [row.source_task_id, row.task_id])
    .filter((value): value is string => Boolean(value)))];
  const handoffTaskRead = handoffTaskIds.length
    ? db.from('studio_tasks').select('id,title,status,agent').in('id', handoffTaskIds)
    : Promise.resolve({ data: [] as HandoffMapTask[], error: null });
  const [briefingResult, latestQuestions, waitingQuestions, handoffTaskResult] = await Promise.all([
    briefingRead,
    readLatestTaskQuestions(db, taskQuestionIds),
    // The queue above is capped at the newest hundred tasks. The owner list reads
    // every waiting question, so an older one cannot fall out of view.
    owner && !focusedQueue
      ? readWaitingTaskQuestions(db)
      : Promise.resolve({ questions: [] as WaitingTaskQuestion[], error: false }),
    handoffTaskRead
  ]);
  const { questions: taskQuestions, error: taskQuestionError } = latestQuestions;
  const { questions: waitingTaskQuestions, error: waitingTaskQuestionError } = waitingQuestions;
  const briefing: BriefingCounts | null = briefingResult
    ? { ...briefingResult, unavailable: Boolean(briefingResult.unavailable || waitingTaskQuestionError) }
    : null;
  const handoffTasks: HandoffMapTasks = Object.fromEntries(((handoffTaskResult.data ?? []) as HandoffMapTask[])
    .map((task) => [task.id, task]));
  const handoffTasksUnavailable = Boolean(handoffTaskResult.error);
  const chatMessageId = typeof chatLink?.data?.id === 'string' ? chatLink.data.id : null;
  return <Shell active={focusedQueue ? 'work-queue' : 'today'} owner={owner} email={email} viewer={uid}
    focusedQueue={focusedQueue && !(exactTask && typeof params.chat === 'string')}>
    <RefreshWorkspace />
    <Dashboard focusedQueue={focusedQueue} tasks={queue} scopedQueue={scopedQueue} scopedTotal={scopedTasks?.count} queuePage={page} pageSize={pageSize} selectedTask={selectedTask}
      metricCounts={{ review: reviewMetric?.count ?? null, due: dueMetric?.count ?? null, queue: queueMetric?.count ?? null }} history={(history?.data ?? []).slice(0, taskAuditPageSize) as StudioEvent[]} viewer={uid}
      audit={{ page: auditPage, open: typeof params.history === 'string', hasMore: (history?.data?.length ?? 0) > taskAuditPageSize,
        unavailable: Boolean(history?.error), handoffsUnavailable: Boolean(handoffs?.error) || handoffTasksUnavailable }}
      files={(files?.data ?? []) as StudioFile[]} handoffs={(handoffs?.data ?? []) as Handoff[]} handoffTasks={handoffTasks}
      mailboxes={mailboxes} mail={(mail?.data ?? []) as Mail[]} owner={owner} params={params} templates={emailTemplates} briefing={briefing}
      taskQuestions={taskQuestions} waitingTaskQuestions={waitingTaskQuestions}
      model={modelConfigured()} outbound={owner && outboundConfigured()}
      feed={feed?.feed ?? null} feedUnavailable={feed?.error} chatMessageId={chatMessageId}
      unavailable={Boolean(tasks?.error || selected?.error || mail?.error || scopedTasks?.error || reviewMetric?.error || dueMetric?.error || queueMetric?.error || templates?.error || taskQuestionError || feed?.error)} />
  </Shell>;
}
