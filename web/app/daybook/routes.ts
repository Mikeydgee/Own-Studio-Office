import type { View } from './data';

export interface DaybookRoute {
  view: View;
  tab: string;
  item: string | null;
}

export const DAYBOOK_VIEWS: View[] = ['today', 'work', 'projects', 'clients', 'money', 'studio', 'brief', 'approvals'];

export const DAYBOOK_TABS: Record<View, { id: string; label: string }[]> = {
  today: [],
  work: [
    { id: 'queue', label: 'Queue' },
    { id: 'office', label: 'Office' },
    { id: 'handoffs', label: 'Handoffs' },
    { id: 'capacity', label: 'Capacity' }
  ],
  projects: [
    { id: 'all', label: 'All projects' },
    { id: 'stages', label: 'By stage' }
  ],
  clients: [
    { id: 'clients', label: 'Clients' },
    { id: 'enquiries', label: 'Enquiries' },
    { id: 'questions', label: 'Questions' },
    { id: 'follow-ups', label: 'Follow-ups' },
    { id: 'bookings', label: 'Bookings' }
  ],
  money: [
    { id: 'finance', label: 'Finance' },
    { id: 'procurement', label: 'Procurement' },
    { id: 'growth', label: 'Growth' }
  ],
  studio: [
    { id: 'own-site', label: 'own.site' },
    { id: 'knowledge', label: 'Knowledge' },
    { id: 'templates', label: 'Templates' },
    { id: 'team', label: 'Team' },
    { id: 'integrations', label: 'Integrations' },
    { id: 'ai-controls', label: 'AI controls' },
    { id: 'services', label: 'Services & pricing' },
    { id: 'security', label: 'Security' }
  ],
  brief: [],
  approvals: []
};

export const DAYBOOK_PRIMARY = [
  { view: 'today' as View, label: 'Today' },
  { view: 'work' as View, label: 'Work' },
  { view: 'projects' as View, label: 'Projects' },
  { view: 'clients' as View, label: 'Clients' },
  { view: 'money' as View, label: 'Money' },
  { view: 'studio' as View, label: 'Studio' }
];

export function defaultTabFor(view: View) {
  return DAYBOOK_TABS[view][0]?.id ?? '';
}

export function defaultItemFor(view: View, tab: string): string | null {
  if (view === 'today') return 'need-brief';
  if (view === 'work') return tab === 'queue' ? 'need-brief' : null;
  if (view === 'projects') return 'project-garden';
  if (view === 'clients') return tab === 'clients' ? 'client-alex' : tab === 'questions' ? 'question-garden' : null;
  return null;
}

export function routeFor(view: View, tab = defaultTabFor(view), item: string | null = defaultItemFor(view, tab)): DaybookRoute {
  const allowed = DAYBOOK_TABS[view];
  const safeTab = allowed.some((entry) => entry.id === tab) ? tab : defaultTabFor(view);
  return { view, tab: safeTab, item };
}

export function normalizeRoute(route: Partial<DaybookRoute>): DaybookRoute {
  const view = route.view && DAYBOOK_VIEWS.includes(route.view) ? route.view : 'today';
  const tabs = DAYBOOK_TABS[view];
  const fallbackTab = defaultTabFor(view);
  const tab = tabs.some((entry) => entry.id === route.tab) ? route.tab! : fallbackTab;
  const item = typeof route.item === 'string' && route.item.length > 0 && route.item.length < 80 ? route.item : defaultItemFor(view, tab);
  return { view, tab, item };
}

export function parseDaybookRoute(params: Record<string, string | undefined>): DaybookRoute {
  const view = typeof params.view === 'string' && DAYBOOK_VIEWS.includes(params.view as View) ? params.view as View : 'today';
  const tabs = DAYBOOK_TABS[view];
  const tabParam = typeof params.tab === 'string' ? params.tab : undefined;
  const tab = tabs.some((entry) => entry.id === tabParam) ? tabParam! : defaultTabFor(view);
  const itemParam = typeof params.item === 'string' ? params.item : undefined;
  return normalizeRoute({ view, tab, item: itemParam ?? defaultItemFor(view, tab) });
}

export function parseDaybookSearch(search: string): DaybookRoute {
  const params = new URLSearchParams(search);
  const plain: Record<string, string> = {};
  params.forEach((value, key) => { plain[key] = value; });
  return parseDaybookRoute(plain);
}

export function daybookHref(route: DaybookRoute) {
  const params = new URLSearchParams();
  if (route.view !== 'today') params.set('view', route.view);
  const defaultTab = defaultTabFor(route.view);
  if (route.tab && route.tab !== defaultTab) params.set('tab', route.tab);
  const defaultItem = defaultItemFor(route.view, route.tab);
  if (route.item && route.item !== defaultItem) params.set('item', route.item);
  const query = params.toString();
  return query ? `/preview?${query}` : '/preview';
}
