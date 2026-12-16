import { handoffStatusLabel, isAgent, type Handoff } from './handoffs.ts';
import { team, type Task } from './studio.ts';

export const taskAuditPageSize = 30;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function taskAuditPage(value: unknown) {
  return typeof value === 'string' && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 1;
}

/** Reuse the existing exact Task URL and keep the originating work filters. */
export function taskAuditPageHref(taskHref: string, page: number) {
  const [pathAndQuery] = taskHref.split('#', 1);
  const [path, query] = pathAndQuery.split('?', 2);
  const params = new URLSearchParams(query);
  params.set('history', String(page));
  return `${path}?${params.toString()}#decision-history`;
}

export function taskHistoryRelatedHref(taskHref: string, taskId: string) {
  const [pathAndQuery] = taskHref.split('#', 1);
  const [path, query] = pathAndQuery.split('?', 2);
  const params = new URLSearchParams(query);
  params.set('task', taskId);
  params.delete('history');
  return `${path}?${params.toString()}#review`;
}

export function taskAuditActor(actor: string | null, viewer?: string) {
  return actor && viewer && actor === viewer ? 'You' : actor ? 'Studio member' : 'Actor not recorded';
}

export function taskAuditLabel(action: string) {
  return action === 'Email sent' ? 'Email marked sent' : action;
}

/** A handoff's JSON data is never a relation or permission for another task. */
export function handoffsForTaskHistory(rows: Handoff[], selected: string, visibleTaskIds: ReadonlySet<string>, owner: boolean) {
  return rows.filter((row) =>
    (row.source_task_id === selected || row.task_id === selected) &&
    (owner || (!row.sensitive && isAgent(row.from_agent) && isAgent(row.to_agent) && row.from_agent !== 'oscar' && row.to_agent !== 'oscar' &&
      [row.source_task_id, row.task_id].every((id) => !id || id === selected || visibleTaskIds.has(id)))));
}

const timestamp = (value: string | null) => value ? Date.parse(value) : NaN;

/** Retain the historical record without guessing a departed agent or active state. */
export function taskHandoffPresentation(row: Pick<Handoff, 'from_agent' | 'to_agent' | 'status' | 'created_at'>) {
  const from = isAgent(row.from_agent) ? team[row.from_agent].name : null;
  const to = isAgent(row.to_agent) ? team[row.to_agent].name : null;
  const status = Object.hasOwn(handoffStatusLabel, row.status) ? handoffStatusLabel[row.status] : null;
  return {
    from: from ?? 'Unknown agent',
    to: to ?? 'Unknown agent',
    status: status ?? 'Status unavailable',
    live: Boolean(from && to && status && Number.isFinite(timestamp(row.created_at))),
  };
}

export function taskHandoffTimes(row: Pick<Handoff, 'created_at' | 'accepted_at' | 'completed_at'>) {
  const created = timestamp(row.created_at);
  const accepted = timestamp(row.accepted_at);
  const completed = timestamp(row.completed_at);
  const events = Number.isFinite(created) ? [{ label: 'Routed', at: row.created_at }] : [];
  // Completion can fill the otherwise missing accepted_at. The same timestamp
  // is not evidence of a separate acknowledgement.
  if (row.accepted_at && Number.isFinite(accepted) && (!Number.isFinite(completed) || accepted < completed)) {
    events.push({ label: 'Picked up', at: row.accepted_at });
  }
  if (row.completed_at && Number.isFinite(completed)) events.push({ label: 'Completed', at: row.completed_at });
  return events;
}

export function projectForTaskHistory(task: Pick<Task, 'project_id' | 'context_project_id'>) {
  const { project_id: review, context_project_id: context } = task;
  if (review && context && review !== context) return null;
  const id = review ?? context;
  return id && uuid.test(id) ? id : null;
}
