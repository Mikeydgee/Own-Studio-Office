import { requireMember } from '../lib/access';
import { modelConfigured, outboundConfigured } from '../lib/config';
import type { EmailTemplate } from '../lib/email-template';
import type { BriefingCounts } from '../lib/briefing';
import { isOpenStage, type OpportunityStage } from '../lib/growth';
import { openPipelineStages, pipelineLimit, weekWindowIso } from '../lib/brief';
import type { Mail, Task } from '../lib/studio';
import type { Handoff, HandoffMapTask, HandoffMapTasks } from '../lib/handoffs';
import { readLatestTaskQuestions, readWaitingTaskQuestions, type WaitingTaskQuestion } from '../lib/task-questions';
import { mailboxConfigFromEnv } from '../lib/mailboxes';
import { Dashboard, type DashboardParams } from './dashboard';
import { RefreshWorkspace } from './refresh-workspace';
import type { StudioEvent } from './task-history';
import type { StudioFile } from '../lib/intake-files';
import { readWaitingCounts } from '../lib/waiting';
import { readStudioFeed } from '../lib/studio-feed';
import { Shell } from './shell';

export const dynamic = 'force-dynamic';

export default async function Today({ searchParams }: { searchParams: Promise<DashboardParams> }) {
  const { db, owner, uid } = await requireMember();
  const params = await searchParams;
  const mailboxes = mailboxConfigFromEnv();
  const [tasks, selected, mail, complete, history, files, templates, handoffs, chatLink, feed] = await Promise.all([
    db.from('studio_tasks').select('id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,mailbox_id,created_at,project_id')
      .neq('status', 'done').order('created_at', { ascending: false }).limit(100),
    params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.from('studio_tasks').select('id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,inbound_message_id,mailbox_id,reopen_reason,created_at,project_id').eq('id', params.task).maybeSingle()
      : null,
    owner && params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.from('studio_outbox').select('id,task_id,recipient,subject,body,status,mailbox_id,template_version,failure_reason,delivery_status,delivery_event_at').eq('task_id', params.task)
      : null,
    params.filter === 'done' ? db.from('studio_tasks').select('id,title,lane,agent,status,due_at').eq('status', 'done')
      .order('closed_at', { ascending: false }).limit(100) : null,
    params.task && /^[\da-f-]{36}$/i.test(params.task) ? db.from('studio_events').select('id,task_id,actor,action,at,detail')
      .eq('task_id', params.task).order('at', { ascending: false }).limit(30) : null,
    params.task && /^[\da-f-]{36}$/i.test(params.task) ? db.from('studio_files').select('id,name,media_type,bytes')
      .eq('task_id', params.task).limit(5) : null,
    owner && params.task && outboundConfigured() ? db.from('studio_email_templates')
      .select('id,name,use_case,version,studio_email_template_revisions(revision,subject,body,status)')
      .eq('status', 'approved').order('name').limit(50) : null,
    params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.rpc('studio_task_handoffs', { target: params.task }) : null,
    owner && params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.from('studio_chat_messages').select('id').eq('task_id', params.task).maybeSingle() : null,
    owner ? readStudioFeed(db) : null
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
  const queue = (tasks.data ?? []) as Task[];
  let briefing: BriefingCounts | null = null;
  let briefingUnavailable = false;
  if (owner) {
    // The same London week window as the brief, so both screens agree.
    const { window: week, fromIso } = weekWindowIso();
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
    briefingUnavailable = waiting.error;
    briefing = {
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
  }
  if (selectedTask) {
    const index = queue.findIndex((task) => task.id === selectedTask.id);
    if (index === -1) queue.push(selectedTask);
    else queue[index] = selectedTask;
  }
  const taskQuestionIds = [...new Set(queue.map((task) => task.id))];
  const { questions: taskQuestions, error: taskQuestionError } = await readLatestTaskQuestions(db, taskQuestionIds);
  // The queue above is capped at the newest hundred tasks. The owner list reads
  // every waiting question, so an older one cannot fall out of view.
  const { questions: waitingTaskQuestions, error: waitingTaskQuestionError }: {
    questions: WaitingTaskQuestion[]; error: boolean;
  } = owner ? await readWaitingTaskQuestions(db) : { questions: [], error: false };
  // The map uses the real task titles and statuses. RLS can hide a task, so it
  // falls back to the handoff subject when no row comes back.
  const handoffRows = (handoffs?.data ?? []) as Handoff[];
  const handoffTaskIds = [...new Set(handoffRows.flatMap((row) => [row.source_task_id, row.task_id])
    .filter((value): value is string => Boolean(value)))];
  let handoffTasks: HandoffMapTasks = {};
  if (handoffTaskIds.length) {
    const { data: handoffTaskRows } = await db.from('studio_tasks')
      .select('id,title,status,agent').in('id', handoffTaskIds);
    handoffTasks = Object.fromEntries(((handoffTaskRows ?? []) as HandoffMapTask[])
      .map((task) => [task.id, task]));
  }
  const chatMessageId = typeof chatLink?.data?.id === 'string' ? chatLink.data.id : null;
  return <Shell active="today" owner={owner}>
    <RefreshWorkspace />
    <Dashboard tasks={queue} complete={(complete?.data ?? []) as Task[]} history={(history?.data ?? []) as StudioEvent[]} viewer={uid}
      files={(files?.data ?? []) as StudioFile[]} handoffs={(handoffs?.data ?? []) as Handoff[]} handoffTasks={handoffTasks}
      mailboxes={mailboxes} mail={(mail?.data ?? []) as Mail[]} owner={owner} params={params} templates={emailTemplates} briefing={briefing}
      taskQuestions={taskQuestions} waitingTaskQuestions={waitingTaskQuestions}
      model={modelConfigured()} outbound={owner && outboundConfigured()}
      feed={feed?.feed ?? null} feedUnavailable={feed?.error} chatMessageId={chatMessageId}
      unavailable={Boolean(tasks.error || selected?.error || mail?.error || complete?.error || templates?.error || briefingUnavailable || taskQuestionError || waitingTaskQuestionError || feed?.error)} />
  </Shell>;
}
