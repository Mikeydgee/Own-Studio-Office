'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { channelDef, isChannelSlug } from '../../lib/channels';
import { SlackApiError, slackAuthTest, slackChannelIdPattern, slackConfig, slackCreateChannel, slackListChannels } from '../../lib/slack';

function back(notice: string): never {
  redirect(`/integrations?slack=${notice}`);
}

async function owner() {
  const member = await requireMember();
  if (!member.owner) redirect('/?notice=denied');
  return member;
}

/** Check the saved bot token and return the Slack workspace name. */
export async function checkSlackConnection() {
  await owner();
  if (!slackConfig()) back('setup');
  try {
    const auth = await slackAuthTest();
    back(auth.teamId ? 'connected' : 'unavailable');
  } catch {
    back('unavailable');
  }
}

/**
 * Create one Slack channel per internal channel (or reuse the matching name)
 * and link it. Owner-only channels (Oscar) are created as private channels.
 * Slack hides an existing private channel until the bot is invited, so a
 * name clash is reported as a clear invite hint.
 */
export async function createSlackChannels() {
  const { db } = await owner();
  if (!slackConfig()) back('setup');
  const { data: channels, error } = await db.from('studio_channels')
    .select('id,slug,slack_channel_id').order('position');
  if (error || !channels?.length) back('unavailable');
  let existing;
  try {
    existing = await slackListChannels();
  } catch {
    back('unavailable');
  }
  let linked = 0;
  let failed = 0;
  let invite = 0;
  let privateScope = 0;
  for (const row of channels) {
    if (row.slack_channel_id || !isChannelSlug(row.slug)) continue;
    const def = channelDef(row.slug);
    const name = def.slackChannelName;
    let id = existing.find((channel) => channel.name.toLowerCase() === name)?.id ?? null;
    if (!id) {
      try {
        id = await slackCreateChannel(name, { private: def.ownerOnly });
      } catch (caught) {
        const code = caught instanceof SlackApiError ? caught.code : '';
        if (code === 'name_taken') invite += 1;
        else if (def.ownerOnly && code === 'missing_scope') privateScope += 1;
        else failed += 1;
        continue;
      }
    }
    const { data: saved, error: saveError } = await db.rpc('studio_set_channel_slack', { p_channel: row.id, p_slack: id });
    if (saveError || !saved) { failed += 1; continue; }
    linked += 1;
  }
  if (invite || privateScope) {
    if (linked) back('partial-invite');
    back(privateScope && !invite ? 'private-scope' : 'invite');
  }
  if (failed) back(linked ? 'partial' : 'failed');
  back(linked ? 'linked' : 'saved');
}

/** Link one internal channel to an existing Slack channel ID. */
export async function linkSlackChannel(form: FormData) {
  const { db } = await owner();
  const channel = form.get('channel');
  const rawSlack = form.get('slack_channel');
  const slackId = typeof rawSlack === 'string' ? rawSlack.trim() : '';
  if (typeof channel !== 'string' || !slackChannelIdPattern.test(slackId)) back('invalid-channel');
  const { data: saved, error } = await db.rpc('studio_set_channel_slack', { p_channel: channel, p_slack: slackId });
  if (error || !saved) back('unavailable');
  back('saved');
}

/** Stop mirroring one internal channel to Slack. Messages stay on the Desk. */
export async function unlinkSlackChannel(form: FormData) {
  const { db } = await owner();
  const channel = form.get('channel');
  if (typeof channel !== 'string') back('unavailable');
  const { data: saved, error } = await db.rpc('studio_set_channel_slack', { p_channel: channel, p_slack: null });
  if (error || !saved) back('unavailable');
  back('saved');
}
