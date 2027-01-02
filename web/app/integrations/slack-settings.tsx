import { ArrowUpRight, MessageSquare } from 'lucide-react';
import { channelDef, isChannelSlug } from '../../lib/channels';
import { slackConfigured, slackListChannels, type SlackChannel } from '../../lib/slack';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { SettingsFields } from './settings-fields';
import { checkSlackConnection, createSlackChannels, linkSlackChannel, unlinkSlackChannel } from './slack-actions';

export interface SlackChannelRow {
  id: string;
  slug: string;
  name: string;
  kind: 'team' | 'agent';
  owner_only: boolean;
  slack_channel_id: string | null;
}

const notices: Record<string, { text: string; bad?: boolean }> = {
  connected: { text: 'Slack accepted the bot token. The workspace connection is ready.' },
  linked: { text: 'Slack channels are linked to the internal channels. New messages sync both ways.' },
  partial: { text: 'Some Slack channels were linked. Check the unlinked rows and try again, or link a channel ID by hand.' },
  invite: { text: 'The private Slack channel already exists, so invite the Desk bot to it first. In Slack, open the private channel, add the Desk bot, then select Create and link Slack channels again.', bad: true },
  'partial-invite': { text: 'Some Slack channels were linked. Invite the Desk bot to each existing private channel in Slack, then select Create and link Slack channels again.', bad: true },
  'private-scope': { text: 'Oscar’s channel is owner-only and needs a private Slack channel. Add the groups:write scope to the Slack app, or invite the Desk bot to the existing private #oscar channel, then link its channel ID by hand.', bad: true },
  failed: { text: 'Slack channels could not be created. Check that the app can manage channels and try again.', bad: true },
  saved: { text: 'Channel link saved.' },
  'invalid-channel': { text: 'Enter a Slack channel ID that starts with C or G, for example C0123456789.', bad: true },
  setup: { text: 'Save the Slack bot token and signing secret first, then deploy the settings.', bad: true },
  unavailable: { text: 'Slack could not complete the request. Check the token scopes and try again.', bad: true }
};

const scopes = ['chat:write', 'chat:write.customize', 'channels:read', 'channels:manage', 'channels:history', 'groups:read', 'groups:history', 'groups:write', 'im:history', 'im:read', 'mpim:history', 'mpim:read', 'files:read', 'users:read'];

export async function SlackSettings({ settings, channels, notice, unavailable, deskUrl }: {
  settings?: SettingsStatus; channels: SlackChannelRow[]; notice?: string; unavailable?: boolean; deskUrl?: string;
}) {
  const configured = slackConfigured();
  const current = notices[notice ?? ''];
  let workspace: SlackChannel[] | null = null;
  if (configured) {
    workspace = await slackListChannels().catch(() => null);
  }
  const eventUrl = `${(deskUrl || 'https://<desk-domain>').replace(/\/+$/, '')}/api/slack/events`;
  return <section className="panel integration slack-settings">
    <div className="integration-head"><MessageSquare size={21} strokeWidth={1.6} aria-hidden />
      <span className="status" data-status={configured ? 'done' : 'queued'}>{configured ? 'Configured' : 'Setup required'}</span>
    </div>
    <h2>Slack channels</h2>
    <p>Each internal channel can mirror to one Slack channel. Every agent posts with its own bot name and avatar, so Slack shows one bot per agent. Anyone in the workspace can send a direct message to the Desk bot. A group DM that includes the Desk bot, or a private channel that includes it, comes into the Studio team room. Agent replies go back to the same Slack channel, direct message or group DM. A new Slack message gets its reply at once; if that fails or runs out of time, the 12-minute worker finishes it and the Channels page shows the queued fallback. Images, documents and videos shared in Slack upload to the site storage and open from the channel. Long Slack text is cut at 8,000 characters with a note. Files the Desk cannot keep (unsupported types, external links, files over 25 MB, or files after the first five) get a note in the message. If a reply fails or a Slack send gives up, the Desk emails the owner once.</p>
    {current && <p className="notice" role={current.bad ? 'alert' : 'status'}>{current.text}</p>}
    {unavailable && <p role="alert">Channel links are unavailable. Apply the channels migration, then refresh.</p>}
    {configured ? <div className="project-buttons project-action">
      <form action={checkSlackConnection}><button className="button secondary">Check Slack connection</button></form>
      <form action={createSlackChannels}><button className="button">Create and link Slack channels</button></form>
    </div> : <p className="muted">Save the Slack settings below in Vercel and deploy them. The connection buttons appear here after the next deployment.</p>}

    <ul className="slack-channel-list">
      {channels.map((row) => {
        const name = isChannelSlug(row.slug) ? channelDef(row.slug).slackChannelName : row.slug;
        return <li key={row.id}>
          <div className="slack-channel-name">
            <strong>#{name}</strong>
            <small className="muted">{row.name}{row.kind === 'team' ? ' · Shared team room' : ' · Agent channel'}{row.owner_only ? ' · Owner only' : ''}</small>
          </div>
          {row.slack_channel_id ? <div className="slack-channel-link">
            <code>{row.slack_channel_id}</code>
            <form action={unlinkSlackChannel}>
              <input type="hidden" name="channel" value={row.id} />
              <button className="button secondary">Unlink</button>
            </form>
          </div> : <form action={linkSlackChannel} className="slack-channel-link">
            <input type="hidden" name="channel" value={row.id} />
            <label className="sr-only" htmlFor={`slack-${row.slug}`}>Slack channel ID for {row.name}</label>
            <input id={`slack-${row.slug}`} name="slack_channel" placeholder="C0123456789" pattern="[CG][A-Z0-9]{6,}" maxLength={40} required />
            <button className="button secondary">Link channel</button>
          </form>}
        </li>;
      })}
    </ul>
    <p className="muted">Private Slack channels stay hidden from the app until the Desk bot is invited. For a private channel, add the bot to it in Slack, then select Create and link Slack channels again or paste the channel ID. The bot creates Oscar’s owner-only channel as private when the app has the groups:write scope.</p>

    {configured && <details className="integration-settings" open={workspace === null}>
      <summary>Slack channels in the workspace</summary>
      {workspace && workspace.length ? <ul className="slack-workspace-channels">
        {workspace.map((channel) => <li key={channel.id}><code>{channel.id}</code> #{channel.name}{channel.isPrivate ? ' · Private' : ''}{channel.isMember ? '' : ' · Bot not invited yet'}</li>)}
      </ul> : <p className="muted">{workspace === null ? 'The Slack workspace channel list is unavailable. Check the token’s channels:read scope.' : 'The Slack workspace has no channels yet. Select Create and link Slack channels.'}</p>}
    </details>}

    <details className="integration-settings">
      <summary>Slack app setup</summary>
      <ol className="slack-setup-steps">
        <li>Create a Slack app in the Ownsupport workspace and add a bot. Bot token scopes: <code>{scopes.join(', ')}</code>. The groups:read and groups:write scopes let the bot see and create private channels; Oscar’s owner-only channel is private.</li>
        <li>Turn on Event Subscriptions and set the Request URL to <code>{eventUrl}</code>. Subscribe to <code>message.channels</code>, <code>message.groups</code>, <code>message.im</code> and <code>message.mpim</code>.</li>
        <li>In the Slack app, open App Home and turn on the Messages tab (Allow users to send Slash commands and messages from the messages tab) so people can send direct messages to the Desk bot. To bring in a group DM, add the Desk bot to that group DM in Slack.</li>
        <li>Install the app to the workspace. Paste the bot token and signing secret below. Add John’s Slack member ID so his posts show as John and Oscar’s owner-only channel accepts his posts. In Slack, open your profile, select More, then Copy member ID.</li>
        <li>Optional: to give an agent a separate Slack app, paste that agent’s bot token in its own field. Messages from that bot then use the agent’s own bot identity. Without a separate token, the shared Desk bot posts as the agent with its name and avatar.</li>
        <li>Save the settings in Vercel and deploy. Then select Create and link Slack channels. A channel named studio, michael, pam, meredith, oscar, nick, iris or angela is reused when it already exists.</li>
        <li>Invite the Desk bot to each linked channel. For a private channel, open it in Slack and add the bot as a member first; Slack then shows the channel to the app. Messages in Slack appear under Channels, and replies from the Desk appear in Slack.</li>
      </ol>
      <p><a className="text-link" href="https://api.slack.com/apps" target="_blank" rel="noreferrer">Slack app dashboard <ArrowUpRight size={13} aria-hidden /></a></p>
      <SettingsFields group="slack" settings={settings} title="Enter Slack settings" />
    </details>
  </section>;
}
