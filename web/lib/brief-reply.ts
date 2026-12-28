import { bareAddress } from './mailboxes.ts';
import type { systemClient } from './supabase.ts';

/** The source ref that marks a project review opened from a client reply. */
export const clientReplyRef = 'Client reply';

type Db = ReturnType<typeof systemClient>;
type QueryError = { message?: string; code?: string } | null;
type SingleResult = { data: unknown; error: QueryError };

const uuidExact = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenExact = /^r-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const addressExact = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const subjectPrefix = /^(?:(?:re|fwd?|fw|aw|sv)\s*:\s*)+/i;
const replyWindowMs = 60 * 24 * 60 * 60 * 1000;
const outboxColumns = 'id,task_id,recipient,subject,status';

function cleanSubject(value: unknown) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
}

/** A subject with reply and forward prefixes removed, for direct-reply matching. */
export function replySubjectKey(value: unknown): string {
  return cleanSubject(value).replace(subjectPrefix, '').trim().slice(0, 160).toLowerCase();
}

/** Add the sent-email token to a mailbox address: team+r-<id>@ownsupport.co.uk. */
export function briefReplyAddress(address: unknown, outboxId: unknown): string | null {
  if (typeof address !== 'string' || typeof outboxId !== 'string' || !uuidExact.test(outboxId)) return null;
  const clean = bareAddress(address);
  if (!addressExact.test(clean)) return null;
  const at = clean.lastIndexOf('@');
  const token = `r-${outboxId.toLowerCase()}`;
  if (at < 1 || at + 1 + token.length > 64) return null;
  return `${clean.slice(0, at)}+${token}${clean.slice(at)}`;
}

/** Read the sent-email token back from an address that received a reply. */
export function replyTokenFromAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = bareAddress(value);
  const at = clean.lastIndexOf('@');
  if (at < 1 || clean.indexOf('@') !== at) return null;
  const local = clean.slice(0, at);
  const plus = local.indexOf('+');
  if (plus < 1) return null;
  const match = tokenExact.exec(local.slice(plus + 1));
  return match ? match[1].toLowerCase() : null;
}

export interface ReplyOutboxRow {
  id: string;
  task_id: string | null;
  recipient: string;
  subject: string;
  status: string;
}

export interface ReplyInput {
  recipients: string[];
  sender: string;
  subject: string;
}

function outboxRow(value: unknown): ReplyOutboxRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || typeof row.recipient !== 'string'
    || typeof row.subject !== 'string' || typeof row.status !== 'string') return null;
  return {
    id: row.id,
    task_id: typeof row.task_id === 'string' ? row.task_id : null,
    recipient: row.recipient,
    subject: row.subject,
    status: row.status
  };
}

/**
 * Pick the sent project email a direct reply answers. The Reply-To token names
 * one sent email exactly and must come from its recipient. Without a token,
 * the reply subject and sender must both match a recent sent email.
 */
export function chooseReplyOutbox<T extends ReplyOutboxRow>(
  rows: T[], input: ReplyInput
): { row: T; via: 'reply-address' | 'subject' } | null {
  const sender = bareAddress(input.sender);
  if (!addressExact.test(sender)) return null;
  const token = input.recipients.map(replyTokenFromAddress).find((value): value is string => Boolean(value));
  if (token) {
    const exact = rows.find((row) => row.id.toLowerCase() === token && row.status === 'sent'
      && row.task_id && bareAddress(row.recipient) === sender);
    if (exact) return { row: exact, via: 'reply-address' };
  }
  const key = replySubjectKey(input.subject);
  if (!key) return null;
  const threaded = rows.find((row) => row.status === 'sent' && row.task_id
    && bareAddress(row.recipient) === sender && replySubjectKey(row.subject) === key);
  return threaded ? { row: threaded, via: 'subject' } : null;
}

export interface BriefReplyMatch {
  outboxId: string;
  via: 'reply-address' | 'subject';
  taskId: string;
  projectId: string;
  projectTitle: string;
  projectVersion: number;
}

/** Find the active project review behind the sent email a direct reply answers. */
export async function findBriefReply(db: Db, input: ReplyInput): Promise<BriefReplyMatch | null> {
  const sender = bareAddress(input.sender);
  if (!addressExact.test(sender)) return null;
  let chosen: { row: ReplyOutboxRow; via: 'reply-address' | 'subject' } | null = null;
  const token = input.recipients.map(replyTokenFromAddress).find((value): value is string => Boolean(value));
  if (token) {
    const { data } = await db.from('studio_outbox').select(outboxColumns).eq('id', token).maybeSingle();
    const row = outboxRow(data);
    // A token names one sent email. A reply from another address does not use it.
    if (row) {
      chosen = chooseReplyOutbox([row], { ...input, sender });
      if (!chosen) return null;
    }
  }
  if (!chosen) {
    const since = new Date(Date.now() - replyWindowMs).toISOString();
    const { data } = await db.from('studio_outbox').select(outboxColumns)
      .eq('recipient', sender).eq('status', 'sent').not('task_id', 'is', null)
      .gte('sent_at', since).order('sent_at', { ascending: false }).limit(20);
    const rows = Array.isArray(data)
      ? data.map(outboxRow).filter((row): row is ReplyOutboxRow => Boolean(row))
      : [];
    chosen = chooseReplyOutbox(rows, { ...input, sender });
  }
  const taskId = chosen?.row.task_id;
  if (!chosen || !taskId) return null;
  const { data: taskData } = await db.from('studio_tasks')
    .select('id,lane,status,project_id,draft_sections').eq('id', taskId).maybeSingle();
  const task = taskData as Record<string, unknown> | null;
  if (!task || typeof task.id !== 'string' || typeof task.project_id !== 'string') return null;
  if (task.draft_sections || typeof task.status !== 'string'
    || !['review', 'failed', 'done'].includes(task.status)) return null;
  const { data: projectData } = await db.from('studio_projects')
    .select('id,title,version,signoff_status').eq('id', task.project_id).maybeSingle();
  const project = projectData as Record<string, unknown> | null;
  if (!project || project.signoff_status === 'signed'
    || typeof project.id !== 'string' || typeof project.version !== 'number') return null;
  return {
    outboxId: chosen.row.id,
    via: chosen.via,
    taskId: task.id,
    projectId: project.id,
    projectTitle: typeof project.title === 'string' ? project.title : '',
    projectVersion: project.version
  };
}

/** Reopen the matched project review for Holly Daze with the reply as its source. */
export function briefReplyPatch(match: BriefReplyMatch, input: {
  detail: string; sender: string; parent: string | null; references: string | null; mailboxId: string | null;
}) {
  return {
    title: `Review reply: ${match.projectTitle}`.trim().slice(0, 160),
    detail: input.detail.slice(0, 8000),
    agent: 'meredith',
    source_ref: clientReplyRef,
    source_email: bareAddress(input.sender),
    inbound_message_id: input.parent,
    inbound_references: input.references,
    ...(input.mailboxId ? { mailbox_id: input.mailboxId } : {}),
    project_version: match.projectVersion,
    result: null,
    draft_sections: null,
    status: 'queued',
    attempts: 0,
    claim_token: null,
    claimed_at: null,
    not_before: null,
    defer_reason: null,
    closed_by: null,
    closed_at: null,
    reopen_reason: null
  };
}

/** Put the matched review back in the queue. A review with an open question is not changed. */
export async function recordBriefReply(db: Db, match: BriefReplyMatch, patch: ReturnType<typeof briefReplyPatch>): Promise<boolean> {
  const { data, error } = await db.from('studio_tasks').update(patch).eq('id', match.taskId)
    .in('status', ['review', 'failed', 'done']).select('id').maybeSingle() as SingleResult;
  return !error && Boolean(data);
}
