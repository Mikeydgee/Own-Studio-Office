import { team, type Agent } from './studio.ts';

export interface SlackStatusMessage {
  author_kind: string;
  source?: string | null;
  slack_sync: string;
  slack_attempts?: number | null;
  created_at?: string | null;
}

export interface SlackTurnRow {
  status: string;
  attempts: number;
  created_at?: string | null;
}

export interface SlackMessageBadge {
  label: string;
  bad?: boolean;
  note: string;
}

const instantWindowMs = 60_000;
const waiting = (turn: SlackTurnRow, nowMs: number) => turn.attempts >= 1
  || Boolean(turn.created_at && nowMs - Date.parse(turn.created_at) >= instantWindowMs);

/** Visible Slack state for one channel message. Empty when the instant path is still working. */
export function slackMessageBadges(message: SlackStatusMessage, turns: SlackTurnRow[] = [], nowMs = Date.now()): SlackMessageBadge[] {
  if (message.author_kind === 'agent') {
    if (message.slack_sync === 'sent') return [{ label: 'Sent to Slack', note: 'Slack accepted this reply.' }];
    if (message.slack_sync === 'failed') {
      return [{ label: 'Slack failed', bad: true, note: 'Slack did not accept this reply after three attempts.' }];
    }
    if (message.slack_sync === 'queued' || message.slack_sync === 'sending') {
      if ((message.slack_attempts ?? 0) >= 1) {
        return [{ label: 'Backup worker will resend', note: 'An earlier Slack send did not finish. The 12-minute worker tries again.' }];
      }
      return [{ label: 'Sending to Slack…', note: 'The reply is on its way to Slack.' }];
    }
    return [];
  }
  if (message.author_kind !== 'slack' || message.source !== 'slack') return [];
  if (turns.some((turn) => turn.status === 'failed')) {
    return [{ label: 'Reply failed', bad: true, note: 'An agent could not prepare a reply after three attempts.' }];
  }
  const active = turns.filter((turn) => turn.status === 'queued' || turn.status === 'running');
  if (active.length && active.some((turn) => waiting(turn, nowMs))) {
    return [{ label: 'Backup worker reply queued', note: 'The 12-minute worker will prepare the reply.' }];
  }
  return [];
}

/** Pending line for agents queued or running in the selected channel. */
export function pendingReplyCopy(agents: Agent[], turns: SlackTurnRow[], nowMs = Date.now()): string {
  if (!agents.length) return '';
  const names = agents.map((agent) => team[agent].name).join(' and ');
  const active = turns.filter((turn) => turn.status === 'queued' || turn.status === 'running');
  if (active.some((turn) => waiting(turn, nowMs))) {
    return `${names} — the backup worker will finish the reply within 12 minutes.`;
  }
  return `${names} ${agents.length === 1 ? 'is' : 'are'} preparing a reply…`;
}
