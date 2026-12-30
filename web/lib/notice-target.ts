/**
 * Where a Desk notice opens. The owner email, the push payload, the in-app
 * alert bar and the service worker all read these rules, so a notice opens the
 * exact task or page it mentions instead of the home page. A kind without a
 * screen opens the home page.
 */
export const noticePaths = {
  site_preview: '/own.site',
  weekly_brief: '/brief',
  daily_summary: '/',
  worker_failed: '/integrations#sync-health',
  usage_near_cap: '/integrations#usage',
  usage_cap: '/integrations#usage',
  mail_attention: '/integrations#email-delivery',
  security_alert: '/security',
  new_enquiry: '/enquiries',
  task_review: '/?filter=review#work-queue',
  task_failed: '/?filter=review#work-queue',
  outcome_failed: '/',
  response_alert: '/enquiries',
  client_decision: '/projects'
} as const;

export type NoticePathKind = keyof typeof noticePaths;

export interface NoticePayload {
  task_id?: unknown;
  taskId?: unknown;
  enquiry_id?: unknown;
  enquiryId?: unknown;
  project_id?: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: unknown) {
  const id = typeof value === 'string' ? value.trim() : '';
  return UUID.test(id) ? id.toLowerCase() : null;
}

/** Reads a task id from the event key written when a task enters review or fails. */
export function taskIdFromEventKey(eventKey?: string | null) {
  const match = /^(?:review|failed|chat-outcome):([0-9a-f-]{36})$/i.exec((eventKey ?? '').trim());
  return match ? uuid(match[1]) : null;
}

/** Reads an enquiry id from the event key written when a website enquiry arrives. */
export function enquiryIdFromEventKey(eventKey?: string | null) {
  const match = /^enquiry:([0-9a-f-]{36})$/i.exec((eventKey ?? '').trim());
  return match ? uuid(match[1]) : null;
}

export function noticePath(kind: string, payload?: NoticePayload | null, eventKey?: string | null): string {
  if (kind === 'task_review' || kind === 'task_failed' || kind === 'outcome_failed') {
    const id = uuid(payload?.task_id) ?? uuid(payload?.taskId) ?? taskIdFromEventKey(eventKey);
    if (id) return `/?task=${id}#review`;
  }
  if (kind === 'new_enquiry') {
    const id = uuid(payload?.enquiry_id) ?? uuid(payload?.enquiryId) ?? enquiryIdFromEventKey(eventKey);
    if (id) return `/enquiries?enquiry=${id}#enquiry-detail`;
    return '/enquiries';
  }
  if (kind === 'response_alert') {
    const id = uuid(payload?.enquiry_id) ?? uuid(payload?.enquiryId);
    if (id) return `/enquiries?enquiry=${id}#response-panel`;
    return '/enquiries';
  }
  if (kind === 'client_decision') {
    const id = uuid(payload?.project_id);
    return id ? `/projects/${id}#client-portal` : '/projects';
  }
  return Object.hasOwn(noticePaths, kind) ? noticePaths[kind as NoticePathKind] : '/';
}

const noticeLabels: Partial<Record<NoticePathKind, string>> = {
  task_review: 'Open the task',
  task_failed: 'Open the task',
  outcome_failed: 'Open the task',
  new_enquiry: 'Open the enquiry',
  response_alert: 'Open the enquiry response',
  site_preview: 'Open own.site',
  weekly_brief: 'Open the brief',
  security_alert: 'Open Security',
  client_decision: 'Open the project'
};

/** Link text for an email action line, so the reader knows what the link opens. */
export function noticeLabel(kind: string) {
  return noticeLabels[kind as NoticePathKind] ?? 'Open Studio Desk';
}

/** Builds the absolute notice link on the configured Desk origin. A notice with no
 * own screen keeps any configured base path. Returns null when the base is not a
 * clean HTTPS origin. */
export function noticeUrl(base: string, kind: string, payload?: NoticePayload | null, eventKey?: string | null): string | null {
  try {
    const origin = new URL(base);
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash) return null;
    const path = noticePath(kind, payload, eventKey);
    if (path === '/') return `${origin.origin}${origin.pathname}`;
    const basePath = origin.pathname.replace(/\/+$/, '');
    return `${origin.origin}${basePath}${path}`;
  } catch {
    return null;
  }
}
