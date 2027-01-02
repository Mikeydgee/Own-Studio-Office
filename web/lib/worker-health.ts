export type WorkerError = 'reviews' | 'client_mail' | 'owner_mail' | 'webhooks' | 'timeout' | 'storage'
  | 'site_previews' | 'weekly_brief' | 'followups' | 'enquiry_leads' | 'session_retention' | 'access_digest'
  | 'rollout' | 'chat' | 'slack' | 'alerts' | 'memory';

/** Work stopped because the worker run reached its elapsed budget. */
export class WorkerTimeoutError extends Error {}

export interface WorkerRun {
  started_at: string;
  status: 'running' | 'ok' | 'failed';
  last_error: WorkerError[];
}

// The external scheduler calls the worker every 12 minutes. Allow one missed
// call (24 minutes) before the desk reports an overdue worker.
export const workerStaleMinutes = 25;
const staleMs = workerStaleMinutes * 60_000;
const runningLimitMs = 2 * 60_000;

export const workerErrors: Record<WorkerError, string> = {
  reviews: 'Draft processing',
  client_mail: 'Client email delivery',
  owner_mail: 'Owner notification delivery',
  webhooks: 'Webhook delivery',
  timeout: 'Run timed out',
  storage: 'Attachment retention',
  site_previews: 'Website preview checks',
  weekly_brief: 'Weekly studio briefing',
  followups: 'Automatic follow-ups',
  enquiry_leads: 'Enquiry lead sync',
  session_retention: 'Expired session retention',
  access_digest: 'Access summary',
  rollout: 'Rollout background jobs',
  chat: 'Channel replies',
  slack: 'Slack delivery',
  alerts: 'Failure alerts',
  memory: 'Agent memory'
};

export function workerState(latest: WorkerRun | null, lastCompleted: WorkerRun | null, time = Date.now()) {
  if (!latest) return 'never';
  const age = time - Date.parse(latest.started_at);
  if (!Number.isFinite(age) || age > staleMs || (latest.status === 'running' && age > runningLimitMs)) return 'stale';
  if (latest.status === 'failed') return 'failed';
  if (latest.status === 'running') {
    if (!lastCompleted || time - Date.parse(lastCompleted.started_at) > staleMs) return 'starting';
    if (lastCompleted.status === 'failed') return 'failed';
  }
  return 'healthy';
}
