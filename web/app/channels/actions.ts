'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access.ts';
import {
  claimChannelUploads, createChannelUploadTickets, discardChannelUploads, removeChannelUploads
} from '../../lib/channel-files.ts';
import { messageBodyProblem, type ChannelUploadMeta, type ChannelUploadRequest } from '../../lib/channels.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function noticeForProblem(problem: string): string {
  if (problem === 'toomany') return 'toomany';
  if (problem === 'toolarge') return 'toolarge';
  if (problem === 'badfile') return 'badfile';
  return 'upload';
}

/** Sign one direct upload URL per file for a channel the signed-in member can see. */
export async function prepareChannelUploads(input: { channel?: unknown; files?: unknown }) {
  const { db } = await requireMember();
  if (typeof input.channel !== 'string' || !uuidPattern.test(input.channel)) return { ok: false, notice: 'denied' };
  const { data: channel } = await db.from('studio_channels').select('id').eq('id', input.channel).maybeSingle();
  if (!channel) return { ok: false, notice: 'denied' };
  try {
    const { tickets, problem } = await createChannelUploadTickets(
      (channel as { id: string }).id,
      (Array.isArray(input.files) ? input.files : []) as ChannelUploadRequest[]
    );
    if (problem) return { ok: false, notice: noticeForProblem(problem) };
    return { ok: true, notice: '', tickets };
  } catch {
    return { ok: false, notice: 'upload' };
  }
}

/** Post a channel message. Files were uploaded directly to storage and are checked here before saving. */
export async function postChannelMessage(form: FormData) {
  const { db } = await requireMember();
  const rawChannel = form.get('channel');
  if (typeof rawChannel !== 'string' || !uuidPattern.test(rawChannel)) return { ok: false, notice: 'failed' };
  // The session policy hides owner-only channels from staff.
  const { data: channel } = await db.from('studio_channels').select('id,slug').eq('id', rawChannel).maybeSingle();
  if (!channel) return { ok: false, notice: 'denied' };
  const channelId = (channel as { id: string }).id;
  const slug = (channel as { slug: string }).slug;

  const rawBody = form.get('body');
  if (rawBody !== null && typeof rawBody !== 'string') return { ok: false, notice: 'failed' };
  const body = (rawBody ?? '').trim();
  const bodyProblem = messageBodyProblem(body);
  if (bodyProblem) return { ok: false, notice: bodyProblem.includes('characters') ? 'invalid' : 'long' };

  let parsedUploads: unknown = [];
  const rawUploads = form.get('uploads');
  if (typeof rawUploads === 'string' && rawUploads.trim()) {
    try {
      parsedUploads = JSON.parse(rawUploads);
    } catch {
      return { ok: false, notice: 'failed' };
    }
  }
  const directFiles = Array.isArray(parsedUploads) && parsedUploads.length > 0;
  // A plain form post cannot carry large files. The composer uploads them directly instead.
  const formFiles = form.getAll('files').some((entry) =>
    typeof entry === 'object' && entry !== null && 'size' in entry && Number((entry as File).size) > 0);
  if (formFiles && !directFiles) return { ok: false, notice: 'upload' };

  let claimed: ChannelUploadMeta[] = [];
  if (directFiles) {
    try {
      claimed = await claimChannelUploads(channelId, parsedUploads);
    } catch {
      return { ok: false, notice: 'upload' };
    }
  }
  if (!body && !claimed.length) return { ok: false, notice: 'empty' };

  const { data: messageId, error } = await db.rpc('studio_post_message', {
    p_channel: channelId, p_body: body, p_files: claimed
  });
  if (error || !messageId) {
    await removeChannelUploads(claimed.map((file) => file.path));
    return { ok: false, notice: 'failed' };
  }
  revalidatePath('/channels');
  return { ok: true, notice: 'sent', slug };
}

/** Remove signed uploads that were cancelled or failed before the message was saved. */
export async function discardPreparedUploads(input: { channel?: unknown; paths?: unknown }) {
  const { db } = await requireMember();
  if (typeof input.channel !== 'string' || !uuidPattern.test(input.channel)) return { ok: false };
  const { data: channel } = await db.from('studio_channels').select('id').eq('id', input.channel).maybeSingle();
  if (!channel) return { ok: false };
  await discardChannelUploads((channel as { id: string }).id, input.paths).catch(() => undefined);
  return { ok: true };
}
