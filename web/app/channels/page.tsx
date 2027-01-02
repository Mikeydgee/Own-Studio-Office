import { requireMember } from '../../lib/access';
import { studioSupabaseSettings } from '../../lib/config';
import { isChannelSlug } from '../../lib/channels';
import { RefreshWorkspace } from '../refresh-workspace';
import { Shell } from '../shell';
import { ChannelsView, type ChannelRow, type ChannelMessageRow, type ChannelFileRow, type ChannelTurnRow } from './view';

export const dynamic = 'force-dynamic';

export default async function Channels({ searchParams }: { searchParams: Promise<{ channel?: string; notice?: string }> }) {
  const { db, owner } = await requireMember();
  const { channel: requested, notice } = await searchParams;

  const { data: channelData, error: channelError } = await db.from('studio_channels')
    .select('id,slug,name,kind,agent,owner_only,slack_channel_id,position').order('position');
  const channels = ((channelData ?? []) as ChannelRow[]).filter((row) => isChannelSlug(row.slug));
  const selected = channels.find((row) => row.slug === requested)
    ?? channels.find((row) => row.slug === 'studio') ?? channels[0];

  if (!selected) {
    return <Shell active="channels" owner={owner}>
      <header className="page-heading"><div><p className="eyebrow">Team chat</p><h1>Channels<span className="period">.</span></h1>
        <p>Internal channels connect the studio team with the agents.</p></div></header>
      <p className="notice" role="alert">{channelError ? 'Channels could not be loaded. Apply the channels migration and refresh.' : 'No channel is available for this account.'}</p>
    </Shell>;
  }

  const [{ data: messageData, error: messageError }, { data: turnData }] = await Promise.all([
    db.from('studio_messages')
      .select('id,channel_id,author_kind,author_agent,author_name,body,source,created_at,reply_to,handoff_id,task_id,slack_sync,slack_attempts')
      .eq('channel_id', selected.id).order('created_at', { ascending: false }).limit(80),
    db.from('studio_chat_turns').select('message_id,agent,status,attempts,created_at').eq('channel_id', selected.id)
      .in('status', ['queued', 'running', 'failed']).order('created_at', { ascending: false }).limit(400)
  ]);
  const messages = ((messageData ?? []) as ChannelMessageRow[]).slice().reverse();
  const messageIds = messages.map((message) => message.id);
  const { data: fileData } = messageIds.length
    ? await db.from('studio_files').select('id,message_id,name,media_type,bytes').in('message_id', messageIds).order('name')
    : { data: [] };
  const files: Record<string, ChannelFileRow[]> = {};
  for (const file of (fileData ?? []) as ChannelFileRow[]) {
    if (!file.message_id) continue;
    (files[file.message_id] ??= []).push(file);
  }
  const turns = (turnData ?? []) as ChannelTurnRow[];
  const turnsByMessage: Record<string, ChannelTurnRow[]> = {};
  for (const turn of turns) (turnsByMessage[turn.message_id] ??= []).push(turn);
  const activeTurns = turns.filter((turn) => turn.status === 'queued' || turn.status === 'running');
  const pending = [...new Set(activeTurns.map((turn) => turn.agent))];
  // The browser needs only the public storage address and publishable key for direct uploads.
  const { url: supabaseUrl, publishableKey } = studioSupabaseSettings();

  return <Shell active="channels" owner={owner}>
    <RefreshWorkspace interval={pending.length ? 5000 : 20_000} />
    <ChannelsView channels={channels} selected={selected} messages={messages} files={files}
      turns={turnsByMessage} activeTurns={activeTurns} pending={pending} notice={notice}
      unavailable={Boolean(channelError || messageError)} owner={owner}
      supabaseUrl={supabaseUrl} publishableKey={publishableKey} />
  </Shell>;
}
