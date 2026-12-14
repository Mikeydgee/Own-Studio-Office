'use server';

import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { requireMember } from '../../lib/access';
import {
  chatBodyLimit, chatFileLimit, cleanChatFileName, chatExtension, isChatMedia, parseChatAttachments,
  type ChatMessage
} from '../../lib/chat';
import { fileBucket } from '../../lib/intake-files';
import { replyAsMichael } from '../../lib/michael-chat';
import { systemClient } from '../../lib/supabase';

export type SendChatResult = { ok: true; messages: ChatMessage[] } | { ok: false; error: string };
export type UploadTicket = { path: string; signedUrl: string; name: string } | { error: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A signed upload keeps large photos and videos out of the server action body. */
export async function prepareChatUpload(name: string, type: string, bytes: number): Promise<UploadTicket> {
  const { uid, owner } = await requireMember();
  if (!owner) return { error: 'The chat with Michael is for the studio owner.' };
  const clean = cleanChatFileName(name);
  if (!clean) return { error: 'Give the file a name and try again.' };
  if (!isChatMedia(type)) return { error: 'That file type is not allowed. Use an image, video, zip, PDF, Word, Excel, text or CSV file.' };
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return { error: 'The file is empty.' };
  if (bytes > chatFileLimit) return { error: 'Each file must be 25 MB or smaller.' };

  const path = `chat/${uid}/${randomUUID()}${chatExtension(type)}`;
  const { data, error } = await systemClient().storage.from(fileBucket).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) return { error: 'The file could not be prepared. Try again.' };
  return { path, signedUrl: data.signedUrl, name: clean };
}

export async function sendChatMessage(form: FormData): Promise<SendChatResult> {
  const { uid, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat with Michael is for the studio owner.' };

  const body = String(form.get('message') ?? '').trim();
  if (body.length > chatBodyLimit) return { ok: false, error: 'Keep the message under 4,000 characters.' };
  const files = parseChatAttachments(form.get('attachments'), `chat/${uid}`);
  if (!files.ok) return { ok: false, error: files.error };
  if (!body && !files.value.length) return { ok: false, error: 'Write a message or add a file.' };

  const db = systemClient();
  const { data: sent, error } = await db.from('studio_chat_messages').insert({
    author: 'owner', body, state: 'sent', attachments: files.value
  }).select('id,author,body,state,attachments,created_at').single();
  if (error || !sent) return { ok: false, error: 'The message could not be saved. Try again.' };

  const { data: thinking, error: replyError } = await db.from('studio_chat_messages').insert({
    author: 'michael', body: '', state: 'thinking', attachments: []
  }).select('id,author,body,state,attachments,created_at').single();
  if (replyError || !thinking) {
    await db.from('studio_chat_messages').delete().eq('id', sent.id);
    return { ok: false, error: 'Michael could not start a reply. Try again.' };
  }

  const replyId = thinking.id as string;
  after(() => replyAsMichael(replyId));
  return { ok: true, messages: [sent as ChatMessage, thinking as ChatMessage] };
}

export async function retryChatReply(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat with Michael is for the studio owner.' };
  if (!uuid.test(id)) return { ok: false, error: 'That reply could not be found.' };

  const { data, error } = await systemClient().from('studio_chat_messages').update({
    state: 'thinking', body: '', updated_at: new Date().toISOString()
  }).eq('id', id).eq('author', 'michael').eq('state', 'failed').select('id').maybeSingle();
  if (error || !data) return { ok: false, error: 'That reply could not be retried. Send a new message.' };
  after(() => replyAsMichael(id));
  return { ok: true };
}
