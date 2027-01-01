'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { recordApproval } from '../../lib/approval-memory';
import { sendApprovedMail } from '../../lib/approved-mail';
import {
  chatBodyLimit, chatColumns, chatFileLimit, chatMessage, cleanChatFileName, chatExtension,
  isChatMedia, parseChatAttachments, type ChatAttachment, type ChatMessage, type ChatMessageRow
} from '../../lib/chat';
import type { StudioDraft } from '../../lib/draft';
import { internalChatBody, isInternalTask } from '../../lib/internal-message';
import { createChatTask } from '../../lib/chat-task';
import { readChatMessage, readChatSearch } from '../../lib/chat-search';
import { outboundConfigured } from '../../lib/config';
import { undoMemory } from '../../lib/agent-memory';
import { markChatFollowUpsRead } from '../../lib/chat-followups';
import { mem0Settings } from '../../lib/mem0';
import { fileBucket } from '../../lib/intake-files';
import { deliverInternalMessage, replyAsMichael } from '../../lib/michael-chat';
import { team, lanes, type Agent, type Lane } from '../../lib/studio';
import { systemClient } from '../../lib/supabase';
import { robinIntakeApplyResult, robinIntakeFlag, parseRobinIntakeAnswers, type RobinIntakeAction, type RobinIntakeResult } from '../../lib/robin-intake';
import { robinTaskApprove } from '../../lib/robin-chat-actions';
import {
  collectRequestValues, composeQuestionAnswer, composeRequestDetail, createProjectRecordFromTask, createRobinRequestTask,
  parseRequestFields, robinRequestDetailLimit, taskSourceEmail
} from '../../lib/robin-requests';
import { isProjectRecordTask, projectRecordPlan } from '../../lib/task-project-facts';
import { readRobinActionMetadata, robinClientEmailChangeApplyResult, robinClientEmailChangeFlag, type RobinClientEmailChangeResult } from '../../lib/robin-client-email-change';
import { approveTaskEmail } from '../../lib/task-email-approval';
import { parseTaskAnswer, taskAnswerMax, waitingForFact } from '../../lib/task-questions';
import { studioProjectContextPilot } from '../../lib/studio-project-context';
import { chooseWorkContext, parseStoredWorkContext } from '../../lib/studio-work-context';
import { canUseWorkContext, loadWorkContextPicker, readOwnerWorkContext } from '../../lib/studio-work-context-server';

export type SendChatResult = { ok: true; messages: ChatMessage[] } | { ok: false; error: string };
export type ChatSearchResult = { ok: true; messages: ChatMessage[] } | { ok: false; error: string };
export type UploadTicket = { path: string; signedUrl: string; name: string } | { error: string };
export type RobinChatActionResult =
  | { ok: true; state: 'open' | 'later' | 'approved' | 'done'; resolution: string | null }
  | { ok: false; error: string };
export type RobinChatEditResult = { ok: true; text: string } | { ok: false; error: string };
export type RobinChatRequestResult =
  | { ok: true; state: 'open' | 'later' | 'submitted' | 'done'; resolution: string | null;
    taskId: string | null; clientId: string | null; projectId: string | null }
  | { ok: false; error: string };
export type RobinProjectPreviewResult =
  | { ok: true; preview: { title: string; projectType: string; clientName: string; clientCompany: string;
    location: string; description: string; factCount: number } }
  | { ok: false; error: string };

const robinRequestColumns = 'reply_id,kind,agent,title,detail,lane,fields,state,resolution,task_id,question_id,client_id,project_id';
const requestId = (value: unknown) => typeof value === 'string' && uuid.test(value) ? value : null;

async function saveRobinRequestSubmitted(replyId: string, ownerId: string, update: Record<string, unknown>) {
  const { error } = await systemClient().from('studio_robin_chat_requests')
    .update({ ...update, state: 'submitted', updated_at: new Date().toISOString() })
    .eq('reply_id', replyId).eq('owner_id', ownerId);
  if (error) console.error('Studio Desk chat request state could not be saved');
}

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

type ChatDb = Awaited<ReturnType<typeof requireMember>>['db'];

/** Approves the draft named by a card. The draft text and the checks come from the live task. */
async function approveChatTaskDraft(db: ChatDb, ownerId: string, taskId: string): Promise<{ state: 'approved' | 'done'; resolution: string } | { error: string }> {
  const { data: task, error } = await db.from('studio_tasks')
    .select('id,title,agent,status,draft_sections,source_email,inbound_message_id,approval_revision,context_criteria_needs_redraft,project_id')
    .eq('id', taskId).maybeSingle();
  if (error || !task) return { error: 'That task could not be found.' };
  if (task.status !== 'review') {
    return task.status === 'done'
      ? { state: 'done', resolution: 'This task is already complete.' }
      : { error: 'This task is no longer open for review. Open the task to check it.' };
  }
  const pause = await waitingForFact(db, String(task.id));
  if (pause.error) return { error: 'The task could not be checked. Try again.' };
  const info = robinTaskApprove({
    status: String(task.status), draft_sections: task.draft_sections, source_email: task.source_email,
    context_criteria_needs_redraft: task.context_criteria_needs_redraft === true,
    project_id: typeof task.project_id === 'string' ? task.project_id : null
  }, undefined, pause.waiting, outboundConfigured());
  if (info.approve === 'none') return { error: info.note || 'Open the task to check this draft.' };
  if (info.approve === 'email') {
    const recipient = String(task.source_email ?? '').trim().toLowerCase();
    const title = String(task.title ?? '').trim();
    const subject = (task.inbound_message_id && !/^re:/i.test(title) ? `Re: ${title}` : title).slice(0, 160);
    const outcome = await approveTaskEmail(db, {
      taskId: String(task.id), revision: String(task.approval_revision ?? ''), recipient, subject, body: info.draft
    });
    if (outcome === 'queued') {
      const label = (title || subject).slice(0, 160);
      const agent = typeof task.agent === 'string' && Object.hasOwn(team, task.agent) ? task.agent as Agent : 'michael';
      await recordApproval({
        ownerId, agent, area: 'document', subject: label, subjectId: String(task.id),
        body: `The owner approved the email draft "${label}" for sending.`
      });
      after(async () => {
        try { await sendApprovedMail(); } catch (sendError) {
          console.error('Studio Desk chat-approved email send failed', sendError);
        }
      });
      return { state: 'approved', resolution: `Approved and queued to send to ${recipient}.` };
    }
    if (outcome === 'duplicate') return { state: 'done', resolution: 'This email was already approved.' };
    if (outcome === 'stale') return { error: 'The draft changed since this card was made. Refresh the chat and check it again.' };
    if (outcome === 'blocked') return { error: 'This task is waiting for an answer. Open the task to answer it first.' };
    if (outcome === 'invalid') return { error: 'The recipient or message could not be checked. Open the task to approve it there.' };
    if (outcome === 'denied') return { error: 'Email sending is not set up in this workspace.' };
    return { error: 'The email could not be approved. Try again, or open the task.' };
  }
  // A draft with no client email and no project to hand on is simply closed.
  const { data: closed, error: closeError } = await db.rpc('studio_review_task', { task: task.id, transition: 'close' });
  if (closeError || closed !== true) return { error: 'The task could not be updated. Open the task to check it.' };
  return { state: 'done', resolution: 'Marked complete.' };
}

/** Approves the pending document revision named by a card. */
async function approveChatDocument(db: ChatDb, ownerId: string, documentId: string): Promise<{ state: 'approved' | 'done'; resolution: string } | { error: string }> {
  const { data: doc, error } = await db.from('studio_documents')
    .select('id,title,status,learning_project_id').eq('id', documentId).maybeSingle();
  if (error || !doc) return { error: 'That document could not be found.' };
  const { data: revision, error: revError } = await db.from('studio_document_revisions')
    .select('revision').eq('document_id', doc.id).eq('status', 'needs_review')
    .order('revision', { ascending: false }).limit(1).maybeSingle();
  if (revError) return { error: 'The document could not be checked. Try again.' };
  if (!revision) {
    return doc.status === 'approved'
      ? { state: 'done', resolution: 'This document is already approved.' }
      : { error: 'This document is no longer waiting for review. Open Knowledge to check it.' };
  }
  const { data: approved, error: reviewError } = await db.rpc('studio_review_document', {
    doc: doc.id, rev: Number(revision.revision), decision: 'approve', note: null
  });
  if (reviewError || approved !== true) {
    return { error: 'The document could not be approved. Open Knowledge to check it.' };
  }
  // Project lessons live in reviewed Knowledge only; approval does not put
  // project-derived text or a global approval hint in an agent's memory.
  if (!doc.learning_project_id) {
    const title = typeof doc.title === 'string' ? doc.title : 'A studio document';
    try {
      await recordApproval({
        ownerId, agent: 'iris', area: 'document', subject: title, subjectId: String(doc.id),
        body: `The owner approved "${title}" for general use.`
      });
    } catch {
      console.error('Studio Desk document approval memory could not be saved');
    }
  }
  return { state: 'approved', resolution: 'Document approved for general use.' };
}

/** Approves the draft or document on one card. The browser sends only the reply id. */
export async function approveRobinChatAction(replyId: string): Promise<RobinChatActionResult> {
  const { db, owner, uid } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can approve this.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId)) return { ok: false, error: 'This action could not be found.' };
  // Signed-in members cannot read owner_id. The row policy scopes the row to the owner.
  const { data: action, error } = await db.from('studio_robin_chat_actions')
    .select('reply_id,task_id,document_id,state,resolution').eq('reply_id', replyId).maybeSingle();
  if (error || !action) return { ok: false, error: 'This action could not be found.' };
  const current = action.state === 'later' || action.state === 'approved' || action.state === 'done' ? action.state : 'open';
  const prior = typeof action.resolution === 'string' ? action.resolution : null;
  if (current === 'approved' || current === 'done') return { ok: true, state: current, resolution: prior };
  let next: { state: 'approved' | 'done'; resolution: string };
  try {
    if (action.task_id) {
      const result = await approveChatTaskDraft(db, uid, String(action.task_id));
      if ('error' in result) return { ok: false, error: result.error };
      next = result;
    } else if (action.document_id) {
      const result = await approveChatDocument(db, uid, String(action.document_id));
      if ('error' in result) return { ok: false, error: result.error };
      next = result;
    } else {
      return { ok: false, error: 'This card has no draft or document to approve.' };
    }
  } catch {
    return { ok: false, error: 'The decision could not be completed. Try again, or open the task.' };
  }
  const { error: updateError } = await systemClient().from('studio_robin_chat_actions')
    .update({ state: next.state, resolution: next.resolution, updated_at: new Date().toISOString() })
    .eq('reply_id', replyId).eq('owner_id', uid);
  if (updateError) console.error('Studio Desk chat action card state could not be saved');
  return { ok: true, state: next.state, resolution: next.resolution };
}

/** Saves the owner's edited words into the draft or pending document revision on one card. */
export async function saveRobinChatActionEdit(replyId: string, text: string): Promise<RobinChatEditResult> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can edit this.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId) || typeof text !== 'string') {
    return { ok: false, error: 'The draft could not be saved.' };
  }
  const body = text.replace(/\r\n/g, '\n').trim();
  if (!body) return { ok: false, error: 'Write the draft before you save it.' };
  if (body.length > 20000) return { ok: false, error: 'Keep the text under 20,000 characters.' };
  const { data: action, error } = await db.from('studio_robin_chat_actions')
    .select('task_id,document_id,state').eq('reply_id', replyId).maybeSingle();
  if (error || !action) return { ok: false, error: 'This action could not be found.' };
  if (action.state === 'approved' || action.state === 'done') return { ok: false, error: 'This decision is already closed.' };
  if (action.task_id) {
    if (body.length > 10000) return { ok: false, error: 'Keep the draft under 10,000 characters.' };
    const { data } = await db.rpc('studio_robin_save_task_draft', { p_reply: replyId, p_body: body });
    if (data !== true) return { ok: false, error: 'The draft could not be saved. Refresh the chat and try again.' };
    return { ok: true, text: body };
  }
  if (action.document_id) {
    const { data } = await db.rpc('studio_robin_save_document_draft', { p_reply: replyId, p_body: body });
    if (data !== true) return { ok: false, error: 'The document text could not be saved. Refresh the chat and try again.' };
    return { ok: true, text: body };
  }
  return { ok: false, error: 'This card has no draft to edit.' };
}

/** Puts a card aside for later, or shows it again. A finished card stays finished. */
export async function setRobinChatActionLater(replyId: string, later: boolean): Promise<RobinChatActionResult> {
  const { db, owner, uid } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can change this.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId) || typeof later !== 'boolean') {
    return { ok: false, error: 'This action could not be found.' };
  }
  const { data: action, error } = await db.from('studio_robin_chat_actions')
    .select('state,resolution').eq('reply_id', replyId).maybeSingle();
  if (error || !action) return { ok: false, error: 'This action could not be found.' };
  const current = action.state === 'later' || action.state === 'approved' || action.state === 'done' ? action.state : 'open';
  const resolution = typeof action.resolution === 'string' ? action.resolution : null;
  if (current === 'approved' || current === 'done') return { ok: true, state: current, resolution };
  const state = later ? 'later' : 'open';
  const { error: updateError } = await systemClient().from('studio_robin_chat_actions')
    .update({ state, updated_at: new Date().toISOString() }).eq('reply_id', replyId).eq('owner_id', uid);
  if (updateError) return { ok: false, error: 'The card could not be updated. Try again.' };
  return { ok: true, state, resolution };
}

/**
 * Shows the project details that will be saved from a task's confirmed facts.
 * Nothing is written until the owner presses Confirm and create project.
 */
export async function previewRobinProjectRequest(replyId: string): Promise<RobinProjectPreviewResult> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can create this project record.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId)) return { ok: false, error: 'This next step could not be found.' };
  const { data, error } = await db.from('studio_robin_chat_requests')
    .select(robinRequestColumns).eq('reply_id', replyId).maybeSingle();
  if (error || !data) return { ok: false, error: 'This next step could not be found.' };
  const row = data as Record<string, unknown>;
  if (row.kind !== 'next') return { ok: false, error: 'This next step could not be found.' };
  if (row.state === 'submitted' || row.state === 'done') return { ok: false, error: 'This project record is already created.' };
  const taskId = requestId(row.task_id);
  if (!taskId) return { ok: false, error: 'This task could not be found. Open the task to check it.' };
  const { data: task, error: taskError } = await db.from('studio_tasks')
    .select('id,title,detail,status,project_id,confirmed_facts').eq('id', taskId).maybeSingle();
  if (taskError || !task) return { ok: false, error: 'This task could not be found. Open the task to check it.' };
  if (typeof task.project_id === 'string' && task.project_id) {
    return { ok: false, error: 'This task already has a project record. Open the task to see it.' };
  }
  if (task.status !== 'review') return { ok: false, error: 'This task is no longer open. Open the task to check it.' };
  if (!isProjectRecordTask({ title: String(task.title ?? ''), detail: String(task.detail ?? '') })) {
    return { ok: false, error: 'This task is not a project setup task, so no project record can be created.' };
  }
  const prefill = projectRecordPlan({
    id: taskId, title: String(task.title ?? ''), detail: String(task.detail ?? ''), confirmed_facts: task.confirmed_facts
  });
  if (!prefill) {
    return { ok: false, error: 'The confirmed facts do not give a project title and type yet. Use Edit details first.' };
  }
  return { ok: true, preview: {
    title: prefill.title, projectType: prefill.project_type, clientName: prefill.client_name,
    clientCompany: prefill.client_company, location: prefill.location, description: prefill.description, factCount: prefill.facts.length
  } };
}

/**
 * Sends the owner's typed answers for one request card. The card, its fields
 * and its target come from the live row. Only the typed values come from the
 * browser. A routed task starts at once; a task question answer continues the
 * work; an intake form saves the client and optional project through the
 * normal intake RPC.
 */
export async function submitRobinChatRequest(replyId: string, values: Record<string, string>): Promise<RobinChatRequestResult> {
  const { db, owner, uid } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can send this.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId) || !values || typeof values !== 'object' || Array.isArray(values)) {
    return { ok: false, error: 'This request could not be found.' };
  }
  const typed: Record<string, string> = {};
  for (const [key, value] of Object.entries(values).slice(0, 12)) {
    if (typeof value === 'string') typed[key] = value;
  }
  // Signed-in members cannot read owner_id. The row policy scopes the row to the owner.
  const { data, error } = await db.from('studio_robin_chat_requests')
    .select(robinRequestColumns).eq('reply_id', replyId).maybeSingle();
  if (error || !data) return { ok: false, error: 'This request could not be found.' };
  const row = data as Record<string, unknown>;
  const done = row.state === 'submitted' || row.state === 'done' ? row.state : null;
  const existingTask = requestId(row.task_id);
  const existingClient = requestId(row.client_id);
  const existingProject = requestId(row.project_id);
  const existingResolution = typeof row.resolution === 'string' && row.resolution.trim() ? row.resolution.trim() : null;
  if (done) {
    return { ok: true, state: done, resolution: existingResolution, taskId: existingTask, clientId: existingClient, projectId: existingProject };
  }
  const fields = parseRequestFields(row.fields);
  if (!fields) return { ok: false, error: 'This request could not be read. Ask Robin Banks for a new one.' };
  const collected = collectRequestValues(fields, typed);
  if (!collected.ok) return { ok: false, error: collected.error };
  const agent = typeof row.agent === 'string' && Object.hasOwn(team, row.agent) ? row.agent as Agent : null;
  try {
    if (row.kind === 'task') {
      if (!agent) return { ok: false, error: 'This request could not be read. Ask Robin Banks for a new one.' };
      const lane = typeof row.lane === 'string' && (lanes as readonly string[]).includes(row.lane) ? row.lane as Lane : 'Studio';
      const title = typeof row.title === 'string' ? row.title.replace(/\s+/g, ' ').trim() : '';
      const detail = composeRequestDetail(String(row.detail ?? title), fields, collected.values);
      if (detail.length > robinRequestDetailLimit) {
        return { ok: false, error: 'The answers are too long to save. Shorten them and try again.' };
      }
      const email = taskSourceEmail(title, detail, fields, collected.values);
      if (!email.ok) return { ok: false, error: email.error };
      const created = await createRobinRequestTask(db, { replyId, title, detail, lane, agent, sourceEmail: email.email });
      if (!created.ok) return { ok: false, error: 'The task could not be created. Try again.' };
      if (created.created) startAgentWorkNow(created.taskId);
      const resolution = `Sent to ${team[agent].name}. Open the task to follow the work.`;
      await saveRobinRequestSubmitted(replyId, uid, { task_id: created.taskId, resolution });
      return { ok: true, state: 'submitted', resolution, taskId: created.taskId, clientId: null, projectId: null };
    }
    if (row.kind === 'next') {
      const taskId = requestId(row.task_id);
      if (!taskId) return { ok: false, error: 'This task could not be found. Open the task to check it.' };
      const created = await createProjectRecordFromTask(systemClient(), { taskId, ownerId: uid, replyId });
      if (!created.ok) return { ok: false, error: created.error };
      const resolution = created.resolution;
      await saveRobinRequestSubmitted(replyId, uid, { task_id: taskId, project_id: created.projectId, resolution });
      return { ok: true, state: 'submitted', resolution, taskId, clientId: null, projectId: created.projectId };
    }
    if (row.kind === 'question') {
      if (!agent) return { ok: false, error: 'This request could not be read. Ask Robin Banks for a new one.' };
      const questionId = requestId(row.question_id);
      const taskId = requestId(row.task_id);
      if (!questionId || !taskId) return { ok: false, error: 'This question could not be found. Open the task to answer it.' };
      const answer = composeQuestionAnswer(fields, collected.values);
      if (!answer) return { ok: false, error: 'Write the answer before you send it.' };
      if (answer.length > taskAnswerMax) return { ok: false, error: 'Keep the answer under 4,000 characters.' };
      if (!parseTaskAnswer(answer)) return { ok: false, error: 'Check the answer for characters that cannot be saved.' };
      const name = team[agent].name;
      let resolution: string;
      // Continuing restarts the desk with the stored answer. A task with a project or
      // queued mail cannot continue, so the answer is saved and the task stays in review.
      const continued = await db.rpc('studio_answer_and_continue_task', { task: taskId, question: questionId, answer });
      if (!continued.error && continued.data === true) {
        startAgentWorkNow(taskId);
        resolution = `Answer saved. ${name} will continue the task.`;
      } else {
        const answered = await db.rpc('studio_answer_task_question', { question: questionId, answer });
        if (answered.error || answered.data !== true) {
          return { ok: false, error: 'The answer could not be saved. The task may have changed. Open the task to check.' };
        }
        resolution = `Answer saved. The task is back with ${name}.`;
      }
      await saveRobinRequestSubmitted(replyId, uid, { resolution });
      return { ok: true, state: 'submitted', resolution, taskId, clientId: null, projectId: null };
    }
    if (row.kind === 'intake') {
      if (!robinIntakeFlag(process.env.STUDIO_ROBIN_INTAKE_ENABLED)) {
        return { ok: false, error: 'Saving a new client from Robin’s chat is not available.' };
      }
      const answers = parseRobinIntakeAnswers(collected.values);
      if (!answers.ok) return { ok: false, error: answers.error };
      const draft = answers.draft;
      const { error: draftError } = await systemClient().from('studio_robin_intake_drafts')
        .insert({ reply_id: replyId, owner_id: uid, payload: draft });
      if (draftError && draftError.code !== '23505') return { ok: false, error: 'The details could not be saved. Try again.' };
      const clientResult = await db.rpc('studio_apply_robin_intake', { p_reply: replyId, p_action: 'client' }).maybeSingle();
      const savedClient = robinIntakeApplyResult('client', clientResult.data,
        clientResult.error ? clientResult.error.code || 'unavailable' : undefined);
      if (!savedClient.ok) return { ok: false, error: savedClient.error };
      let projectId: string | null = null;
      let resolution = 'Client saved.';
      if (draft.projectTitle && draft.projectType) {
        const projectResult = await db.rpc('studio_apply_robin_intake', { p_reply: replyId, p_action: 'project' }).maybeSingle();
        const savedProject = robinIntakeApplyResult('project', projectResult.data,
          projectResult.error ? projectResult.error.code || 'unavailable' : undefined);
        if (savedProject.ok) {
          projectId = savedProject.projectId;
          resolution = 'Client and project saved.';
        } else if (projectResult.error?.code === '23505') {
          resolution = 'Client saved. A project with that title already exists.';
        } else {
          return { ok: false, error: `The client was saved, but the project was not. ${savedProject.error} Press Save and submit again.` };
        }
      }
      await saveRobinRequestSubmitted(replyId, uid, { resolution, client_id: savedClient.clientId, project_id: projectId });
      return { ok: true, state: 'submitted', resolution, taskId: null, clientId: savedClient.clientId, projectId };
    }
    return { ok: false, error: 'This request could not be read. Ask Robin Banks for a new one.' };
  } catch {
    return { ok: false, error: 'The request could not be sent. Try again.' };
  }
}

/** Puts a request card aside for later, or shows it again. A sent card stays sent. */
export async function setRobinChatRequestLater(replyId: string, later: boolean): Promise<RobinChatRequestResult> {
  const { db, owner, uid } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the studio owner can change this.' };
  if (typeof replyId !== 'string' || !uuid.test(replyId) || typeof later !== 'boolean') {
    return { ok: false, error: 'This request could not be found.' };
  }
  // Signed-in members cannot read owner_id. The row policy scopes the row to the owner.
  const { data, error } = await db.from('studio_robin_chat_requests')
    .select('state,resolution,task_id,client_id,project_id').eq('reply_id', replyId).maybeSingle();
  if (error || !data) return { ok: false, error: 'This request could not be found.' };
  const taskId = requestId(data.task_id);
  const clientId = requestId(data.client_id);
  const projectId = requestId(data.project_id);
  const resolution = typeof data.resolution === 'string' ? data.resolution : null;
  if (data.state === 'submitted' || data.state === 'done') {
    return { ok: true, state: data.state, resolution, taskId, clientId, projectId };
  }
  const state = later ? 'later' : 'open';
  const { error: updateError } = await systemClient().from('studio_robin_chat_requests')
    .update({ state, updated_at: new Date().toISOString() }).eq('reply_id', replyId).eq('owner_id', uid);
  if (updateError) return { ok: false, error: 'The card could not be updated. Try again.' };
  return { ok: true, state, resolution, taskId, clientId, projectId };
}

/** Opens one message when a task links back to it. */
export async function loadChatMessage(id: string): Promise<{ ok: true; message: ChatMessage } | { ok: false; error: string }> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat with Robin Banks is for the studio owner.' };
  if (!uuid.test(id)) return { ok: false, error: 'That message could not be found.' };
  const found = await readChatMessage(db, id);
  if (found.error || !found.message) return { ok: false, error: 'That message could not be found.' };
  const [message] = await readRobinActionMetadata(db, [found.message], { outbound: outboundConfigured() });
  return { ok: true, message };
}

/** Finds older messages by text. The chat stays owner-only, like the rest of it. */
export async function searchChatMessages(query: string): Promise<ChatSearchResult> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'The chat search is for the studio owner.' };
  const found = await readChatSearch(db, typeof query === 'string' ? query.slice(0, 200) : '');
  if (found.error) return { ok: false, error: 'The chat could not be searched. Try again.' };
  const messages = await readRobinActionMetadata(db, found.messages, { outbound: outboundConfigured() });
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
