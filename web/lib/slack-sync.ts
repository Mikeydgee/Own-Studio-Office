import 'server-only';
import { slackMessageText } from './channels.ts';
import { slackConfig, slackPostMessage } from './slack.ts';
import type { Agent } from './studio.ts';
import { systemClient } from './supabase.ts';

interface ClaimedMessage {
  id: string;
  channel_id: string;
  author_kind: string;
  author_agent: Agent | null;
  body: string;
  slack_channel_id: string | null;
  slack_thread_ts: string | null;
  slack_claim_token: string;
}

/**
 * Send one queued Desk message to Slack. A reply to a Slack message goes back
 * to that conversation (channel, direct message or group DM); other messages
 * go to the channel's linked Slack channel. Agent messages use the agent's own
 * bot identity. A failed send is recorded on the message and retried on a
 * later run until the attempt limit.
 */
export async function postPendingSlackMessages() {
  if (!slackConfig()) return false;
  const db = systemClient();
  const { data, error } = await db.rpc('studio_claim_slack_message');
  if (error) throw new Error('Slack message claim failed');
  const message = (data as ClaimedMessage[] | null)?.[0];
  if (!message) return false;

  let ok = false;
  let ts: string | null = null;
  let failure = '';
  try {
    const [{ data: channel, error: channelError }, files] = await Promise.all([
      db.from('studio_channels').select('slack_channel_id').eq('id', message.channel_id).maybeSingle(),
      db.from('studio_files').select('name').eq('message_id', message.id).order('name').limit(5)
    ]);
    const destination = message.slack_channel_id ?? channel?.slack_channel_id ?? null;
    if (channelError || !destination) throw new Error('The channel is not linked to Slack.');
    const text = slackMessageText(message.body, (files.data ?? []) as { name: string }[]);
    ts = await slackPostMessage({
      channel: destination, text,
      agent: message.author_kind === 'agent' ? message.author_agent : null,
      threadTs: message.slack_thread_ts
    });
    ok = true;
  } catch (caught) {
    failure = caught instanceof Error ? caught.message.slice(0, 300) : 'Slack delivery failed.';
  }
  const { error: finishError } = await db.rpc('studio_finish_slack_message', {
    p_message: message.id, p_claim: message.slack_claim_token, p_ok: ok, p_ts: ts, p_error: ok ? null : failure
  });
  if (finishError) throw new Error('Slack delivery result could not be recorded');
  return ok;
}
