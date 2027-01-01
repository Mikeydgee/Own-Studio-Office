import { team, type Agent } from './studio.ts';

export const workQueueFilters = {
  all: 'All work',
  review: 'Decisions',
  due: 'Due next',
  queue: 'In progress',
  done: 'Complete'
} as const;

type WorkListInput = { filter?: unknown; agent?: unknown; page?: unknown };

/** Only known queue state from a link, for the activity page and its redirect. */
export function activityQueueState(input: WorkListInput) {
  const filter = typeof input.filter === 'string' && Object.hasOwn(workQueueFilters, input.filter) && input.filter !== 'all'
    ? input.filter as keyof typeof workQueueFilters : undefined;
  const agent = typeof input.agent === 'string' && Object.hasOwn(team, input.agent)
    ? input.agent as Agent : undefined;
  const pageValue = typeof input.page === 'number' ? String(input.page) : input.page;
  const page = typeof pageValue === 'string' && /^\d{1,5}$/.test(pageValue) ? Math.max(1, Number(pageValue)) : 1;
  return { filter, agent, page };
}

/** Owner Work/Activity links: only known queue state, never a supplied destination. */
export function workActivityNavigation(input: WorkListInput) {
  const filter = typeof input.filter === 'string' && Object.hasOwn(workQueueFilters, input.filter)
    ? input.filter as keyof typeof workQueueFilters : undefined;
  const agent = typeof input.agent === 'string' && Object.hasOwn(team, input.agent)
    ? input.agent as Agent : undefined;
  const pageValue = typeof input.page === 'number' ? String(input.page) : input.page;
  const page = typeof pageValue === 'string' && /^\d{1,5}$/.test(pageValue) ? Math.max(1, Number(pageValue)) : 1;

  const href = (view: 'queue' | 'activity') => {
    const query = new URLSearchParams({ view });
    if (filter) query.set('filter', filter);
    if (agent) query.set('agent', agent);
    if (page > 1) query.set('page', String(page));
    return `/?${query.toString()}`;
  };
  const returnContext = filter || agent || page > 1 ? [
    workQueueFilters[filter ?? 'all'], agent ? team[agent].name : null, page > 1 ? `Page ${page}` : null
  ].filter(Boolean).join(' · ') : null;
  return { activityHref: href('activity'), workHref: href('queue'), returnContext };
}
