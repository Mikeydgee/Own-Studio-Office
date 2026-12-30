import type { RobinClientEmailChange } from './robin-client-email-change.ts';
export type { RobinClientEmailChange } from './robin-client-email-change.ts';
import type { RobinIntakeSnapshot } from './robin-intake.ts';
export type { RobinIntakeSnapshot } from './robin-intake.ts';
import type { RobinChatAction } from './robin-chat-actions.ts';
export type { RobinChatAction } from './robin-chat-actions.ts';
import type { RobinChatRequest } from './robin-requests.ts';
export type { RobinChatRequest } from './robin-requests.ts';
import { isChatFollowUpKind, type ChatFollowUpKind } from './chat-followups.ts';
import { readChatSuggestions, type ChatSuggestion } from './chat-suggestions.ts';
import type { Agent } from './studio.ts';
import type { TaskDraft } from './task-create.ts';

export const chatBodyLimit = 4000;
export const chatFileCount = 4;
export const chatFileLimit = 25 * 1024 * 1024;

export type ChatAuthor = 'owner' | 'michael';
export type ChatState = 'thinking' | 'sent' | 'failed';

export interface ChatAttachment {
  name: string;
  type: string;
  bytes: number;
  path: string;
}

export interface ChatMessage {
  id: string;
  author: ChatAuthor;
  body: string;
  state: ChatState;
  attachments: ChatAttachment[];
  created_at: string;
  /** An important message that still needs the owner's input. */
  needs_input?: boolean;
  /** Robin Banks marked this message as an important follow-up. */
  followUpKind?: ChatFollowUpKind;
  /** Short next tasks that Robin Banks offered with this reply. */
  suggestions?: ChatSuggestion[];
  intake?: RobinIntakeSnapshot;
  clientEmailChange?: RobinClientEmailChange;
  /** A draft, document or choices waiting for the owner's decision. */
  action?: RobinChatAction;
  /** A routed task request, task question or intake form waiting for the owner. */
  request?: RobinChatRequest;
  projectId?: string;
  roomId?: string;
  /** The task this message came from, when an agent sent it. */
  task_id?: string | null;
}

/** The chat row as stored. The read time clears the wait for the owner's input. */
export interface ChatMessageRow {
  id: string;
  author: ChatAuthor;
  body: string;
  state: ChatState;
  attachments: ChatAttachment[];
  created_at: string;
  needs_input?: boolean | null;
  follow_up_kind?: string | null;
  suggestions?: unknown;
  owner_read_at?: string | null;
  studio_project_id?: string | null;
  context_room_id?: string | null;
  task_id?: string | null;
}

export const chatColumns = 'id,author,body,state,attachments,created_at,needs_input,follow_up_kind,suggestions,owner_read_at,task_id,studio_project_id,context_room_id';

/** One message in the shape the chat uses. Only an unread Robin Banks message needs input. */
export function chatMessage(row: ChatMessageRow): ChatMessage {
  const suggestions = row.author === 'michael' && row.state === 'sent' ? readChatSuggestions(row.suggestions) : [];
  return {
    id: row.id, author: row.author, body: row.body, state: row.state,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    created_at: row.created_at,
    needs_input: row.author === 'michael' && Boolean(row.needs_input) && !row.owner_read_at,
    ...(row.author === 'michael' && isChatFollowUpKind(row.follow_up_kind) ? { followUpKind: row.follow_up_kind } : {}),
    ...(suggestions.length ? { suggestions } : {}),
    task_id: row.task_id ?? null,
    ...(row.studio_project_id ? { projectId: row.studio_project_id } : {}),
    ...(row.context_room_id ? { roomId: row.context_room_id } : {})
  };
}

/** How many important messages are still waiting for the owner to see them. */
export const chatNeedsInput = (messages: Pick<ChatMessage, 'author' | 'needs_input'>[]) =>
  messages.filter((message) => message.author === 'michael' && message.needs_input).length;

const media = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/ogg',
  'application/pdf', 'application/zip', 'application/x-zip-compressed',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'text/csv', 'application/json'
]);

export const isChatMedia = (type: string) => media.has(type);

/** Keeps the stored extension from the type, never from the client's name. */
export function chatExtension(type: string) {
  const ext: Record<string, string> = {
    'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif',
    'image/avif': '.avif', 'image/heic': '.heic', 'image/heif': '.heif',
    'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/ogg': '.ogv',
    'application/pdf': '.pdf', 'application/zip': '.zip', 'application/x-zip-compressed': '.zip',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'text/plain': '.txt', 'text/csv': '.csv', 'application/json': '.json'
  };
  return ext[type] ?? '';
}

/** A chat message becomes the same task row a hand form makes. */
export function chatTaskDraft(body: string, files: ChatAttachment[], agent: Agent, source: string): TaskDraft | null {
  const text = body.trim();
  if (!text && !files.length) return null;
  const first = text.split('\n')[0].trim();
  const names = files.map((file) => file.name).join(', ');
  const title = (first || `Files from the chat: ${files[0]?.name ?? 'attachment'}`).slice(0, 160);
  const detail = [text, names ? `Files added in the chat: ${names}.` : '']
    .filter(Boolean).join('\n\n').slice(0, 8000);
  return { title, detail, lane: 'Studio', agent, source_ref: source };
}

/** The message id inside a chat task reference, or null for any other source. */
export function chatMessageFromTask(sourceRef: string | null | undefined) {
  const match = /^chat:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
    .exec((sourceRef ?? '').trim());
  return match ? match[1] : null;
}

/** The task screen opens the chat at the message the task came from. */
export function chatMessageHref(_taskId: string, messageId: string) {
  // Robin's conversation is its own page; Today and Work stay for studio work.
  return `/ask?chat=${encodeURIComponent(messageId)}`;
}

/** A search term is one line, trimmed, and at most 80 characters. */
export function chatSearchTerm(query: string) {
  return query.replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** The LIKE pattern for a term. A `%` or `_` that John types is a plain character. */
export function chatSearchPattern(query: string) {
  const term = chatSearchTerm(query);
  return term ? `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%` : '';
}

/** How many older messages one search reads. Newest match comes first. */
export const chatSearchLimit = 40;

export function cleanChatFileName(name: unknown) {
  if (typeof name !== 'string') return '';
  return name.replace(/[\p{Cc}\p{Cf}/\\]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 180);
}

export type AttachmentCheck =
  | { ok: true; value: ChatAttachment[] }
  | { ok: false; error: string };

/** Validate what the composer sends back. The path must stay in this owner's folder. */
export function parseChatAttachments(value: unknown, folder: string): AttachmentCheck {
  if (value === null || value === undefined || value === '') return { ok: true, value: [] };
  let raw: unknown;
  try {
    raw = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    return { ok: false, error: 'The file list could not be read. Add the files again.' };
  }
  if (!Array.isArray(raw)) return { ok: false, error: 'The file list could not be read. Add the files again.' };
  if (raw.length > chatFileCount) return { ok: false, error: `Add up to ${chatFileCount} files to one message.` };
  const out: ChatAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return { ok: false, error: 'A file is missing its details.' };
    const item = entry as Record<string, unknown>;
    const name = cleanChatFileName(item.name);
    const type = typeof item.type === 'string' ? item.type : '';
    const bytes = typeof item.bytes === 'number' ? item.bytes : 0;
    const path = typeof item.path === 'string' ? item.path : '';
    if (!name || !isChatMedia(type)) return { ok: false, error: 'A file type in the list is not allowed.' };
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > chatFileLimit) {
      return { ok: false, error: `Each file must be 25 MB or smaller.` };
    }
    if (!path.startsWith(`${folder}/`) || path.includes('..') || path.length > 200) {
      return { ok: false, error: 'A file path in the list is not allowed.' };
    }
    out.push({ name, type, bytes, path });
  }
  return { ok: true, value: out };
}
