import Link from 'next/link';
import { ArrowUpRight, FileText, Hash, Paperclip, Users } from 'lucide-react';
import { mediaKind, messageAuthorLabel, messageFileCount, messageMediaTypes, type ChannelSlug } from '../../lib/channels';
import { team, type Agent } from '../../lib/studio';
import { postChannelMessage } from './actions';

export interface ChannelRow {
  id: string;
  slug: ChannelSlug;
  name: string;
  kind: 'team' | 'agent';
  agent: Agent | null;
  owner_only: boolean;
  slack_channel_id: string | null;
  position: number;
}

export interface ChannelMessageRow {
  id: string;
  channel_id: string;
  author_kind: 'member' | 'agent' | 'slack' | 'system';
  author_agent: Agent | null;
  author_name: string;
  body: string;
  source: 'desk' | 'slack';
  created_at: string;
  reply_to: string | null;
  handoff_id: string | null;
  task_id: string | null;
  slack_sync: string;
}

export interface ChannelFileRow {
  id: string;
  message_id: string | null;
  name: string;
  media_type: string;
  bytes: number;
}

const notices: Record<string, { text: string; bad?: boolean }> = {
  sent: { text: 'Message posted.' },
  empty: { text: 'Write a message or attach a file.', bad: true },
  invalid: { text: 'The message contains characters that are not allowed.', bad: true },
  long: { text: 'Keep the message to 8,000 characters or fewer.', bad: true },
  toomany: { text: `Attach up to ${messageFileCount} files to one message.`, bad: true },
  toolarge: { text: 'Each file must be 25 MB or smaller.', bad: true },
  badfile: { text: 'Use an image, document or video file: PNG, JPEG, WebP, GIF, PDF, Word, text, MP4, WebM or MOV.', bad: true },
  upload: { text: 'The files could not be uploaded. Try again.', bad: true },
  failed: { text: 'The message could not be saved. Try again.', bad: true },
  denied: { text: 'This channel is not available for your account.', bad: true }
};

const timestamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
const fileSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
const fileAccept = messageMediaTypes.join(',');

function authorRole(message: ChannelMessageRow) {
  if (message.author_kind === 'agent' && message.author_agent) return team[message.author_agent].role;
  if (message.author_kind === 'slack') return 'Via Slack';
  if (message.author_kind === 'member') return 'Studio team';
  return 'Studio Desk';
}

export function ChannelsView({ channels, selected, messages, files, pending, notice, unavailable, owner }: {
  channels: ChannelRow[]; selected: ChannelRow; messages: ChannelMessageRow[]; files: Record<string, ChannelFileRow[]>;
  pending: Agent[]; notice?: string; unavailable?: boolean; owner: boolean;
}) {
  const current = notices[notice ?? ''];
  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Team chat</p>
        <h1>Channels<span className="period">.</span></h1>
        <p>One chat per agent and a shared studio room for John and the team. Each channel can mirror to Slack.</p>
      </div>
    </header>
    {unavailable && <p className="notice" role="alert">Messages could not be loaded. Apply the channels migration and refresh.</p>}
    {current && <p className="notice" role={current.bad ? 'alert' : 'status'}>{current.text}</p>}
    <div className="channels-layout">
      <nav className="panel channel-list" aria-label="Internal channels">
        {channels.map((row) => <Link key={row.id} href={`/channels?channel=${row.slug}`} aria-current={row.id === selected.id ? 'page' : undefined}>
          {row.kind === 'team' ? <Users size={17} aria-hidden /> : <span className="initial" aria-hidden>{(row.agent ? team[row.agent].name : row.name).slice(0, 1)}</span>}
          <span><strong>{row.name}</strong><small>{row.kind === 'team' ? 'Team room' : team[row.agent!].role}{row.owner_only ? ' · Owner only' : ''}</small></span>
          <span className="channel-slack-mark" data-linked={Boolean(row.slack_channel_id)} title={row.slack_channel_id ? `Slack ${row.slack_channel_id}` : 'Not linked to Slack'}>Slack</span>
        </Link>)}
      </nav>
      <section className="panel channel-room" aria-label={`${selected.name} channel`}>
        <div className="channel-room-head">
          <div>
            <p className="eyebrow">{selected.kind === 'team' ? 'Shared room' : `${team[selected.agent!].name} · ${team[selected.agent!].role}`}</p>
            <h2><Hash size={22} aria-hidden /> {selected.name}</h2>
            <p className="muted">{selected.kind === 'team'
              ? 'Mention an agent, for example @pam, to ask that agent. Michael answers when no agent is named. Oscar stays in his owner-only channel.'
              : `${team[selected.agent!].name} reads this chat and replies here. Work can pass to another agent through a handoff.`}</p>
          </div>
          <span className="status" data-status={selected.slack_channel_id ? 'done' : undefined}>
            {selected.slack_channel_id ? `Slack ${selected.slack_channel_id}` : 'Desk only'}
          </span>
        </div>

        <ol className="channel-messages" aria-live="polite">
          {messages.map((message) => {
            const attached = files[message.id] ?? [];
            return <li key={message.id} className="channel-message" data-author={message.author_kind}>
              <div className="channel-avatar" aria-hidden>{messageAuthorLabel(message).slice(0, 1)}</div>
              <div className="channel-bubble">
                <div className="channel-meta">
                  <strong>{messageAuthorLabel(message)}</strong>
                  <span>{authorRole(message)}</span>
                  {message.source === 'slack' && <span className="channel-tag">Slack</span>}
                  {message.author_kind === 'agent' && message.slack_sync === 'sent' && <span className="channel-tag">Sent to Slack</span>}
                  {message.author_kind === 'agent' && message.slack_sync === 'failed' && <span className="channel-tag" data-bad="true">Slack failed</span>}
                  <time dateTime={message.created_at}>{timestamp.format(new Date(message.created_at))}</time>
                </div>
                {message.body && <p className="prose">{message.body}</p>}
                {attached.length > 0 && <ul className="channel-files">
                  {attached.map((file) => <li key={file.id}>
                    <Paperclip size={13} aria-hidden />
                    <a className="text-link" href={`/api/files/${file.id}`} target="_blank" rel="noreferrer">{file.name}</a>
                    <small className="muted">{mediaKind(file.media_type)} · {fileSize(file.bytes)}</small>
                  </li>)}
                </ul>}
                {message.task_id && message.handoff_id && <p className="channel-links">
                  <Link className="text-link" href={`/?task=${message.task_id}#review`}>Open the handoff task <ArrowUpRight size={12} aria-hidden /></Link>
                  {owner && <Link className="text-link" href="/handoffs">All handoffs</Link>}
                </p>}
              </div>
            </li>;
          })}
          {!messages.length && <li className="empty">
            {selected.kind === 'team'
              ? 'No messages yet. Ask the team something, or share a photo, document or video.'
              : `No messages yet. Start a chat with ${team[selected.agent!].name}.`}
          </li>}
        </ol>

        {pending.length > 0 && <p className="channel-pending" role="status">
          {pending.map((agent) => team[agent].name).join(' and ')} {pending.length === 1 ? 'is' : 'are'} preparing a reply…
        </p>}

        <form action={postChannelMessage} className="stack channel-composer" encType="multipart/form-data">
          <input type="hidden" name="channel" value={selected.id} />
          <input type="hidden" name="slug" value={selected.slug} />
          <label>Message {selected.kind === 'team' ? 'the studio team' : team[selected.agent!].name}
            <textarea name="body" rows={3} maxLength={8000} placeholder={selected.kind === 'team' ? 'Ask the team or mention an agent with @name…' : `Write to ${team[selected.agent!].name}…`} />
          </label>
          <label className="channel-file-input">
            <FileText size={15} aria-hidden /> Attach images, documents or videos
            <input type="file" name="files" multiple accept={fileAccept} />
            <small className="muted">Up to {messageFileCount} files, 25 MB each. Files upload to the site storage and open from this chat.</small>
          </label>
          <button className="button">Send message</button>
        </form>
      </section>
    </div>
  </>;
}
