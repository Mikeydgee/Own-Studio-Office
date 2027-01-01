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

/**
 * Older preview links used short view names and query keys such as `enquiry=`, `project=`, `name=` and `followup=`. Map them
 * to the current view/tab/item route so shared sample links never fall back to Today.
 */
export const LEGACY_DAYBOOK_VIEWS: Record<string, { view: View; tab?: string }> = {
  customer: { view: 'clients', tab: 'clients' },
  customers: { view: 'clients', tab: 'clients' },
  client: { view: 'clients', tab: 'clients' },
  enquiries: { view: 'clients', tab: 'enquiries' },
  enquiry: { view: 'clients', tab: 'enquiries' },
  questions: { view: 'clients', tab: 'questions' },
  question: { view: 'clients', tab: 'questions' },
  'follow-ups': { view: 'clients', tab: 'follow-ups' },
  'follow-up': { view: 'clients', tab: 'follow-ups' },
  followups: { view: 'clients', tab: 'follow-ups' },
  followup: { view: 'clients', tab: 'follow-ups' },
  office: { view: 'work', tab: 'office' },
  growth: { view: 'money', tab: 'growth' },
  pipeline: { view: 'money', tab: 'growth' },
  knowledge: { view: 'studio', tab: 'knowledge' },
  templates: { view: 'studio', tab: 'templates' },
  template: { view: 'studio', tab: 'templates' },
  integrations: { view: 'studio', tab: 'integrations' },
  'own-site': { view: 'studio', tab: 'own-site' },
  site: { view: 'studio', tab: 'own-site' },
  team: { view: 'studio', tab: 'team' },
  security: { view: 'studio', tab: 'security' },
  services: { view: 'studio', tab: 'services' },
  search: { view: 'today' }
};

const LEGACY_PROJECT_ITEMS: Record<string, string> = { 'sample-residential': 'project-garden' };
const LEGACY_CLIENT_NAMES: Record<string, string> = { 'alex sample': 'client-alex', 'sam sample': 'client-sam' };

function cleanItem(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length < 80 ? value.trim() : null;
}

function itemFromParams(params: Record<string, string | undefined>, view: View, tab: string, legacy: boolean): string | null {
  const raw = cleanItem(params.item)
    ?? (view === 'projects' ? cleanItem(params.project) : null)
    ?? (tab === 'follow-ups' ? cleanItem(params.followup) ?? cleanItem(params['follow-up']) : null)
    ?? (tab === 'questions' ? cleanItem(params.question) : null);
  const name = legacy && tab === 'clients' ? cleanItem(params.name) : null;
  if (name) {
    const id = LEGACY_CLIENT_NAMES[name.toLowerCase()];
    if (id) return id;
  }
  if (view === 'projects' && raw) {
    const mapped = LEGACY_PROJECT_ITEMS[raw] ?? raw;
    return mapped.startsWith('project-') ? mapped : null;
  }
  return raw;
}

export function parseDaybookRoute(params: Record<string, string | undefined>): DaybookRoute {
  const requested = typeof params.view === 'string' ? params.view.trim().toLowerCase() : '';
  const direct = DAYBOOK_VIEWS.includes(requested as View) ? requested as View : null;
  const legacy = LEGACY_DAYBOOK_VIEWS[requested];
  const view = direct ?? legacy?.view ?? 'today';
  const tabs = DAYBOOK_TABS[view];
  const tabParam = typeof params.tab === 'string' ? params.tab : legacy?.tab;
  const tab = tabs.some((entry) => entry.id === tabParam) ? tabParam! : defaultTabFor(view);
  const item = itemFromParams(params, view, tab, !direct && Boolean(legacy))
    ?? defaultItemFor(view, tab);
  return normalizeRoute({ view, tab, item });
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
