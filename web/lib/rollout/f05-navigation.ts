import { featureMode } from './flags.ts';
import { isIsoDateTime, safeText, type FeatureId, type RolloutMode, type RolloutSession } from './shared.ts';

export type DestinationKey = 'today' | 'clients' | 'projects' | 'sourcing' | 'finance' | 'growth' | 'studio';
export type Capability = 'staff' | 'owner';

export interface NavChild {
  id: string;
  label: string;
  href: string;
  destination: DestinationKey;
  capability: Capability;
  routeIds: string[];
  primaryAction?: string;
  hiddenOnMobile?: boolean;
}

export interface Destination {
  key: DestinationKey;
  label: string;
  href: string;
  capability: Capability;
  description: string;
  children: NavChild[];
}

export interface ReturnTarget {
  href?: string;
  path?: string;
  search?: string;
  hash?: string;
  page?: number | string;
  focus?: string;
  expiresAt?: string;
}

export interface BackControl {
  label: string;
  href: string;
  contextLabel: string;
  restore: { path: string; search: string; page: number | null; focus: string | null };
}

export interface MobileNavigation {
  primary: Array<{ key: string; label: string; href: string; routeId: string }>;
  more: { label: 'More'; destinations: Destination[] };
  activeChildVisible: boolean;
}

export interface NavigationResult {
  ok: boolean;
  reason?: string;
  destinations: Destination[];
  activeDestination: DestinationKey | null;
  activeChild: NavChild | null;
  breadcrumbs: Array<{ label: string; href: string }>;
  mobile: MobileNavigation;
  allowedActions: string[];
  back: BackControl | null;
  backReason?: string;
  modeDefaults: Partial<Record<FeatureId, RolloutMode>>;
}

const child = (
  id: string, label: string, href: string, destination: DestinationKey,
  capability: Capability, routeIds: string[], primaryAction?: string
): NavChild => ({ id, label, href, destination, capability, routeIds, primaryAction });

export const navigationChildren: NavChild[] = [
  child('robin', 'Robin', '/', 'today', 'staff', ['today', 'desk', 'home', 'robin'], 'Ask Robin'),
  child('approvals', 'Approvals', '/approvals', 'today', 'owner', ['approvals'], 'Review next decision'),
  child('work', 'Work', '/?view=queue', 'today', 'staff', ['work', 'work-queue', 'queue', 'task'], 'Open next task'),
  child('channels', 'Channels', '/channels', 'today', 'staff', ['channels'], 'Open channels'),
  child('enquiries', 'Enquiries', '/enquiries', 'clients', 'staff', ['enquiries', 'enquiry'], 'Open the lead'),
  child('clients', 'Clients', '/customers', 'clients', 'owner', ['customers', 'customer'], 'Open client record'),
  child('questions', 'Questions', '/questions', 'clients', 'owner', ['questions', 'question'], 'Answer the question'),
  child('bookings', 'Bookings', '/bookings', 'clients', 'staff', ['bookings', 'booking'], 'Open booking'),
  child('follow-ups', 'Follow-ups', '/follow-ups', 'clients', 'owner', ['follow-ups', 'followup', 'followups'], 'Open follow-up'),
  child('projects', 'Projects', '/projects', 'projects', 'staff', ['projects', 'project'], 'Open project'),
  child('decisions', 'Decisions', '/projects/decisions', 'projects', 'staff', ['decisions', 'decision'], 'Resolve decision'),
  child('capacity', 'Capacity', '/projects/capacity', 'projects', 'staff', ['capacity'], 'Plan capacity'),
  child('promises', 'Promises', '/follow-ups/promises', 'projects', 'owner', ['promises', 'promise'], 'Review promise'),
  child('sourcing', 'Products', '/sourcing', 'sourcing', 'staff', ['sourcing', 'products', 'procurement'], 'Open product'),
  child('quotes', 'Supplier quotes', '/sourcing?view=quotes', 'sourcing', 'staff', ['quotes', 'supplier-quotes', 'offers'], 'Compare offers'),
  child('orders', 'Orders', '/sourcing?view=orders', 'sourcing', 'staff', ['orders'], 'Check order'),
  child('risks', 'Procurement risks', '/sourcing?view=risks', 'sourcing', 'staff', ['risks', 'procurement-risks'], 'Review risk'),
  child('income', 'Income', '/finance?view=income', 'finance', 'owner', ['income'], 'Review income'),
  child('expenses', 'Expenses', '/finance?view=expenses', 'finance', 'owner', ['expenses'], 'Review expense'),
  child('margin', 'Margins', '/finance?view=margin', 'finance', 'owner', ['margin', 'margins'], 'Review margin'),
  child('forecast', 'Forecast', '/finance?view=forecast', 'finance', 'owner', ['forecast', 'cash'], 'Review forecast'),
  child('collections', 'Collections', '/finance?view=collections', 'finance', 'owner', ['collections', 'debt'], 'Review collections'),
  child('close', 'Month-end close', '/finance?view=close', 'finance', 'owner', ['close', 'reconciliation'], 'Review exceptions'),
  child('pipeline', 'Pipeline', '/growth', 'growth', 'owner', ['growth', 'pipeline', 'leads'], 'Open lead'),
  child('campaigns', 'Marketing', '/growth?view=content', 'growth', 'owner', ['content', 'marketing', 'campaigns'], 'Review content'),
  child('results', 'Results', '/growth?view=results', 'growth', 'owner', ['results', 'attribution'], 'Review results'),
  child('own-site', 'own.site', '/own.site', 'growth', 'owner', ['own-site', 'site'], 'Review website'),
  child('team', 'Team', '/team', 'studio', 'owner', ['team'], 'Open team'),
  child('accounts', 'Accounts', '/accounts', 'studio', 'staff', ['accounts'], 'Manage accounts'),
  child('templates', 'Templates', '/templates', 'studio', 'staff', ['templates', 'template'], 'Open template'),
  child('knowledge', 'Knowledge', '/knowledge', 'studio', 'staff', ['knowledge', 'documents'], 'Open knowledge'),
  child('office', 'Office', '/office', 'studio', 'staff', ['office'], 'Open office'),
  child('ai', 'AI controls', '/studio/ai', 'studio', 'owner', ['ai', 'studio-ai'], 'Review AI policy'),
  child('services', 'Services & pricing', '/studio/services', 'studio', 'owner', ['services', 'pricing', 'studio-services'], 'Publish service policy'),
  child('integrations', 'Integrations', '/integrations', 'studio', 'staff', ['integrations', 'sync'], 'Check integrations'),
  child('security', 'Security', '/security', 'studio', 'staff', ['security', 'passkeys', 'sessions'], 'Review security')
];

const destinationMeta: Array<{ key: DestinationKey; label: string; href: string; capability: Capability; description: string }> = [
  { key: 'today', label: 'Today', href: '/', capability: 'staff', description: 'Robin, approvals and work' },
  { key: 'clients', label: 'Clients', href: '/customers', capability: 'staff', description: 'Enquiries, contacts, questions, bookings and follow-ups' },
  { key: 'projects', label: 'Projects', href: '/projects', capability: 'staff', description: 'Surveys, decisions, handovers and promises' },
  { key: 'sourcing', label: 'Sourcing', href: '/sourcing', capability: 'staff', description: 'Products, quotes and orders' },
  { key: 'finance', label: 'Finance', href: '/finance', capability: 'owner', description: 'Income, expenses, margins and forecasts' },
  { key: 'growth', label: 'Growth', href: '/growth', capability: 'owner', description: 'Pipeline, marketing and own.site' },
  { key: 'studio', label: 'Studio', href: '/studio/services', capability: 'staff', description: 'Team, templates, knowledge, security and integrations' }
];

const allowedReturnPrefixes = [
  '/', '/preview', '/approvals', '/enquiries', '/customers', '/questions', '/bookings', '/follow-ups',
  '/projects', '/sourcing', '/finance', '/growth', '/studio', '/knowledge', '/templates', '/integrations',
  '/security', '/team', '/accounts', '/own.site', '/office', '/brief', '/search', '/records', '/channels'
];

function parseReturnTarget(value: unknown, options: { env?: Record<string, string | undefined>; now?: Date }): { target?: { path: string; search: string; hash: string; page: number | null; focus: string | null }; reason?: string } {
  const raw: ReturnTarget | null = typeof value === 'string' ? { href: value } : value && typeof value === 'object' && !Array.isArray(value) ? value as ReturnTarget : null;
  if (!raw) return {};
  if (raw.expiresAt && (!isIsoDateTime(raw.expiresAt) || Date.parse(raw.expiresAt) <= (options.now ?? new Date()).getTime())) {
    return { reason: 'return_expired' };
  }
  let candidate = raw.href ?? raw.path ?? '';
  if (typeof candidate !== 'string') return { reason: 'return_invalid' };
  if (!candidate) return { reason: 'return_invalid' };
  if (raw.search) candidate += raw.search.startsWith('?') ? raw.search : `?${raw.search}`;
  if (raw.hash) candidate += raw.hash.startsWith('#') ? raw.hash : `#${raw.hash}`;
  if (candidate.length > 2000 || /[\u0000-\u001f\u007f]/.test(candidate)) return { reason: 'return_invalid' };
  let url: URL;
  try {
    url = new URL(candidate, 'https://studio.invalid');
  } catch {
    return { reason: 'return_invalid' };
  }
  if (url.origin !== 'https://studio.invalid') return { reason: 'return_external' };
  if (url.username || url.password || /^[a-z][a-z0-9+.-]*:/i.test(candidate) || candidate.startsWith('//')) return { reason: 'return_external' };
  if (url.pathname.includes('..') || url.pathname.includes('\\') || url.pathname.startsWith('/api') || url.pathname.startsWith('/sign-in') || url.pathname.startsWith('/mfa')) {
    return { reason: 'return_obsolete' };
  }
  const pathAllowed = allowedReturnPrefixes.some((prefix) => prefix === '/' ? url.pathname === '/' : url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));
  if (!pathAllowed) return { reason: 'return_obsolete' };
  let page: number | null = null;
  const pageParam = raw.page ?? url.searchParams.get('page');
  if (pageParam !== undefined && pageParam !== null && pageParam !== '') {
    const parsed = Number(pageParam);
    if (Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 100000) page = parsed;
  }
  const focus = safeText(raw.focus ?? url.searchParams.get('focus'), 80);
  const search = url.searchParams.toString();
  return {
    target: {
      path: url.pathname,
      search,
      hash: url.hash,
      page,
      focus
    }
  };
}

function scopeChildren(children: NavChild[], owner: boolean): NavChild[] {
  return children.filter((item) => owner || item.capability === 'staff');
}

export function navigationDestinations(owner = true): Destination[] {
  return destinationMeta
    .filter((meta) => owner || meta.capability === 'staff')
    .map((meta) => ({
      ...meta,
      children: scopeChildren(navigationChildren.filter((item) => item.destination === meta.key), owner)
    }));
}

function matchChild(routeId: string, children: NavChild[]): NavChild | null {
  const normalized = safeText(routeId, 80)?.toLowerCase();
  if (!normalized) return null;
  return children.find((item) => item.id === normalized || item.routeIds.includes(normalized)) ?? null;
}

function allowedFor(owner: boolean, childItem: NavChild | null): string[] {
  if (!childItem) return owner ? ['create', 'search', 'back'] : ['prepare', 'search', 'back'];
  const common = ['back', 'search'];
  if (owner) return [...common, 'approve', 'edit', 'request_changes', 'delegate', 'snooze', 'send', 'create', 'delete', 'publish'];
  const staffByDestination: Record<DestinationKey, string[]> = {
    today: ['prepare', 'edit_draft'],
    clients: ['prepare', 'edit_draft', 'request_changes'],
    projects: ['prepare', 'edit_draft', 'request_changes'],
    sourcing: ['prepare', 'edit_draft', 'request_changes'],
    studio: ['prepare', 'edit_draft'],
    finance: [],
    growth: []
  };
  return [...common, ...staffByDestination[childItem.destination]];
}

function modeDefaults(env: Record<string, string | undefined>): Partial<Record<FeatureId, RolloutMode>> {
  const features: FeatureId[] = ['F02', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10', 'F11', 'F12', 'F13', 'F14', 'F15', 'F16', 'F17', 'F18', 'F19', 'F20', 'F21', 'F22', 'F23', 'F24', 'F25', 'F26', 'F27', 'F28'];
  return Object.fromEntries(features.map((feature) => [feature, featureMode(feature, env)]));
}

/**
 * Compute destinations, active child, mobile shell, allowed actions and a
 * validated Back target for a signed-in member.
 */
export function navigationFor(
  session: RolloutSession | null | undefined,
  routeId: string | null | undefined,
  returnKey?: string | ReturnTarget | null,
  options: { env?: Record<string, string | undefined>; now?: Date } = {}
): NavigationResult {
  const emptyMobile: MobileNavigation = { primary: [], more: { label: 'More', destinations: [] }, activeChildVisible: false };
  const deny = (reason: string): NavigationResult => ({
    ok: false, reason, destinations: [], activeDestination: null, activeChild: null, breadcrumbs: [],
    mobile: emptyMobile, allowedActions: [], back: null, modeDefaults: modeDefaults(options.env ?? process.env)
  });
  if (!session || !session.enabled) return deny('membership_revoked');
  if (session.role !== 'owner' && session.role !== 'staff') return deny('portal_only');
  if (session.aal !== undefined && session.aal !== 'aal2') return deny('mfa_required');
  const owner = session.role === 'owner';
  const destinations = navigationDestinations(owner);
  const allChildren = destinations.flatMap((destination) => destination.children);
  const activeChild = matchChild(routeId ?? '', allChildren);
  const activeDestination = activeChild?.destination ?? null;
  const activeDestinationObj = destinations.find((destination) => destination.key === activeDestination) ?? null;
  if (routeId && !activeChild) {
    // Preserve direct navigation to existing routes even when the route is not
    // one of the seven grouped children.
    const fallback = destinations.find((destination) => destination.key === routeId);
    if (!fallback) return deny('route_not_found');
  }
  const parseReturn = parseReturnTarget(returnKey ?? null, options);
  let back: BackControl | null = null;
  if (parseReturn.target) {
    const t = parseReturn.target;
    const query = t.search ? `?${t.search}` : '';
    back = {
      label: 'Back',
      href: `${t.path}${query}${t.hash}`,
      contextLabel: 'Previous list',
      restore: { path: t.path, search: t.search, page: t.page, focus: t.focus }
    };
  }
  const allChildrenVisible = activeChild ? Boolean(activeChild.destination === activeDestination && activeDestinationObj?.children.some((item) => item.id === activeChild.id)) : true;
  const today = destinations.find((destination) => destination.key === 'today');
  const clients = destinations.find((destination) => destination.key === 'clients');
  const projects = destinations.find((destination) => destination.key === 'projects');
  const mobilePrimary = [
    { key: 'today', label: 'Today', href: '/', routeId: 'today' },
    { key: 'clients', label: 'Clients', href: clients?.href ?? '/enquiries', routeId: clients?.children[0]?.id ?? 'enquiries' },
    { key: 'projects', label: 'Projects', href: projects?.href ?? '/projects', routeId: 'projects' }
  ];
  const moreDestinations = destinations.filter((destination) => !['today', 'clients', 'projects'].includes(destination.key));
  // On mobile, Today still exposes Approvals and Work in the More sheet.
  const moreSheetDestinations = destinations.map((destination) => {
    if (destination.key === 'today') return destination;
    if (destination.key === 'clients') return { ...destination, children: destination.children.filter((item) => item.destination === 'clients') };
    return destination;
  }).filter((destination) => destination.key !== 'today' || destination.children.length > 0);
  return {
    ok: true,
    destinations,
    activeDestination,
    activeChild,
    breadcrumbs: activeDestinationObj && activeChild
      ? [{ label: activeDestinationObj.label, href: activeDestinationObj.href }, { label: activeChild.label, href: activeChild.href }]
      : activeDestinationObj ? [{ label: activeDestinationObj.label, href: activeDestinationObj.href }] : [],
    mobile: {
      primary: mobilePrimary,
      more: { label: 'More', destinations: moreSheetDestinations.length ? moreSheetDestinations : moreDestinations },
      activeChildVisible: allChildrenVisible
    },
    allowedActions: allowedFor(owner, activeChild),
    back,
    backReason: back ? undefined : parseReturn.reason,
    modeDefaults: modeDefaults(options.env ?? process.env)
  };
}

export function allowedRouteIdsFor(session: RolloutSession | null | undefined): string[] {
  if (!session || !session.enabled || (session.role !== 'owner' && session.role !== 'staff')) return [];
  if (session.aal !== undefined && session.aal !== 'aal2') return [];
  return navigationDestinations(session.role === 'owner').flatMap((destination) => destination.children).flatMap((item) => item.routeIds);
}
