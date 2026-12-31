export type WorkerError = 'reviews' | 'client_mail' | 'owner_mail' | 'webhooks' | 'timeout' | 'storage' | 'chat' | 'slack';

export interface WorkerRun {
  started_at: string;
  status: 'running' | 'ok' | 'failed';
  last_error: WorkerError[];
}

export const workerErrors: Record<WorkerError, string> = {
  reviews: 'Draft processing',
  client_mail: 'Client email delivery',
  owner_mail: 'Owner notification delivery',
  webhooks: 'Webhook delivery',
  timeout: 'Run timed out',
  storage: 'Attachment retention',
  chat: 'Channel replies',
  slack: 'Slack delivery'
};

export function workerState(latest: WorkerRun | null, lastCompleted: WorkerRun | null, time = Date.now()) {
  if (!latest) return 'never';
  const age = time - Date.parse(latest.started_at);
  if (!Number.isFinite(age) || age > 15 * 60_000 || (latest.status === 'running' && age > 2 * 60_000)) return 'stale';
  if (latest.status === 'failed') return 'failed';
  if (latest.status === 'running') {
    if (!lastCompleted || time - Date.parse(lastCompleted.started_at) > 15 * 60_000) return 'starting';
    if (lastCompleted.status === 'failed') return 'failed';
  }
  return 'healthy';
}
