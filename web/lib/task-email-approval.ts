import type { SupabaseClient } from '@supabase/supabase-js';
import { outboundConfigured, studioFromAddress } from './config.ts';
import { mailboxConfigFromEnv, mailboxesForAgent, senderIdentity } from './mailboxes.ts';
import { isEmail, type Agent } from './studio.ts';
import { waitingForFact } from './task-questions.ts';

export type TaskEmailOutcome = 'queued' | 'duplicate' | 'stale' | 'blocked' | 'invalid' | 'denied' | 'failed';
const outcomes = ['queued', 'duplicate', 'stale', 'blocked', 'invalid', 'denied'] as const;

export interface TaskEmailApprovalInput {
  taskId: string;
  revision: string;
  recipient: string;
  subject: string;
  body: string;
  /** A mailbox chosen by the owner. Empty means the task's own inbox, then the shared sender. */
  requestedMailbox?: string;
}

/**
 * The one owner-approved send path for review task mail. The caller has already
 * checked the owner session. The database rechecks the revision and the queue.
 */
export async function approveTaskEmail(db: Pick<SupabaseClient, 'from' | 'rpc'>, input: TaskEmailApprovalInput): Promise<TaskEmailOutcome> {
  if (!outboundConfigured()) return 'denied';
  const recipient = input.recipient.trim().toLowerCase();
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (!isEmail(recipient) || !subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject) ||
      !body || body.length > 10000) return 'invalid';
  const { data: task, error: taskError } = await db.from('studio_tasks')
    .select('agent,mailbox_id').eq('id', input.taskId).maybeSingle();
  if (taskError || !task) return 'invalid';
  // A task waiting on Robin Banks cannot send mail. The database blocks the state
  // change, so the send path must refuse before it queues an outbox row.
  const pause = await waitingForFact(db, input.taskId);
  if (pause.error) return 'failed';
  if (pause.waiting) return 'blocked';
  const configured = mailboxConfigFromEnv();
  const allowed = mailboxesForAgent(configured, task.agent as Agent);
  const requested = (input.requestedMailbox ?? '').trim();
  // Keep the shared Desk sender for work that did not arrive through an inbox.
  const mailbox = requested
    ? allowed.find((item) => item.id === requested) ?? null
    : allowed.find((item) => item.id === task.mailbox_id) ?? null;
  if (requested && !mailbox) return 'invalid';
  // A task received at an inbox must reply from an inbox this agent may use.
  // Falling back to the shared Desk sender would bypass the route permissions.
  if (task.mailbox_id && !mailbox) return 'invalid';
  const { data, error } = await db.rpc('studio_approve_review_email', {
    target: input.taskId, revision: input.revision, recipient, subject, body, mailbox: mailbox?.id ?? null,
    sender: mailbox ? senderIdentity(mailbox) : studioFromAddress()
  });
  if (error) return 'failed';
  const value = String(data ?? '');
  return (outcomes as readonly string[]).includes(value) ? value as TaskEmailOutcome : 'failed';
}
