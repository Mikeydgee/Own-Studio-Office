import type { SupabaseClient } from '@supabase/supabase-js';
import type { StudioDraft } from './draft.ts';
import { documentKinds } from './knowledge.ts';
import { team, isEmail, type Agent, type Mail, type Status } from './studio.ts';
import { taskReviewDecision } from './task-review-decision.ts';

export const robinActionChoiceLimit = 6;
export const robinActionChoiceLength = 80;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const controlPattern = /[\u0000-\u001f\u007f]/;

/** One card per reply, stored beside the message. Only the server fills the record fields. */
export interface RobinChatAction {
  replyId: string;
  state: 'open' | 'later' | 'approved' | 'done';
  resolution: string | null;
  task: RobinTaskActionCard | null;
  document: RobinDocumentActionCard | null;
  choices: string[];
}

export interface RobinTaskActionCard {
  id: string;
  title: string;
  /** The display name of the agent who wrote the draft. */
  agent: string;
  draft: string;
  approve: 'email' | 'close' | 'none';
  canEdit: boolean;
  /** The recipient and subject shown on an email draft card. */
  to: string | null;
  subject: string | null;
  /** Why approval is not possible here, or null when a button is offered. */
  note: string | null;
}

export interface RobinDocumentActionCard {
  id: string;
  title: string;
  kind: string;
  revision: number;
  changeNote: string;
  body: string;
  canEdit: boolean;
  note: string | null;
}

export interface ParsedRobinChatAction {
  draft: string | null;
  document: string | null;
  choices: string[];
}

/** The hidden Action line the model adds. Only ids and short labels survive this parse. */
export function parseChatAction(raw: string | null | undefined): ParsedRobinChatAction | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2000) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const draft = typeof row.draft === 'string' && uuidPattern.test(row.draft.trim()) ? row.draft.trim() : null;
  const document = typeof row.document === 'string' && uuidPattern.test(row.document.trim()) ? row.document.trim() : null;
  const choices: string[] = [];
  if (Array.isArray(row.choices)) {
    for (const item of row.choices.slice(0, robinActionChoiceLimit)) {
      if (typeof item !== 'string') continue;
      const label = item.replace(/\s+/g, ' ').trim().slice(0, robinActionChoiceLength);
      if (label && !controlPattern.test(label) && !choices.includes(label)) choices.push(label);
    }
  }
  return draft || document || choices.length ? { draft, document, choices } : null;
}

/** Reads the stored draft JSON of a task into the shape the review decision uses. */
export function robinTaskDraft(value: unknown): { sections: StudioDraft; draft: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const draft = typeof row.draft === 'string' ? row.draft.trim() : '';
  const missing = Array.isArray(row.missing) ? row.missing.filter((item): item is string => typeof item === 'string') : [];
  const assumptions = Array.isArray(row.assumptions) ? row.assumptions : [];
  const sections: StudioDraft = {
    summary: typeof row.summary === 'string' ? row.summary : '',
    nextAction: typeof row.nextAction === 'string' ? row.nextAction : '',
    missing,
    draft,
    ...(row.heldForVerification === true ? { heldForVerification: true as const } : {}),
    ...(assumptions.length ? { assumptions: assumptions as StudioDraft['assumptions'] } : {})
  };
  return { sections, draft };
}

export interface RobinTaskApproveShape {
  status: string;
  draft_sections?: unknown;
  project_id?: string | null;
  source_email?: string | null;
  context_criteria_needs_redraft?: boolean | null;
}

/**
 * What can be done with a task draft from the chat, decided from the live row.
 * The same check serves the card and the approve action.
 */
export function robinTaskApprove(
  task: RobinTaskApproveShape,
  mail: Pick<Mail, 'status' | 'delivery_status'> | undefined,
  waiting: boolean,
  outbound: boolean
): { approve: 'email' | 'close' | 'none'; canEdit: boolean; draft: string; note: string | null } {
  const parsed = robinTaskDraft(task.draft_sections);
  const draft = parsed?.draft ?? '';
  if (task.status !== 'review') {
    return { approve: 'none', canEdit: false, draft, note: 'This task is no longer open for review.' };
  }
  const decision = taskReviewDecision({
    status: task.status as Status,
    draft_sections: parsed?.sections ?? null,
    context_criteria_needs_redraft: Boolean(task.context_criteria_needs_redraft)
  }, mail, waiting, false);
  const canEdit = !waiting && !task.context_criteria_needs_redraft && Boolean(draft);
  if (!decision.canApprove) {
    return { approve: 'none', canEdit, draft, note: decision.detail || decision.title || 'Open the task to check this draft.' };
  }
  if (!draft) return { approve: 'none', canEdit: false, draft, note: 'This task has no draft to check yet.' };
  const recipient = typeof task.source_email === 'string' ? task.source_email.trim().toLowerCase() : '';
  if (outbound && isEmail(recipient)) {
    return { approve: 'email', canEdit, draft, note: null };
  }
  if (!task.project_id) return { approve: 'close', canEdit, draft, note: null };
  return { approve: 'none', canEdit, draft, note: 'Open the task to approve this draft.' };
}

/**
 * Checks the model's Action line against the live records and stores one card
 * for the reply. A missing id or a task that is no longer in review is dropped.
 */
export async function stageRobinChatAction(
  db: Pick<SupabaseClient, 'from'>, replyId: string, ownerId: string, action: ParsedRobinChatAction
): Promise<boolean> {
  if (!uuidPattern.test(replyId) || !uuidPattern.test(ownerId)) return false;
  let taskId: string | null = null;
  let documentId: string | null = null;
  if (action.document) {
    const { data: doc, error: docError } = await db.from('studio_documents').select('id').eq('id', action.document).maybeSingle();
    if (!docError && doc) {
      const { data: revision, error: revError } = await db.from('studio_document_revisions')
        .select('revision').eq('document_id', action.document).eq('status', 'needs_review')
        .order('revision', { ascending: false }).limit(1).maybeSingle();
      if (!revError && revision) documentId = doc.id as string;
    }
  }
  if (!documentId && action.draft) {
    const { data: task, error } = await db.from('studio_tasks')
      .select('id,status,draft_sections').eq('id', action.draft).maybeSingle();
    if (!error && task && task.status === 'review' && robinTaskDraft(task.draft_sections)?.draft) {
      taskId = task.id as string;
    }
  }
  const choices = action.choices
    .filter((label) => typeof label === 'string' && label.trim() && label.length <= robinActionChoiceLength && !controlPattern.test(label))
    .slice(0, robinActionChoiceLimit);
  if (!taskId && !documentId && !choices.length) return false;
  const { error } = await db.from('studio_robin_chat_actions').upsert({
    reply_id: replyId, owner_id: ownerId, task_id: taskId, document_id: documentId,
    choices, state: 'open', resolution: null, updated_at: new Date().toISOString()
  }, { onConflict: 'reply_id' });
  return !error;
}

type ActionMessage = { id: string; author: string; state: string };
type Row = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' ? value : '';
const readState = (value: unknown): RobinChatAction['state'] =>
  value === 'later' || value === 'approved' || value === 'done' ? value : 'open';
const emptyResult = { data: [] as Row[], error: null };

/**
 * Adds the stored decision card to each sent Robin Banks message. A missing
 * table or a failed read leaves the chat unchanged.
 */
export async function readRobinChatActions<T extends ActionMessage>(
  db: Pick<SupabaseClient, 'from'>, messages: T[], options: { outbound?: boolean } = {}
): Promise<(T & { action?: RobinChatAction })[]> {
  const eligible = messages
    .filter((message) => message.author === 'michael' && message.state === 'sent' && uuidPattern.test(message.id))
    .map((message) => message.id);
  if (!eligible.length) return messages;
  try {
    const { data: rows, error } = await db.from('studio_robin_chat_actions')
      .select('reply_id,task_id,document_id,choices,state,resolution').in('reply_id', eligible);
    if (error || !Array.isArray(rows) || !rows.length) return messages;
    const cards = (rows as Row[]).filter((row) =>
      typeof row.reply_id === 'string' && eligible.includes(row.reply_id));
    if (!cards.length) return messages;
    const taskIds = [...new Set(cards.map((row) => row.task_id)
      .filter((id): id is string => typeof id === 'string' && uuidPattern.test(id)))];
    const documentIds = [...new Set(cards.map((row) => row.document_id)
      .filter((id): id is string => typeof id === 'string' && uuidPattern.test(id)))];
    const [tasks, waiting, documents, revisions, mails] = await Promise.all([
      taskIds.length ? db.from('studio_tasks')
        .select('id,title,agent,status,draft_sections,source_email,inbound_message_id,context_criteria_needs_redraft,project_id')
        .in('id', taskIds) : emptyResult,
      taskIds.length ? db.from('studio_task_questions').select('task_id').in('task_id', taskIds).eq('status', 'waiting') : emptyResult,
      documentIds.length ? db.from('studio_documents').select('id,title,kind').in('id', documentIds) : emptyResult,
      documentIds.length ? db.from('studio_document_revisions').select('document_id,revision,change_note,body')
        .in('document_id', documentIds).eq('status', 'needs_review').order('revision', { ascending: false }) : emptyResult,
      taskIds.length ? db.from('studio_outbox').select('task_id,status,delivery_status').in('task_id', taskIds) : emptyResult
    ]);
    const taskRows = new Map(((tasks.data ?? []) as Row[])
      .filter((row) => typeof row.id === 'string').map((row) => [row.id as string, row]));
    const waitingTasks = new Set(((waiting.data ?? []) as Row[]).map((row) => text(row.task_id)));
    const docRows = new Map(((documents.data ?? []) as Row[])
      .filter((row) => typeof row.id === 'string').map((row) => [row.id as string, row]));
    const revisionRows = new Map<string, Row>();
    for (const row of (revisions.data ?? []) as Row[]) {
      const id = text(row.document_id);
      if (id && !revisionRows.has(id)) revisionRows.set(id, row);
    }
    const mailRows = new Map<string, Pick<Mail, 'status' | 'delivery_status'>>();
    for (const row of (mails.data ?? []) as Row[]) {
      const id = text(row.task_id);
      if (id && !mailRows.has(id)) {
        mailRows.set(id, {
          status: text(row.status) as Mail['status'],
          delivery_status: (row.delivery_status ?? null) as Mail['delivery_status']
        });
      }
    }
    const byReply = new Map<string, RobinChatAction>();
    for (const row of cards) {
      const replyId = row.reply_id as string;
      let state = readState(row.state);
      let resolution = typeof row.resolution === 'string' ? row.resolution : null;
      const choices = Array.isArray(row.choices)
        ? (row.choices as unknown[]).filter((item): item is string =>
          typeof item === 'string' && Boolean(item.trim()) && item.length <= robinActionChoiceLength && !controlPattern.test(item))
          .slice(0, robinActionChoiceLimit)
        : [];
      let task: RobinTaskActionCard | null = null;
      let document: RobinDocumentActionCard | null = null;
      const taskRow = typeof row.task_id === 'string' ? taskRows.get(row.task_id) : undefined;
      if (taskRow) {
        // A task closed elsewhere makes its old card complete on the next read.
        if (text(taskRow.status) === 'done' && (state === 'open' || state === 'later')) {
          state = 'done';
          resolution = 'This task is already complete.';
        }
        const info = robinTaskApprove({
          status: text(taskRow.status),
          draft_sections: taskRow.draft_sections,
          source_email: typeof taskRow.source_email === 'string' ? taskRow.source_email : null,
          context_criteria_needs_redraft: taskRow.context_criteria_needs_redraft === true,
          project_id: typeof taskRow.project_id === 'string' ? taskRow.project_id : null
        }, mailRows.get(taskRow.id as string), waitingTasks.has(taskRow.id as string), options.outbound === true);
        const title = text(taskRow.title).replace(/\s+/g, ' ').trim() || 'Untitled task';
        const recipient = typeof taskRow.source_email === 'string' && isEmail(taskRow.source_email.trim().toLowerCase())
          ? taskRow.source_email.trim().toLowerCase() : null;
        const subject = recipient
          ? (taskRow.inbound_message_id && !/^re:/i.test(title) ? `Re: ${title}` : title).slice(0, 160)
          : null;
        task = {
          id: taskRow.id as string,
          title,
          agent: team[taskRow.agent as Agent]?.name ?? 'Studio',
          draft: info.draft,
          approve: info.approve,
          canEdit: info.canEdit,
          to: recipient,
          subject,
          note: info.note
        };
      }
      const docRow = typeof row.document_id === 'string' ? docRows.get(row.document_id) : undefined;
      const revisionRow = typeof row.document_id === 'string' ? revisionRows.get(row.document_id) : undefined;
      if (docRow && revisionRow) {
        const kind = text(docRow.kind);
        document = {
          id: docRow.id as string,
          title: text(docRow.title) || 'Untitled document',
          kind: documentKinds[kind as keyof typeof documentKinds] ?? (kind || 'Document'),
          revision: Number(revisionRow.revision) || 1,
          changeNote: text(revisionRow.change_note),
          body: text(revisionRow.body),
          canEdit: true,
          note: null
        };
      }
      if (!task && !document && !choices.length) continue;
      byReply.set(replyId, { replyId, state, resolution, task, document, choices });
    }
    return messages.map((message) => {
      const action = byReply.get(message.id);
      return action ? { ...message, action } : message;
    });
  } catch {
    return messages;
  }
}
