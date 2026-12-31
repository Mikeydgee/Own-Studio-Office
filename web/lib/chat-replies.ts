import 'server-only';
import { chatReplyPrompt, parseChatReply, replyBodyLimit } from './channels.ts';
import { messageFileExcerpts } from './channel-files.ts';
import { modelConfigured } from './config.ts';
import { generateText, ModelBudgetReached } from './model.ts';
import { team, type Agent } from './studio.ts';
import { systemClient } from './supabase.ts';

interface ClaimedTurn {
  id: string;
  message_id: string;
  channel_id: string;
  agent: Agent;
  claim_token: string;
  attempts: number;
}

interface HistoryRow {
  author_kind: string;
  author_agent: Agent | null;
  author_name: string;
  body: string;
  source: string;
  created_at: string;
}

function authorLabel(row: HistoryRow) {
  if (row.author_kind === 'agent' && row.author_agent) return team[row.author_agent].name;
  if (row.author_kind === 'system') return 'Studio Desk';
  return row.author_name;
}

/**
 * Claim one queued channel reply, ask the agent's model for an answer with the
 * channel history, its open tasks and any document excerpts, then post the
 * reply. A valid handoff in the reply queues a task for the next agent.
 */
export async function replyToChatTurns() {
  if (!modelConfigured()) return false;
  const db = systemClient();
  const { data, error } = await db.rpc('studio_claim_chat_turn');
  if (error) throw new Error('Chat turn claim failed');
  const turn = (data as ClaimedTurn[] | null)?.[0];
  if (!turn) return false;

  let output: string;
  try {
    const { data: trigger, error: triggerError } = await db.from('studio_messages')
      .select('id,body,source,created_at').eq('id', turn.message_id).maybeSingle();
    if (triggerError || !trigger) throw new Error('Channel message unavailable');
    const [channelResult, historyResult, tasksResult, excerpts] = await Promise.all([
      db.from('studio_channels').select('slug,name,kind').eq('id', turn.channel_id).maybeSingle(),
      db.from('studio_messages').select('author_kind,author_agent,author_name,body,source,created_at')
        .eq('channel_id', turn.channel_id).lte('created_at', trigger.created_at)
        .order('created_at', { ascending: false }).limit(20),
      db.from('studio_tasks').select('title,status,due_at').eq('agent', turn.agent)
        .in('status', ['queued', 'running', 'review']).order('created_at', { ascending: false }).limit(8),
      messageFileExcerpts(turn.message_id)
    ]);
    if (channelResult.error || !channelResult.data) throw new Error('Channel unavailable');
    const channel = channelResult.data as { slug: string; name: string; kind: string };
    const messages = ((historyResult.data ?? []) as HistoryRow[]).slice().reverse().map((row) => ({
      from: authorLabel(row), via: row.source === 'slack' ? 'slack' : 'desk', at: row.created_at, text: row.body.slice(0, 1500)
    }));
    const openTasks = (tasksResult.data ?? []) as { title: string; status: string; due_at: string | null }[];
    output = await generateText(
      turn.id,
      chatReplyPrompt(turn.agent, channel.name),
      JSON.stringify({
        channel: channel.slug, channelKind: channel.kind, messages, openTasks: openTasks.map((task) => ({
          title: task.title, status: task.status, dueOn: task.due_at ? task.due_at.slice(0, 10) : null
        })), fileExcerpts: excerpts
      }),
      900
    );
  } catch (caught) {
    const budgetReached = caught instanceof ModelBudgetReached;
    const detail = caught instanceof Error ? caught.message.slice(0, 200) : 'The reply attempt failed.';
    const { error: retryError } = await db.rpc('studio_retry_chat_turn', {
      p_turn: turn.id, p_claim: turn.claim_token, p_error: detail, p_refund: budgetReached
    });
    if (retryError) throw new Error('Chat turn retry could not be recorded');
    if (budgetReached) return false;
    throw new Error('Chat reply attempt failed');
  }

  const parsed = parseChatReply(output, turn.agent);
  const body = (parsed?.reply || 'I could not prepare a reply this time. Please try again.').slice(0, replyBodyLimit);
  const { data: replyId, error: finishError } = await db.rpc('studio_finish_chat_turn', {
    p_turn: turn.id, p_claim: turn.claim_token, p_body: body
  });
  if (finishError || !replyId) throw new Error('Chat reply could not be recorded');

  if (parsed?.handoff) {
    const { error: handoffError } = await db.rpc('studio_chat_handoff', {
      p_from: turn.agent, p_to: parsed.handoff.to, p_subject: parsed.handoff.subject,
      p_message: parsed.handoff.message, p_payload: parsed.handoff.data, p_reason: parsed.handoff.reason
    });
    if (handoffError) console.error('Studio Desk chat handoff could not be queued');
  }
  return true;
}
