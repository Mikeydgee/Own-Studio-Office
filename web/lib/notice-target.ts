/**
 * Where an owner notice opens in Studio Desk. The email link, the push payload
 * and the service worker all read this map, so a notice never lands on the
 * home page by accident. A kind without a screen opens the home page.
 */
export const noticePaths = {
  site_preview: '/own.site',
  new_enquiry: '/growth',
  weekly_brief: '/brief',
  task_review: '/?filter=review#work-queue',
  task_failed: '/?filter=review#work-queue',
  response_alert: '/follow-ups#response-due',
  client_decision: '/projects'
} as const;

export type NoticePathKind = keyof typeof noticePaths;

export interface NoticePayload {
  task_id?: unknown;
  project_id?: unknown;
}

const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function noticePath(kind: string, payload?: NoticePayload | null): string {
  if (kind === 'task_review' || kind === 'task_failed') {
    const id = typeof payload?.task_id === 'string' ? payload.task_id.trim() : '';
    if (TASK_ID.test(id)) return `/?task=${id}#review`;
  }
  if (kind === 'client_decision') {
    const id = typeof payload?.project_id === 'string' ? payload.project_id.trim() : '';
    return TASK_ID.test(id) ? `/projects/${id}#client-portal` : '/projects';
  }
  return Object.hasOwn(noticePaths, kind) ? noticePaths[kind as NoticePathKind] : '/';
}

/** Builds the owner notice link on the configured Desk origin. A notice with no screen keeps the configured base path. */
export function noticeUrl(base: string, kind: string, payload?: NoticePayload | null): string | null {
  try {
    const origin = new URL(base);
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash) return null;
    const path = noticePath(kind, payload);
    return (path === '/' ? origin : new URL(path, origin.origin)).href;
  } catch {
    return null;
  }
}
