'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access.ts';
import { removeChannelUploads, readChannelFiles, uploadChannelFiles, type ChannelFileMeta } from '../../lib/channel-files.ts';
import { messageBodyProblem } from '../../lib/channels.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const slugPattern = /^[a-z]{2,16}$/;

/** Post a channel message with optional images, documents or videos. */
export async function postChannelMessage(form: FormData) {
  const { db } = await requireMember();
  const rawSlug = form.get('slug');
  const slug = typeof rawSlug === 'string' && slugPattern.test(rawSlug) ? rawSlug : 'studio';
  const back: (notice: string) => never = (notice) => redirect(`/channels?channel=${slug}&notice=${notice}`);
  const rawChannel = form.get('channel');
  if (typeof rawChannel !== 'string' || !uuidPattern.test(rawChannel)) back('failed');
  // The session policy hides owner-only channels from staff.
  const { data: channel } = await db.from('studio_channels').select('id,slug').eq('id', rawChannel as string).maybeSingle();
  if (!channel) back('denied');
  const rawBody = form.get('body');
  if (typeof rawBody !== 'string') back('failed');
  const body = rawBody.trim();
  const bodyProblem = messageBodyProblem(body);
  if (bodyProblem) back(bodyProblem.includes('characters') ? 'invalid' : 'long');

  const { files, problem: fileProblem } = await readChannelFiles(form);
  if (fileProblem) back(fileProblem);
  if (!body && !files.length) back('empty');

  const channelId = (channel as { id: string }).id;
  const safeSlug = typeof (channel as { slug?: unknown }).slug === 'string' ? (channel as { slug: string }).slug : slug;
  let uploaded: ChannelFileMeta[] = [];
  if (files.length) {
    try {
      uploaded = await uploadChannelFiles(channelId, files);
    } catch {
      back('upload');
    }
  }
  const { data: messageId, error } = await db.rpc('studio_post_message', {
    p_channel: channelId, p_body: body, p_files: uploaded
  });
  if (error || !messageId) {
    await removeChannelUploads(uploaded.map((file) => file.path));
    back('failed');
  }
  revalidatePath('/channels');
  redirect(`/channels?channel=${safeSlug}&notice=sent`);
}
