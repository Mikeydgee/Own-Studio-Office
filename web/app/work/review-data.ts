import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { outboundConfigured } from '../../lib/config';
import type { EmailTemplate } from '../../lib/email-template';
import type { Handoff, HandoffMapTask, HandoffMapTasks } from '../../lib/handoffs';
import { mailboxConfigFromEnv, type Mailbox } from '../../lib/mailboxes';
import type { Mail, Task } from '../../lib/studio';
import type { StudioFile } from '../../lib/intake-files';
import { taskAuditPageSize } from '../../lib/task-decision-history';
import type { StudioEvent } from '../task-history';
import type { TaskAuditPage } from '../task-decision-history';

/** The complete task row the review panel needs. */
export const TASK_FULL_SELECT = 'id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,inbound_message_id,mailbox_id,reopen_reason,created_at,project_id,project_proposal,project_version,context_project_id,approval_revision,context_criteria_needs_redraft,confirmed_facts,answered_rounds';

export interface TaskReviewData {
  mail?: Mail;
  history: StudioEvent[];
  files: StudioFile[];
  templates: EmailTemplate[];
  handoffs: Handoff[];
  handoffTasks: HandoffMapTasks;
  chatMessageId: string | null;
  audit: TaskAuditPage;
  mailboxes: Mailbox[];
  unavailable: boolean;
}

/**
 * Every read TaskReview needs for one task, in the same shapes the old Today
 * and Work queue passed. Owner-only reads (mail, templates, chat link) stay
 * behind the same `owner` gate as before, so staff never receive them.
 */
export async function loadTaskReviewData(db: SupabaseClient, task: Task, owner: boolean, options: { historyPage?: number; historyOpen?: boolean } = {}): Promise<TaskReviewData> {
  const auditPage = options.historyPage ?? 1;
  const auditOffset = (auditPage - 1) * taskAuditPageSize;
  const [mail, history, files, templates, handoffs, chatLink] = await Promise.all([
    owner
      ? db.from('studio_outbox').select('id,task_id,recipient,subject,body,status,mailbox_id,template_version,failure_reason,delivery_status,delivery_event_at').eq('task_id', task.id)
      : null,
    db.from('studio_events').select('id,task_id,actor,action,at,detail').eq('task_id', task.id)
      .order('at', { ascending: false }).order('id', { ascending: false })
      .range(auditOffset, auditOffset + taskAuditPageSize),
    db.from('studio_files').select('id,name,media_type,bytes').eq('task_id', task.id).limit(5),
    owner && outboundConfigured()
      ? db.from('studio_email_templates').select('id,name,use_case,version,studio_email_template_revisions(revision,subject,body,status)')
        .eq('status', 'approved').order('name').limit(50)
      : null,
    db.rpc('studio_task_handoffs', { target: task.id }),
    owner ? db.from('studio_chat_messages').select('id').eq('task_id', task.id).maybeSingle() : null
  ]);

  const mailRows = (mail?.data ?? []) as Mail[];
  const emailTemplates: EmailTemplate[] = ((templates?.data ?? []) as {
    id: string; name: string; use_case: EmailTemplate['use_case']; version: number;
    studio_email_template_revisions?: { revision: number; subject: string; body: string; status: string }[];
  }[]).flatMap((template) => {
    const revision = template.studio_email_template_revisions?.find((item) =>
      item.revision === template.version && item.status === 'approved');
    return revision ? [{ id: template.id, name: template.name, use_case: template.use_case,
      version: template.version, subject: revision.subject, body: revision.body }] : [];
  });

  const handoffRows = (handoffs?.data ?? []) as Handoff[];
  const handoffTaskIds = [...new Set(handoffRows.flatMap((row) => [row.source_task_id, row.task_id])
    .filter((value): value is string => Boolean(value)))];
  let handoffTasks: HandoffMapTasks = {};
  let handoffTasksUnavailable = false;
  if (handoffTaskIds.length) {
    const { data: handoffTaskRows, error: handoffTaskError } = await db.from('studio_tasks')
      .select('id,title,status,agent').in('id', handoffTaskIds);
    handoffTasksUnavailable = Boolean(handoffTaskError);
    handoffTasks = Object.fromEntries(((handoffTaskRows ?? []) as HandoffMapTask[]).map((row) => [row.id, row]));
  }

  return {
    mail: mailRows.find((row) => row.task_id === task.id),
    history: (history?.data ?? []).slice(0, taskAuditPageSize) as StudioEvent[],
    files: (files?.data ?? []) as StudioFile[],
    templates: emailTemplates,
    handoffs: handoffRows,
    handoffTasks,
    chatMessageId: typeof chatLink?.data?.id === 'string' ? chatLink.data.id : null,
    audit: {
      page: auditPage,
      open: options.historyOpen === true,
      hasMore: (history?.data?.length ?? 0) > taskAuditPageSize,
      unavailable: Boolean(history?.error),
      handoffsUnavailable: Boolean(handoffs?.error) || handoffTasksUnavailable
    },
    mailboxes: mailboxConfigFromEnv(),
    unavailable: Boolean(task.id && (history?.error || files?.error || mail?.error || templates?.error))
  };
}
