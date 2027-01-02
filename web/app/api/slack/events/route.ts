import { after } from 'next/server';
import { limitedBody } from '../../../../lib/attachment-input.ts';
import { saveSlackFiles, type SlackFileRef } from '../../../../lib/channel-files.ts';
import { messageBodyLimit, replyAgentsFor, slackInboundBody, slackSignatureValid, slackToPlain, isChannelSlug, type ChannelSlug } from '../../../../lib/channels.ts';
import { slackAgentForBotUser, slackConfig, slackUserName, slackTimestampPattern, type SlackConfig } from '../../../../lib/slack.ts';
import { deliverSlackReplyNow } from '../../../../lib/slack-sync.ts';
import { systemClient } from '../../../../lib/supabase.ts';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const eventBodyLimit = 1024 * 1024;

interface SlackMessageEvent {
  type?: unknown; subtype?: unknown; bot_id?: unknown; hidden?: unknown;
  user?: unknown; channel?: unknown; channel_type?: unknown; text?: unknown;
  ts?: unknown; thread_ts?: unknown; files?: unknown;
}

interface SlackEnvelope {
  type?: unknown; challenge?: unknown;
  authorizations?: { user_id?: unknown; is_bot?: unknown }[];
  event?: SlackMessageEvent;
}

async function routeDestination(config: SlackConfig, envelope: SlackEnvelope, event: SlackMessageEvent) {
  const db = systemClient();
  const slackChannel = typeof event.channel === 'string' ? event.channel : '';
  const user = typeof event.user === 'string' ? event.user : '';
  if (!slackChannel || !user) return null;
  const isOwner = Boolean(config.ownerSlackId && user === config.ownerSlackId);
  if (event.channel_type === 'im') {
    // Any workspace member can send a direct message to a Desk bot. A DM to an
    // agent's own bot goes to that agent's channel; a DM to the shared bot goes
    // to the Studio team channel. Agent replies return to the same DM.
    const botUser = envelope.authorizations?.find((item) => item.is_bot === true)?.user_id
      ?? envelope.authorizations?.[0]?.user_id;
    const agent = typeof botUser === 'string' ? await slackAgentForBotUser(botUser).catch(() => null) : null;
    const slug: ChannelSlug = agent ?? 'studio';
    const { data } = await db.from('studio_channels').select('id,slug,kind,agent,owner_only')
      .eq('slug', slug).eq('kind', agent ? 'agent' : 'team').maybeSingle();
    if (!data) return null;
    const channel = data as { id: string; slug: ChannelSlug; kind: string; agent: string | null; owner_only: boolean };
    // Oscar's owner-only channel accepts only John's direct messages.
    if (channel.owner_only && !isOwner) return null;
    return { channel };
  }
  if (event.channel_type === 'mpim') {
    // A group DM that includes the Desk bot comes into the Studio team channel.
    // Agent replies return to that group DM.
    const { data } = await db.from('studio_channels').select('id,slug,kind,agent,owner_only')
      .eq('slug', 'studio').eq('kind', 'team').maybeSingle();
    return data ? { channel: data as { id: string; slug: ChannelSlug; kind: string; agent: string | null; owner_only: boolean } } : null;
  }
  if (event.channel_type !== 'channel' && event.channel_type !== 'group') return null;
  const { data } = await db.from('studio_channels').select('id,slug,kind,agent,owner_only')
    .eq('slack_channel_id', slackChannel).maybeSingle();
  if (!data) return null;
  const channel = data as { id: string; slug: string; kind: string; agent: string | null; owner_only: boolean };
  if (!isChannelSlug(channel.slug)) return null;
  // Oscar's finance channel accepts Slack messages only from John.
  if (channel.owner_only && !isOwner) return null;
  return { channel: { ...channel, slug: channel.slug } };
}

async function handleSlackEvent(config: SlackConfig, envelope: SlackEnvelope) {
  const event = envelope.event ?? {};
  if (event.type !== 'message') return;
  if (event.bot_id || event.hidden === true) return;
  if (event.subtype !== undefined && event.subtype !== 'file_share' && event.subtype !== 'thread_broadcast') return;
  const ts = typeof event.ts === 'string' && slackTimestampPattern.test(event.ts) ? event.ts : null;
  const user = typeof event.user === 'string' && /^[UW][A-Z0-9]{4,}$/.test(event.user) ? event.user : null;
  if (!ts || !user) return;
  const files = Array.isArray(event.files) ? event.files as SlackFileRef[] : [];
  const plain = slackToPlain(typeof event.text === 'string' ? event.text : '');
  if (!plain && !files.length) return;

  const destination = await routeDestination(config, envelope, event);
  if (!destination) return;
  const { channel } = destination;
  const db = systemClient();
  const display = await slackUserName(user).catch(() => null);
  const authorName = (display || (user === config.ownerSlackId ? 'John (Slack)' : 'Slack member')).slice(0, 80);
  const initialBody = plain.slice(0, messageBodyLimit);
  const { data: inserted, error } = await db.from('studio_messages').insert({
    channel_id: channel.id, author_kind: 'slack', author_slack_user: user, author_name: authorName,
    body: initialBody, source: 'slack', slack_channel_id: typeof event.channel === 'string' ? event.channel : null, slack_ts: ts, slack_sync: 'received'
  }).select('id').maybeSingle();
  if (error) {
    // Slack retries can repeat an event. The unique (channel, ts) index keeps one copy.
    if (error.code !== '23505') console.error('Studio Desk Slack message could not be stored');
    return;
  }
  if (!inserted) return;
  const messageId = (inserted as { id: string }).id;

  let unsaved: string[] = [];
  if (files.length) {
    const saved = await saveSlackFiles({ channelId: channel.id, messageId, files }).catch(() => null);
    unsaved = saved ? saved.unsaved : ['Some files could not be saved'];
  }
  // Long text is cut, and files the Desk cannot keep get a note in the message.
  const body = slackInboundBody(plain, unsaved);
  if (body !== initialBody) {
    const { error: bodyError } = await db.from('studio_messages').update({ body }).eq('id', messageId);
    if (bodyError) console.error('Studio Desk Slack message note could not be saved');
  }
  const agents = replyAgentsFor(channel.slug, body);
  if (agents.length) {
    const { error: turnError } = await db.from('studio_chat_turns').insert(
      agents.map((agent) => ({ message_id: messageId, channel_id: channel.id, agent }))
    );
    if (turnError && turnError.code !== '23505') console.error('Studio Desk Slack reply could not be queued');
    if (!turnError) {
      // Reply right away. Anything left queued or failed goes to the 12-minute worker.
      await deliverSlackReplyNow(messageId).catch(() => {
        console.error('Studio Desk could not send an instant Slack reply');
      });
    }
  }
}

export async function POST(request: Request) {
  const config = slackConfig();
  if (!config) return Response.json({ ok: false, error: 'not_configured' }, { status: 503 });
  const raw = await limitedBody(request.body, eventBodyLimit);
  if (!raw) return Response.json({ ok: false, error: 'body_too_large' }, { status: 413 });
  const body = raw.toString('utf8');
  if (!slackSignatureValid(config.signingSecret, request.headers.get('x-slack-request-timestamp'),
    request.headers.get('x-slack-signature'), body)) {
    return Response.json({ ok: false, error: 'invalid_signature' }, { status: 401 });
  }
  let envelope: SlackEnvelope;
  try {
    envelope = JSON.parse(body) as SlackEnvelope;
  } catch {
    return Response.json({ ok: false, error: 'invalid_json' }, { status: 400 });
  }
  if (envelope.type === 'url_verification') {
    return typeof envelope.challenge === 'string'
      ? Response.json({ challenge: envelope.challenge })
      : Response.json({ ok: false, error: 'invalid_challenge' }, { status: 400 });
  }
  if (envelope.type !== 'event_callback') return Response.json({ ok: true });
  // Slack expects an answer within three seconds. Store the event after replying.
  after(() => handleSlackEvent(config, envelope).catch(() => {
    console.error('Studio Desk could not process a Slack event');
  }));
  return Response.json({ ok: true });
}
