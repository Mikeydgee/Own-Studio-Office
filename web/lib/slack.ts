import 'server-only';
import { limitedBody } from './attachment-input.ts';
import { messageFileLimit, slackIdentity } from './channels.ts';
import { integrationSettings } from './integration-settings.ts';
import { team, type Agent } from './studio.ts';

export interface SlackConfig {
  botToken: string;
  signingSecret: string;
  ownerSlackId: string | null;
  agentTokens: Partial<Record<Agent, string>>;
}

/** Read the validated Slack settings from the environment. */
export function slackConfig(): SlackConfig | null {
  const value = (key: string) => {
    const field = integrationSettings.slack.find((item) => item.key === key);
    return field ? field.parse(process.env[key] ?? '') : null;
  };
  const botToken = value('STUDIO_SLACK_BOT_TOKEN');
  const signingSecret = value('STUDIO_SLACK_SIGNING_SECRET');
  if (!botToken || !signingSecret) return null;
  const agentTokens: Partial<Record<Agent, string>> = {};
  for (const agent of Object.keys(team) as Agent[]) {
    const token = value(`STUDIO_SLACK_BOT_TOKEN_${agent.toUpperCase()}`);
    if (token) agentTokens[agent] = token;
  }
  return { botToken, signingSecret, ownerSlackId: value('STUDIO_SLACK_OWNER_SLACK_ID'), agentTokens };
}

export const slackConfigured = () => slackConfig() !== null;

export const slackChannelIdPattern = /^[CG][A-Z0-9]{6,}$/;
// Channel, private channel, group DM (G or modern C prefix) and DM (D prefix) IDs.
export const slackConversationIdPattern = /^[CDG][A-Z0-9]{6,}$/;
export const slackTimestampPattern = /^\d{10,16}\.\d{1,9}$/;

export class SlackApiError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`Slack request failed: ${code}`);
    this.code = code;
  }
}

const apiOrigin = 'https://slack.com/api/';

async function slackCall<T extends { ok?: boolean; error?: string }>(method: string, token: string, options: { query?: Record<string, string>; body?: Record<string, unknown> } = {}): Promise<T> {
  const url = new URL(method, apiOrigin);
  if (options.query) url.search = new URLSearchParams(options.query).toString();
  const response = await fetch(url, {
    method: options.body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json; charset=utf-8' } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new SlackApiError(`http_${response.status}`);
  }
  const data = await response.json() as T;
  if (!data.ok) throw new SlackApiError(typeof data.error === 'string' ? data.error : 'unknown_error');
  return data;
}

function requireConfig(): SlackConfig {
  const config = slackConfig();
  if (!config) throw new SlackApiError('not_configured');
  return config;
}

export interface SlackAuth {
  team: string;
  teamId: string;
  user: string;
  userId: string;
  botId: string | null;
}

export async function slackAuthTest(token?: string): Promise<SlackAuth> {
  const config = requireConfig();
  const data = await slackCall<{ ok: true; team?: string; team_id?: string; user?: string; user_id?: string; bot_id?: string }>(
    'auth.test', token ?? config.botToken);
  return {
    team: data.team ?? '', teamId: data.team_id ?? '', user: data.user ?? '', userId: data.user_id ?? '', botId: data.bot_id ?? null
  };
}

export interface SlackChannel { id: string; name: string; isPrivate: boolean; isMember: boolean }

export async function slackListChannels(token?: string): Promise<SlackChannel[]> {
  const config = requireConfig();
  const channels: SlackChannel[] = [];
  let cursor = '';
  for (let page = 0; page < 10; page += 1) {
    const data = await slackCall<{
      ok: true; channels?: { id?: string; name?: string; is_private?: boolean; is_member?: boolean }[];
      response_metadata?: { next_cursor?: string };
    }>('conversations.list', token ?? config.botToken, {
      query: { types: 'public_channel,private_channel', exclude_archived: 'true', limit: '200', ...(cursor ? { cursor } : {}) }
    });
    for (const row of data.channels ?? []) {
      if (typeof row.id === 'string' && slackChannelIdPattern.test(row.id) && typeof row.name === 'string') {
        channels.push({ id: row.id, name: row.name, isPrivate: Boolean(row.is_private), isMember: Boolean(row.is_member) });
      }
    }
    cursor = data.response_metadata?.next_cursor ?? '';
    if (!cursor) break;
  }
  return channels;
}

/** Create a public channel, or a private one for an owner-only channel. Private creation needs groups:write. */
export async function slackCreateChannel(name: string, options: { private?: boolean } = {}, token?: string): Promise<string> {
  const config = requireConfig();
  const data = await slackCall<{ ok: true; channel?: { id?: string; name?: string } }>('conversations.create', token ?? config.botToken,
    { body: { name, is_private: Boolean(options.private) } });
  const id = data.channel?.id;
  if (!id || !slackChannelIdPattern.test(id)) throw new SlackApiError('invalid_channel');
  return id;
}

export async function slackPostMessage(input: { channel: string; text: string; agent?: Agent | null; threadTs?: string | null }): Promise<string> {
  const config = requireConfig();
  if (!slackConversationIdPattern.test(input.channel)) throw new SlackApiError('invalid_channel');
  if (!input.text.trim()) throw new SlackApiError('no_text');
  const dedicated = Boolean(input.agent && config.agentTokens[input.agent]);
  const token = dedicated && input.agent ? config.agentTokens[input.agent]! : config.botToken;
  const body: Record<string, unknown> = {
    channel: input.channel, text: input.text.slice(0, 9000), unfurl_links: false, unfurl_media: true
  };
  if (input.agent && !dedicated) {
    const identity = slackIdentity(input.agent);
    body.username = identity.username;
    body.icon_emoji = identity.icon;
  }
  if (input.threadTs && slackTimestampPattern.test(input.threadTs)) body.thread_ts = input.threadTs;
  const post = (payload: Record<string, unknown>, useToken: string) =>
    slackCall<{ ok: true; ts?: string }>('chat.postMessage', useToken, { body: payload });
  let data;
  try {
    data = await post(body, token);
  } catch (error) {
    // A bot without chat:write.customize still posts, but without the agent name.
    if (input.agent && !dedicated && error instanceof SlackApiError && error.code === 'missing_scope') {
      const plain = { ...body };
      delete plain.username;
      delete plain.icon_emoji;
      data = await post(plain, token);
    } else {
      throw error;
    }
  }
  if (!data.ts || !slackTimestampPattern.test(data.ts)) throw new SlackApiError('missing_ts');
  return data.ts;
}

function slackFileUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(url.hostname === 'files.slack.com' || url.hostname.endsWith('.slack.com'))) {
    throw new SlackApiError('invalid_file_url');
  }
  return url;
}

/** Download one Slack-hosted file with the bot token, capped at the channel file limit. */
export async function slackDownloadFile(value: string): Promise<Buffer> {
  const config = requireConfig();
  let url = slackFileUrl(value);
  for (let hop = 0; hop < 4; hop += 1) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${config.botToken}` }, cache: 'no-store', redirect: 'manual',
      signal: AbortSignal.timeout(15_000)
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw new SlackApiError('file_redirect');
      url = slackFileUrl(new URL(location, url).href);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new SlackApiError(`file_http_${response.status}`);
    }
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > messageFileLimit) {
      await response.body?.cancel().catch(() => undefined);
      throw new SlackApiError('file_too_large');
    }
    const content = await limitedBody(response.body, messageFileLimit);
    if (!content) throw new SlackApiError('file_too_large');
    return content;
  }
  throw new SlackApiError('file_redirect');
}

const userNames = new Map<string, { name: string | null; expires: number }>();

export async function slackUserName(userId: string): Promise<string | null> {
  if (!/^[UW][A-Z0-9]{4,}$/.test(userId)) return null;
  const cached = userNames.get(userId);
  if (cached && cached.expires > Date.now()) return cached.name;
  try {
    const data = await slackCall<{ ok: true; user?: { name?: string; real_name?: string; profile?: { display_name?: string; real_name?: string } } }>(
      'users.info', requireConfig().botToken, { query: { user: userId } });
    const name = (data.user?.profile?.display_name || data.user?.profile?.real_name || data.user?.real_name || data.user?.name || '').trim();
    const result = name ? name.slice(0, 80) : null;
    userNames.set(userId, { name: result, expires: Date.now() + 10 * 60_000 });
    return result;
  } catch {
    return null;
  }
}

const botUsers = new Map<string, { userId: string; expires: number }>();

/** Find which agent owns the bot that received a Slack event (one bot token per agent). */
export async function slackAgentForBotUser(botUserId: string): Promise<Agent | null> {
  if (!/^[UW][A-Z0-9]{4,}$/.test(botUserId)) return null;
  const config = requireConfig();
  for (const [agent, token] of Object.entries(config.agentTokens) as [Agent, string][]) {
    if (!token) continue;
    let identity = botUsers.get(agent);
    if (!identity || identity.expires < Date.now()) {
      try {
        const auth = await slackAuthTest(token);
        identity = { userId: auth.userId, expires: Date.now() + 10 * 60_000 };
        botUsers.set(agent, identity);
      } catch {
        continue;
      }
    }
    if (identity.userId === botUserId) return agent;
  }
  return null;
}
