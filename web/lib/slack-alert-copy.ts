import { team, type Agent } from './studio.ts';

export interface SlackFailureNotice {
  kind: 'turn' | 'send';
  agent?: string | null;
  authorKind?: string | null;
  channel?: string | null;
  reason?: string | null;
}

const clean = (value: string | null | undefined) => (value ?? '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);

const agentName = (agent: string | null | undefined) =>
  agent && Object.hasOwn(team, agent) ? team[agent as Agent].name : 'An agent';

const channelName = (slug: string | null | undefined) => slug ? `#${clean(slug)}` : 'a channel';

/** Short owner alert email for failed reply turns and failed Slack sends. */
export function slackFailureAlertCopy(failures: SlackFailureNotice[], origin: string | null): readonly [string, string] | null {
  if (!failures.length) return null;
  const lines = failures.slice(0, 12).map((failure) => {
    const reason = clean(failure.reason);
    const detail = reason ? ` Last error: ${reason}.` : '';
    if (failure.kind === 'turn') {
      return `- ${agentName(failure.agent)} could not prepare a reply in ${channelName(failure.channel)}.${detail}`;
    }
    if (failure.authorKind === 'agent') {
      return `- ${agentName(failure.agent)}’s reply in ${channelName(failure.channel)} could not be sent to Slack.${detail}`;
    }
    return `- A Desk message in ${channelName(failure.channel)} could not be sent to Slack.${detail}`;
  });
  if (failures.length > 12) lines.push(`- And ${failures.length - 12} more.`);
  const total = failures.length;
  const subject = `Own. Studio Desk: ${total} failed ${total === 1 ? 'reply or Slack send' : 'replies or Slack sends'}`;
  const link = origin ? `\n\nOpen Channels: ${origin}/channels` : '';
  const text = `Hello John,\n\nStudio Desk could not finish this work:\n${lines.join('\n')}${link}\n\nOpen Channels to review the failed messages.`;
  return [subject, text] as const;
}
