import { isRecordTargetKind, visibleSearchKinds } from './search-target.ts';

const id = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const common = new Set(['/projects', '/enquiries', '/finance', '/handoffs', '/office', '/bookings', '/sourcing', '/search', '/knowledge', '/templates']);
const owned = new Set(['/customers', '/questions', '/follow-ups', '/growth', '/brief', '/team', '/own.site']);
const taskFilters = new Set(['all', 'review', 'due', 'queue', 'done']);

export function workspaceScope(uid: string, owner: boolean) {
  return `studio-last-workspace-v2:${uid}:${owner ? 'owner' : 'staff'}`;
}

/** Save a route, not a title, client name, email, token, action or stale access grant. */
export function workspacePath(path: string, query: string, hash: string, owner: boolean): string | null {
  const input = new URLSearchParams(query);
  const allowed = new URLSearchParams();
  if (path === '/') {
    const focusedQueue = owner && input.get('view') === 'queue';
    if (focusedQueue) allowed.set('view', 'queue');
    const task = input.get('task');
    const filter = input.get('filter');
    if (task && id.test(task)) {
      allowed.set('task', task);
      const history = input.get('history');
      if (history && /^[1-9]\d{0,4}$/.test(history)) allowed.set('history', history);
    }
    if (filter && taskFilters.has(filter)) allowed.set('filter', filter);
    const page = input.get('page');
    if (filter && page && /^\d{1,5}$/.test(page)) allowed.set('page', page);
    const agent = input.get('agent');
    if (filter && agent && /^[a-z]+$/.test(agent) && (owner || agent !== 'oscar')) allowed.set('agent', agent);
    if (!allowed.size) return null;
  } else if (path.startsWith('/records/')) {
    const [, , kind, record, other] = path.split('/');
    if (other !== undefined || !isRecordTargetKind(kind) || !visibleSearchKinds(owner).includes(kind) || !id.test(record ?? '')) return null;
    const revision = input.get('revision');
    if ((kind === 'document' || kind === 'template') && revision && /^[1-9]\d{0,8}$/.test(revision)) allowed.set('revision', revision);
  } else if (path.startsWith('/projects/')) {
    if (!id.test(path.slice('/projects/'.length))) return null;
  } else if (!common.has(path) && !(owner && owned.has(path))) return null;
  if (path === '/enquiries') {
    const enquiry = input.get('enquiry');
    if (enquiry && id.test(enquiry)) allowed.set('enquiry', enquiry);
  }
  const anchor = /^#[a-z][a-z0-9-]{0,100}$/i.test(hash) ? hash : '';
  return `${path}${allowed.size ? `?${allowed.toString()}` : ''}${anchor}`;
}
