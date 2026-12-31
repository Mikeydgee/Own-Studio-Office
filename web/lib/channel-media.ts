// Client-safe channel file rules. The browser composer uses the same limits
// and media types as the server before it asks for a direct upload ticket.

export const messageFileLimit = 25 * 1024 * 1024;
export const messageFileCount = 5;

export const messageMediaTypes = [
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain',
  'video/mp4', 'video/webm', 'video/quicktime'
] as const;
export type MessageMediaType = typeof messageMediaTypes[number];

export function isMessageMediaType(value: unknown): value is MessageMediaType {
  return typeof value === 'string' && (messageMediaTypes as readonly string[]).includes(value);
}

export function mediaKind(media: string): 'image' | 'video' | 'document' {
  if (media.startsWith('image/')) return 'image';
  if (media.startsWith('video/')) return 'video';
  return 'document';
}

export function cleanFileName(name: string): string {
  return name.replace(/[\p{Cc}\p{Cf}/\\]/gu, '_').trim().slice(0, 180);
}

const slackFileTypes: Record<string, MessageMediaType> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  pdf: 'application/pdf', txt: 'text/plain', text: 'text/plain', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

/** Choose a supported media type for a Slack file, from its MIME type or extension. */
export function slackFileMediaType(mimetype: unknown, filetype: unknown, name: unknown): MessageMediaType | null {
  if (isMessageMediaType(mimetype)) return mimetype;
  const type = typeof filetype === 'string' ? filetype.toLowerCase() : '';
  if (slackFileTypes[type]) return slackFileTypes[type];
  const extension = typeof name === 'string' ? name.toLowerCase().split('.').pop() ?? '' : '';
  return slackFileTypes[extension] ?? null;
}

/** Choose a supported media type for a browser upload from the declared type or file extension. */
export function mediaTypeForUpload(name: string, declared: string): MessageMediaType | null {
  if (isMessageMediaType(declared)) return declared;
  const extension = name.toLowerCase().split('.').pop() ?? '';
  return slackFileTypes[extension] ?? null;
}

export interface ChannelUploadRequest { name: string; type: string; size: number }

/** One direct browser upload ticket. The browser uploads to signedUrl; the Desk records the file after checking it. */
export interface ChannelUploadTicket {
  path: string;
  token: string;
  signedUrl: string;
  name: string;
  media_type: MessageMediaType;
  bytes: number;
}

/** File metadata sent to studio_post_message after the browser upload finishes. */
export interface ChannelUploadMeta {
  path: string;
  name: string;
  media_type: MessageMediaType;
  bytes: number;
}

export type ChannelFileProblem = 'toomany' | 'toolarge' | 'badfile';

/** Validate file names, media types and sizes before the Desk signs an upload URL. */
export function validateUploadRequests(input: unknown): { files: { name: string; media: MessageMediaType; bytes: number }[]; problem: ChannelFileProblem | null } {
  if (!Array.isArray(input)) return { files: [], problem: 'badfile' };
  if (input.length > messageFileCount) return { files: [], problem: 'toomany' };
  const files: { name: string; media: MessageMediaType; bytes: number }[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { files: [], problem: 'badfile' };
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === 'string' ? cleanFileName(item.name) : '';
    const size = typeof item.size === 'number' && Number.isInteger(item.size) ? item.size : NaN;
    if (!name) return { files: [], problem: 'badfile' };
    if (!Number.isFinite(size) || size < 1) return { files: [], problem: 'badfile' };
    if (size > messageFileLimit) return { files: [], problem: 'toolarge' };
    const media = mediaTypeForUpload(name, typeof item.type === 'string' ? item.type : '');
    if (!media) return { files: [], problem: 'badfile' };
    files.push({ name, media, bytes: size });
  }
  return { files, problem: null };
}
