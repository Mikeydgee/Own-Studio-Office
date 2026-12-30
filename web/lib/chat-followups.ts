import type { SupabaseClient } from '@supabase/supabase-js';
import { londonTime } from './studio-time.ts';

/** The kind of important follow-up Robin Banks is asking John about. */
export type ChatFollowUpKind = 'action' | 'blocker' | 'decision' | 'question';

export function isChatFollowUpKind(value: unknown): value is ChatFollowUpKind {
  return value === 'action' || value === 'blocker' || value === 'decision' || value === 'question';
}

export const chatFollowUpLabels: Record<ChatFollowUpKind, string> = {
  action: 'Follow-up action',
  blocker: 'Blocker',
  decision: 'Decision needed',
  question: 'Question for you'
};

/** One live question from Robin Banks, drawn from the studio records that wait on John. */
export interface ChatFollowUp {
  id: string;
  kind: ChatFollowUpKind;
  question: string;
  context: string | null;
  href: string;
  linkLabel: string;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const followUpLine = /^\s*(?:[-*•]\s*)?follow[\s-]?up\s*:\s*(.*)$/i;
type Row = Record<string, unknown>;

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const short = (value: string, max = 220) => value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
const rowsOf = (result: { data?: unknown; error?: unknown } | null | undefined): Row[] =>
  !result?.error && Array.isArray(result?.data) ? result.data as Row[] : [];

/**
 * Robin Banks adds a short hidden FollowUp line after a question so the desk
 * knows whether John must act, decide or unblock. The line is removed before
 * John sees the reply, like the Memory and Question lines.
 */
export function parseChatFollowUpLine(raw: string): { kind: ChatFollowUpKind | null; text: string } {
  let kind: ChatFollowUpKind | null = null;
  const kept: string[] = [];
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    const match = followUpLine.exec(line);
    if (!match) { kept.push(line); continue; }
    const word = match[1].trim().toLowerCase().match(/^[a-z]+/)?.[0];
    if (word === 'action' || word === 'blocker' || word === 'decision') kind = word;
  }
  return { kind, text: kept.join('\n').trim() };
}

function taskTitle(value: unknown) {
  const task = Array.isArray(value) ? value[0] : value;
  return task && typeof task === 'object' ? text((task as Row).title) : '';
}

/**
 * The questions that need John now: blocked task questions, failed work,
 * reviews and approvals, due promises, customer questions and new enquiries.
 * Each read is small and capped. A failed read is skipped, never invented.
 */
export async function readChatFollowUps(
  db: Pick<SupabaseClient, 'from'>, limit = 8
): Promise<ChatFollowUp[]> {
  const today = londonTime().date;
  const [blocked, failed, review, decisions, approvals, dueFollowups, waitingQuestions, enquiries] = await Promise.all([
    db.from('studio_task_questions')
      .select('task_id,question,asked_at,studio_tasks(title)')
      .eq('status', 'waiting').order('asked_at', { ascending: true }).limit(2),
    db.from('studio_tasks').select('id,title').eq('status', 'failed').limit(1),
    db.from('studio_tasks').select('id,title,due_at').eq('status', 'review')
      .order('due_at', { ascending: true, nullsFirst: false }).limit(2),
    db.from('studio_project_decisions').select('id,project_id,title,blocks_work,needed_by')
      .eq('status', 'open').order('blocks_work', { ascending: false })
      .order('needed_by', { ascending: true, nullsFirst: false }).limit(2),
    db.from('studio_approval_index').select('source_key').neq('kind', 'task').limit(20),
    db.from('studio_followups').select('id,customer_name,detail,due_on')
      .eq('status', 'open').lte('due_on', today).order('due_on', { ascending: true }).limit(2),
    db.from('studio_questions').select('id,question').eq('status', 'waiting').limit(1),
    db.from('studio_enquiry_feed').select('id,reference,contact_name,enquiry_type,status')
      .ilike('status', 'new').order('received_at', { ascending: false }).limit(2)
  ]);

  const out: ChatFollowUp[] = [];
  const add = (item: ChatFollowUp) => { if (out.length < limit) out.push(item); };

  // Blockers: work that cannot move until John gives a fact or restarts it.
  for (const row of rowsOf(blocked)) {
    const taskId = text(row.task_id);
    const question = text(row.question);
    if (!uuidPattern.test(taskId) || !question) continue;
    const title = taskTitle(row.studio_tasks);
    add({
      id: `task-question:${taskId}`, kind: 'blocker', question: short(question),
      context: title ? `Blocking: ${short(title, 100)}` : 'Task waiting for your answer',
      href: `/?task=${taskId}#task-question`, linkLabel: 'Answer the question'
    });
  }
  for (const row of rowsOf(failed)) {
    const id = text(row.id);
    if (!uuidPattern.test(id)) continue;
    add({
      id: `task-failed:${id}`, kind: 'blocker', question: 'Can you retry or review this failed task?',
      context: short(text(row.title), 110) || null,
      href: `/?task=${id}#review`, linkLabel: 'Open the task'
    });
  }

  // Decisions: drafts, project decisions and other approvals.
  for (const row of rowsOf(review)) {
    const id = text(row.id);
    if (!uuidPattern.test(id)) continue;
    const title = text(row.title);
    add({
      id: `task-review:${id}`, kind: 'decision',
      question: title ? `Can you review “${short(title, 100)}”?` : 'Can you review this draft?',
      context: text(row.due_at) ? `Ready for your review · due ${text(row.due_at).slice(0, 10)}` : 'Ready for your review',
      href: `/?task=${id}#review`, linkLabel: 'Open the draft'
    });
  }
  for (const row of rowsOf(decisions)) {
    const id = text(row.id);
    const projectId = text(row.project_id);
    if (!uuidPattern.test(id) || !uuidPattern.test(projectId)) continue;
    const title = text(row.title);
    const blocks = row.blocks_work === true;
    add({
      id: `project-decision:${id}`, kind: 'decision',
      question: `Can you decide on “${short(title || 'the open project decision', 100)}”?${blocks ? ' It is blocking work.' : ''}`,
      context: text(row.needed_by) ? `Needed by ${text(row.needed_by).slice(0, 10)}` : 'Project decision',
      href: `/projects/${projectId}?focusDecision=${id}#decision-${id}`, linkLabel: 'Open the decision'
    });
  }
  const approvalRows = rowsOf(approvals);
  if (approvalRows.length > 0) {
    const count = approvalRows.length >= 20 ? '20 or more' : String(approvalRows.length);
    add({
      id: `approvals:${approvalRows.length}`, kind: 'decision',
      question: 'Can you review what is waiting for your approval?',
      context: `${count} waiting · documents, templates, variations or sourcing`,
      href: '/approvals', linkLabel: 'Open approvals'
    });
  }

  // Actions: promises to keep and people waiting for a reply.
  for (const row of rowsOf(dueFollowups)) {
    const id = text(row.id);
    if (!uuidPattern.test(id)) continue;
    const name = text(row.customer_name) || 'this client';
    add({
      id: `followup:${id}`, kind: 'action', question: `Have you followed up with ${short(name, 80)}?`,
      context: text(row.detail) ? short(text(row.detail), 120) : text(row.due_on) ? `Due ${text(row.due_on).slice(0, 10)}` : 'Follow-up due',
      href: '/follow-ups#due', linkLabel: 'Open follow-ups'
    });
  }
  for (const row of rowsOf(waitingQuestions)) {
    const id = text(row.id);
    if (!uuidPattern.test(id)) continue;
    const question = text(row.question);
    add({
      id: `question:${id}`, kind: 'action',
      question: question ? `Can you answer: “${short(question, 120)}”?` : 'Can you answer a customer question?',
      context: 'Customer question waiting for a reply',
      href: '/questions#waiting', linkLabel: 'Open customer questions'
    });
  }
  for (const row of rowsOf(enquiries)) {
    const id = text(row.id);
    if (!uuidPattern.test(id)) continue;
    const name = text(row.contact_name) || 'the website';
    const type = text(row.enquiry_type).toLowerCase();
    const reference = text(row.reference);
    add({
      id: `enquiry:${id}`, kind: 'action', question: `Can you reply to the new enquiry from ${short(name, 80)}?`,
      context: [type ? `${type.charAt(0).toUpperCase()}${type.slice(1)} enquiry` : 'New enquiry', reference].filter(Boolean).join(' · ') || null,
      href: '/enquiries', linkLabel: 'Open enquiries'
    });
  }

  return out;
}

/** How many live follow-ups John has not seen yet. A failed read gives no alert. */
export async function countUnreadChatFollowUps(
  db: Pick<SupabaseClient, 'from'>, followUps: Pick<ChatFollowUp, 'id'>[]
): Promise<number> {
  if (!followUps.length) return 0;
  const { data, error } = await db.from('studio_chat_followup_reads')
    .select('follow_up_id').in('follow_up_id', followUps.map((item) => item.id));
  if (error) return 0;
  const seen = new Set(rowsOf({ data, error }).map((row) => text(row.follow_up_id)));
  return followUps.filter((item) => !seen.has(item.id)).length;
}

/** Remember that John saw these follow-ups, so the chat button clears its alert. */
export async function markChatFollowUpsRead(
  db: Pick<SupabaseClient, 'from'>, value: unknown
): Promise<boolean> {
  const ids = new Set<string>();
  if (Array.isArray(value)) {
    for (const id of value) {
      if (typeof id === 'string' && id.length > 0 && id.length <= 160) ids.add(id);
      if (ids.size >= 24) break;
    }
  }
  if (!ids.size) return true;
  const readAt = new Date().toISOString();
  const { error } = await db.from('studio_chat_followup_reads')
    .upsert([...ids].map((id) => ({ follow_up_id: id, read_at: readAt })), { onConflict: 'follow_up_id' });
  return !error;
}

/** A small sample for the preview workspace, one of each important kind. */
export const sampleChatFollowUps: ChatFollowUp[] = [
  {
    id: 'sample-blocker', kind: 'blocker',
    question: 'Which curtain heading did the client choose: pencil pleat or wave?',
    context: 'Blocking: Review the bedroom brief',
    href: '/preview?view=desk', linkLabel: 'Answer the question'
  },
  {
    id: 'sample-decision', kind: 'decision',
    question: 'Can you review “Review the bedroom brief”?',
    context: 'Ready for your review',
    href: '/preview?view=desk', linkLabel: 'Open the draft'
  },
  {
    id: 'sample-action', kind: 'action',
    question: 'Have you followed up with Alex Sample?',
    context: 'Quote follow-up due today',
    href: '/preview?view=follow-ups', linkLabel: 'Open follow-ups'
  }
];
