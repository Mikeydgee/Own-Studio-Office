'use server';

import { randomUUID } from 'node:crypto';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { team, type Agent } from '../../lib/studio';
import { systemClient } from '../../lib/supabase';
import { readTeam } from '../../lib/team-server';
import { teamBodyLimit, teamOrderTitle, type TeamData } from '../../lib/team';

export type TeamPostResult = { ok: true; data: TeamData } | { ok: false; error: string };
export type TeamReadResult = { ok: true; readAt: string } | { ok: false; error: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An owner order goes to the room or to one agent. It always starts one task,
 * so the agent acts on it and writes its work back into the same thread.
 */
export async function sendTeamMessage(input: { body: string; to: string; threadId?: string | null }): Promise<TeamPostResult> {
  const { db, uid, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The Team room is for the studio owner.' };
  const body = String(input.body ?? '').trim();
  if (!body) return { ok: false, error: 'Write a message first.' };
  if (body.length > teamBodyLimit) return { ok: false, error: 'Keep the message under 4,000 characters.' };

  const to = input.to === 'all' || Object.hasOwn(team, input.to) ? input.to : '';
  if (!to) return { ok: false, error: 'Choose who the message is for.' };
  const target: Agent = to === 'all' ? 'michael' : to as Agent;

  const system = systemClient();
  let threadId: string = randomUUID();
  const replyThread = typeof input.threadId === 'string' && uuid.test(input.threadId) ? input.threadId : null;
  if (replyThread) {
    const { data: known } = await system.from('studio_team_messages')
      .select('thread_id').eq('thread_id', replyThread).limit(1).maybeSingle();
    if (!known) return { ok: false, error: 'That thread is no longer there. Refresh and try again.' };
    threadId = replyThread;
  }

  const title = teamOrderTitle(body);
  const orderId = randomUUID();
  const { data: task, error: taskError } = await system.from('studio_tasks').insert({
    title, detail: body, lane: 'Studio', agent: target, created_by: uid,
    source_ref: `team:${orderId}`, team_thread: threadId
  }).select('id').single();
  if (taskError || !task?.id) return { ok: false, error: 'The order could not be saved. Try again.' };
  const taskId = task.id as string;

  const { error: messageError } = await system.from('studio_team_messages').insert({
    id: orderId, task_id: taskId, thread_id: threadId, kind: 'order', from_actor: 'owner', to_actor: to,
    subject: title, body, facts: {}, source: 'owner', source_id: taskId
  });
  if (messageError) {
    await system.from('studio_tasks').delete().eq('id', taskId);
    return { ok: false, error: 'The message could not be saved. Try again.' };
  }

  startAgentWorkNow(taskId);
  const { data, error } = await readTeam(db);
  if (error) return { ok: true, data: { messages: [], tasks: {}, waiting: [], readAt: null, threads: [] } };
  return { ok: true, data };
}

/** Clear the unread badge when the owner is looking at the room. */
export async function markTeamRead(): Promise<TeamReadResult> {
  const { uid, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The Team room is for the studio owner.' };
  const readAt = new Date().toISOString();
  const { error } = await systemClient().from('studio_team_reads')
    .upsert({ user_id: uid, last_read_at: readAt }, { onConflict: 'user_id' });
  if (error) return { ok: false, error: 'The read mark could not be saved.' };
  return { ok: true, readAt };
}
