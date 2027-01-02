import 'server-only';
import { brandedMail } from './brand-mail.ts';
import { studioDeskOrigin, studioFromAddress } from './config.ts';
import { resendSendingToken } from './resend-sending.ts';
import { slackFailureAlertCopy, type SlackFailureNotice } from './slack-alert-copy.ts';
import { systemClient } from './supabase.ts';

interface FailedTurnRow {
  id: string;
  agent: string;
  channel_id: string;
  error: string | null;
}

interface FailedSendRow {
  id: string;
  channel_id: string;
  author_kind: string;
  author_agent: string | null;
  slack_error: string | null;
}

interface AlertEmail {
  subject: string;
  text: string;
  idempotencyKey: string;
}

type AlertDb = ReturnType<typeof systemClient>;

async function sendAlertEmail(message: AlertEmail): Promise<boolean> {
  const destination = (process.env.STUDIO_OWNER_NOTIFICATION_EMAIL ?? '').trim().toLowerCase();
  const bearer = await resendSendingToken();
  if (!bearer) throw new Error('Slack alert email is not configured');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${bearer}`,
      'content-type': 'application/json',
      'idempotency-key': message.idempotencyKey
    },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ from: studioFromAddress(), to: [destination], ...brandedMail(message.subject, message.text) })
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return false;
  }
  return true;
}

/**
 * Send one short owner email for failed reply turns and failed Slack sends,
 * then mark those rows so each failure alerts once. Returns the count of
 * failures included in the email. Rows stay unmarked when the email is not
 * accepted, so the next run tries again.
 */
export async function sendSlackFailureAlerts(deps: {
  db?: AlertDb;
  deliver?: (message: AlertEmail) => Promise<boolean>;
  origin?: string | null;
} = {}): Promise<number> {
  const db = deps.db ?? systemClient();
  const { data: turnData, error: turnError } = await db.from('studio_chat_turns')
    .select('id,agent,channel_id,error').eq('status', 'failed').is('alerted_at', null)
    .order('created_at').limit(20);
  if (turnError) throw new Error('Failed reply alerts could not be read');
  const { data: sendData, error: sendError } = await db.from('studio_messages')
    .select('id,channel_id,author_kind,author_agent,slack_error').eq('slack_sync', 'failed').is('slack_alerted_at', null)
    .order('created_at').limit(20);
  if (sendError) throw new Error('Failed Slack send alerts could not be read');
  const turns = (turnData ?? []) as FailedTurnRow[];
  const sends = (sendData ?? []) as FailedSendRow[];
  if (!turns.length && !sends.length) return 0;
  if (!deps.deliver) {
    const { ownerNotificationConfigured } = await import('./owner-notifications.ts');
    if (!ownerNotificationConfigured()) return 0;
  }

  const channelIds = [...new Set([...turns, ...sends].map((row) => row.channel_id))];
  const { data: channelData, error: channelError } = await db.from('studio_channels').select('id,slug').in('id', channelIds);
  if (channelError) throw new Error('Slack alert channels could not be read');
  const slugs = new Map(((channelData ?? []) as { id: string; slug: string }[]).map((row) => [row.id, row.slug]));
  const notices: SlackFailureNotice[] = [
    ...turns.map((row) => ({ kind: 'turn' as const, agent: row.agent, channel: slugs.get(row.channel_id), reason: row.error })),
    ...sends.map((row) => ({
      kind: 'send' as const, agent: row.author_agent, authorKind: row.author_kind,
      channel: slugs.get(row.channel_id), reason: row.slack_error
    }))
  ];
  const copy = slackFailureAlertCopy(notices, deps.origin === undefined ? studioDeskOrigin() : deps.origin);
  if (!copy) return 0;

  const firstId = turns[0]?.id ?? sends[0].id;
  const accepted = await (deps.deliver ?? sendAlertEmail)({
    subject: copy[0], text: copy[1], idempotencyKey: `studio-slack-alert/${firstId}`
  });
  if (!accepted) throw new Error('Slack failure alert email was not accepted');

  const now = new Date().toISOString();
  if (turns.length) {
    const { error } = await db.from('studio_chat_turns').update({ alerted_at: now })
      .in('id', turns.map((row) => row.id)).is('alerted_at', null);
    if (error) throw new Error('Failed reply alert results could not be saved');
  }
  if (sends.length) {
    const { error } = await db.from('studio_messages').update({ slack_alerted_at: now })
      .in('id', sends.map((row) => row.id)).is('slack_alerted_at', null);
    if (error) throw new Error('Failed Slack send alert results could not be saved');
  }
  return notices.length;
}
