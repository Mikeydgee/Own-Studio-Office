'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import {
  chatBodyLimit, chatColumns, chatFileLimit, chatMessage, cleanChatFileName, chatExtension,
  isChatMedia, parseChatAttachments, type ChatAttachment, type ChatMessage, type ChatMessageRow
} from '../../lib/chat';
import type { StudioDraft } from '../../lib/draft';
import { internalChatBody, isInternalTask } from '../../lib/internal-message';
import { createChatTask } from '../../lib/chat-task';
import { readChatMessage, readChatSearch } from '../../lib/chat-search';
import { undoMemory } from '../../lib/agent-memory';
import { markChatFollowUpsRead } from '../../lib/chat-followups';
import { mem0Settings } from '../../lib/mem0';
import { fileBucket } from '../../lib/intake-files';
import { deliverInternalMessage, replyAsMichael } from '../../lib/michael-chat';
import { team, type Agent } from '../../lib/studio';
import { systemClient } from '../../lib/supabase';
import { robinIntakeApplyResult, robinIntakeFlag, type RobinIntakeAction, type RobinIntakeResult } from '../../lib/robin-intake';
import { readRobinActionMetadata, robinClientEmailChangeApplyResult, robinClientEmailChangeFlag, type RobinClientEmailChangeResult } from '../../lib/robin-client-email-change';
import { studioProjectContextPilot } from '../../lib/studio-project-context';
import { chooseWorkContext, parseStoredWorkContext } from '../../lib/studio-work-context';
import { canUseWorkContext, loadWorkContextPicker, readOwnerWorkContext } from '../../lib/studio-work-context-server';

export type SendChatResult = { ok: true; messages: ChatMessage[] } | { ok: false; error: string };
export type ChatSearchResult = { ok: true; messages: ChatMessage[] } | { ok: false; error: string };
export type UploadTicket = { path: string; signedUrl: string; name: string } | { error: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A signed upload keeps large photos and videos out of the server action body. */
export async function prepareChatUpload(name: string, type: string, bytes: number): Promise<UploadTicket> {
  const { uid, owner } = await requireMember();
  if (!owner) return { error: 'The chat with Robin Banks is for the studio owner.' };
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
  const { db: memberDb, uid, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat with Robin Banks is for the studio owner.' };

  const body = String(form.get('message') ?? '').trim();
  if (body.length > chatBodyLimit) return { ok: false, error: 'Keep the message under 4,000 characters.' };
  const files = parseChatAttachments(form.get('attachments'), `chat/${uid}`);
  if (!files.ok) return { ok: false, error: files.error };
  if (!body && !files.value.length) return { ok: false, error: 'Write a message or add a file.' };
  const projectPilot = studioProjectContextPilot(process.env.STUDIO_PROJECT_CONTEXT_ENABLED);
  const selectedProject = form.has('studioProjectId') ? String(form.get('studioProjectId')) : undefined;
  const selectedRoom = form.has('studioRoomId') ? String(form.get('studioRoomId')) : undefined;
  const previous = projectPilot && selectedProject === undefined ? await readOwnerWorkContext(memberDb, uid) : null;
  if (previous?.error) return { ok: false, error: 'The current project could not be checked. Choose a project or General and try again.' };
  const selection = chooseWorkContext({
    text: projectPilot ? body : '', previous: previous?.context,
    ...(projectPilot ? { selectedProject, selectedRoom } : {})
  });
  if (!selection.ok) return { ok: false, error: selection.error };
  const scope = selection.scope;
  if (scope && !(await canUseWorkContext(memberDb, scope))) {
    return { ok: false, error: 'That project or room could not be opened. Check the selection and try again.' };
  }
  const scopeRow = { studio_project_id: scope?.projectId ?? null, context_room_id: scope?.roomId ?? null, owner_user_id: uid };

  const db = systemClient();
  const { data: sent, error } = await db.from('studio_chat_messages').insert({
    author: 'owner', body, state: 'sent', attachments: files.value, ...scopeRow
  }).select(chatColumns).single();
  if (error || !sent) return { ok: false, error: 'The message could not be saved. Try again.' };

  const { data: thinking, error: replyError } = await db.from('studio_chat_messages').insert({
    author: 'michael', body: '', state: 'thinking', attachments: [], reply_to_owner_id: sent.id, ...scopeRow
  }).select(chatColumns).single();
  if (replyError || !thinking) {
    await db.from('studio_chat_messages').delete().eq('id', sent.id);
    return { ok: false, error: 'Robin Banks could not start a reply. Try again.' };
  }

  const replyId = thinking.id as string;
  after(() => replyAsMichael(replyId, uid));
  return { ok: true, messages: [chatMessage(sent as ChatMessageRow), chatMessage(thinking as ChatMessageRow)] };
}

/** Clears the wait on important messages and live follow-ups when the owner can see the chat. */
export async function markChatRead(followUpIds: string[]): Promise<{ ok: boolean }> {
  const { owner } = await requireMember();
  if (!owner) return { ok: false };
  const db = systemClient();
  const [{ error }, followUpsRead] = await Promise.all([
    db.from('studio_chat_messages')
      .update({ owner_read_at: new Date().toISOString() })
      .eq('author', 'michael').eq('needs_input', true).is('owner_read_at', null),
    markChatFollowUpsRead(db, followUpIds)
  ]);
  return { ok: !error && followUpsRead };
}

/**
 * Sends an internal task message to the chat instead of drafting an email.
 * One chat message is kept per task, so a second press cannot send it twice.
 */
export async function sendTaskDraftToChat(taskId: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can send an internal message to the chat.' };
  if (!uuid.test(taskId)) return { ok: false, error: 'That task could not be found.' };
  const { data: task, error } = await db.from('studio_tasks')
    .select('id,agent,source_ref,source_email,draft_sections,result,context_criteria_needs_redraft').eq('id', taskId).maybeSingle();
  if (error || !task) return { ok: false, error: 'That task could not be found.' };
  if (!isInternalTask(task)) return { ok: false, error: 'Only an internal message goes to the chat.' };
  if (task.context_criteria_needs_redraft) return { ok: false, error: 'Re-draft after changing the task criteria.' };
  const sections = task.draft_sections && typeof task.draft_sections === 'object'
    ? task.draft_sections as StudioDraft : null;
  const body = internalChatBody(sections) || String(task.result ?? '').trim().slice(0, chatBodyLimit);
  if (!body) return { ok: false, error: 'This task has no message to send.' };
  const sent = await deliverInternalMessage(taskId, body);
  if (sent.error) return { ok: false, error: 'The message could not reach the chat. Try again.' };
  if (sections?.draft) {
    const { error: updateError } = await systemClient().from('studio_tasks')
      .update({ draft_sections: { ...sections, draft: '' } }).eq('id', taskId);
    if (updateError) console.error('Studio Desk internal message draft could not be cleared');
  }
  return { ok: true, message: sent.id ?? '' };
}

/** The task form calls this and returns to the task with a plain notice. */
export async function sendInternalMessageToChat(form: FormData): Promise<void> {
  const { owner } = await requireMember();
  const id = String(form.get('task') ?? '').trim();
  if (!uuid.test(id)) redirect('/?notice=invalid');
  if (!owner) redirect(`/?task=${id}&notice=denied#review`);
  const sent = await sendTaskDraftToChat(id);
  redirect(`/?task=${id}&notice=${sent.ok ? 'internal-sent' : 'failed'}#review`);
}

/** Turns one owner message into a normal task for the chosen agent. */
export async function createTaskFromChat(id: string, agent = 'michael'): Promise<{ ok: true; task: string } | { ok: false; error: string }> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can create a task from the chat.' };
  if (!uuid.test(id)) return { ok: false, error: 'That message could not be found.' };
  if (!Object.hasOwn(team, agent)) return { ok: false, error: 'Choose who should do this task.' };

  const { data: message, error } = await db.from('studio_chat_messages')
    .select('body,attachments,studio_project_id,context_room_id').eq('id', id).eq('author', 'owner').maybeSingle();
  if (error || !message) return { ok: false, error: 'That message could not be found.' };
  const files = Array.isArray(message.attachments) ? message.attachments as ChatAttachment[] : [];
  const result = await createChatTask(
    db, { id, body: String(message.body ?? ''), attachments: files,
      scope: parseStoredWorkContext(message.studio_project_id, message.context_room_id) }, agent as Agent
  );
  if (!result.ok) return result;
  if (result.created) startAgentWorkNow(result.task);
  return { ok: true, task: result.task };
}

/** A deliberate click applies a single stored intake proposal; no payload comes from the browser. */
export async function applyRobinIntake(replyId: string, action: RobinIntakeAction): Promise<RobinIntakeResult> {
  if (!robinIntakeFlag(process.env.STUDIO_ROBIN_INTAKE_ENABLED)) {
    return { ok: false, error: 'Saving intake from Robin’s chat is not available.' };
  }
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can save this draft.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId) || (action !== 'client' && action !== 'project')) {
    return { ok: false, error: 'This intake draft could not be found.' };
  }
  try {
    const { data, error } = await db.rpc('studio_apply_robin_intake', { p_reply: replyId, p_action: action }).maybeSingle();
    return robinIntakeApplyResult(action, data, error ? error.code || 'unavailable' : undefined);
  } catch {
    return robinIntakeApplyResult(action);
  }
}

/** Click-only approval of the exact stored inbox and Viewer grant snapshot. */
export async function applyRobinClientEmailChange(replyId: string): Promise<RobinClientEmailChangeResult> {
  if (!robinClientEmailChangeFlag(process.env.STUDIO_ROBIN_CLIENT_EMAIL_CHANGE_ENABLED)) {
    return { ok: false, error: 'Client email changes are not available in Robin chat.' };
  }
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can approve this change.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId)) {
    return { ok: false, error: 'This review could not be found. Ask Robin for a fresh preview.' };
  }
  try {
    const { data, error } = await db.rpc('studio_apply_robin_client_email_change', { p_reply: replyId }).maybeSingle();
    return robinClientEmailChangeApplyResult(data, error ? error.code || 'unavailable' : undefined);
  } catch {
    return robinClientEmailChangeApplyResult();
  }
}

/** Opens one message when a task links back to it. */
export async function loadChatMessage(id: string): Promise<{ ok: true; message: ChatMessage } | { ok: false; error: string }> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat with Robin Banks is for the studio owner.' };
  if (!uuid.test(id)) return { ok: false, error: 'That message could not be found.' };
  const found = await readChatMessage(db, id);
  if (found.error || !found.message) return { ok: false, error: 'That message could not be found.' };
  const [message] = await readRobinActionMetadata(db, [found.message]);
  return { ok: true, message };
}

/** Finds older messages by text. The chat stays owner-only, like the rest of it. */
export async function searchChatMessages(query: string): Promise<ChatSearchResult> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat search is for the studio owner.' };
  const found = await readChatSearch(db, typeof query === 'string' ? query.slice(0, 200) : '');
  if (found.error) return { ok: false, error: 'The chat could not be searched. Try again.' };
  const messages = await readRobinActionMetadata(db, found.messages);
  return { ok: true, messages };
}

export async function retryChatReply(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { uid, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat with Robin Banks is for the studio owner.' };
  if (!uuid.test(id)) return { ok: false, error: 'That reply could not be found.' };

  const { data, error } = await systemClient().from('studio_chat_messages').update({
    state: 'thinking', body: '', updated_at: new Date().toISOString()
  }).eq('id', id).eq('author', 'michael').eq('state', 'failed')
    .or(`owner_user_id.eq.${uid},owner_user_id.is.null`).select('id').maybeSingle();
  if (error || !data) return { ok: false, error: 'That reply could not be retried. Send a new message.' };
  after(() => replyAsMichael(id, uid));
  return { ok: true };
}

/** Clears the last Robin Banks reply and asks him again, keeping its place in the chat. */
export async function undoChatReply(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { uid, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat with Robin Banks is for the studio owner.' };
  if (!uuid.test(id)) return { ok: false, error: 'That reply could not be found.' };

  const db = systemClient();
  const { data: reply, error: replyError } = await db.from('studio_chat_messages')
    .select('id,author,state,task_id,owner_user_id').eq('id', id).maybeSingle();
  if (replyError || !reply) return { ok: false, error: 'That reply could not be found.' };
  if (reply.author !== 'michael' || reply.state !== 'sent' || reply.task_id
      || (reply.owner_user_id && reply.owner_user_id !== uid)) {
    return { ok: false, error: 'That reply cannot be undone.' };
  }

  const { data: newest, error: newestError } = await db.from('studio_chat_messages')
    .select('id').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (newestError) return { ok: false, error: 'The chat could not be checked. Try again.' };
  if (!newest || newest.id !== id) return { ok: false, error: 'Only the last reply from Robin Banks can be undone.' };

  // A save card is a record John may already have acted on, so it stays.
  const [intake, emailChange] = await Promise.all([
    db.from('studio_robin_intake_drafts').select('reply_id').eq('reply_id', id).limit(1).maybeSingle(),
    db.from('studio_robin_client_email_changes').select('reply_id').eq('reply_id', id).limit(1).maybeSingle()
  ]);
  if (intake.error || emailChange.error) return { ok: false, error: 'The reply could not be checked. Try again.' };
  if (intake.data || emailChange.data) {
    return { ok: false, error: 'This reply has a save card and cannot be undone.' };
  }

  // Reverse the removed reply's memory changes before Robin answers again.
  const settings = mem0Settings(process.env);
  const memory = await undoMemory(db, id, settings ? { settings } : {});
  if (memory.error) return { ok: false, error: 'That reply could not be undone. Try again.' };

  const { data: reset, error } = await db.from('studio_chat_messages').update({
    state: 'thinking', body: '', updated_at: new Date().toISOString(),
    needs_input: false, follow_up_kind: null, owner_read_at: null, suggestions: []
  }).eq('id', id).eq('author', 'michael').eq('state', 'sent')
    .or(`owner_user_id.eq.${uid},owner_user_id.is.null`).select('id').maybeSingle();
  if (error || !reset) return { ok: false, error: 'That reply could not be undone. Try again.' };
  after(() => replyAsMichael(id, uid));
  return { ok: true };
}

/** PERF-13: the chat loads its project and room picker when it first renders. */
export async function loadChatContextPicker(): Promise<{
  ok: boolean; picker?: import('../../lib/studio-work-context-server').WorkContextPicker;
}> {
  const { db, owner, uid } = await requireMember();
  if (!owner || !studioProjectContextPilot(process.env.STUDIO_PROJECT_CONTEXT_ENABLED)) return { ok: false };
  const picker = await loadWorkContextPicker(db, uid).catch(() => undefined);
  return picker ? { ok: true, picker } : { ok: false };
}
