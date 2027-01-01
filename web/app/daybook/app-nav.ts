/**
 * The real Daybook navigation, built from the signed-in member's role and
 * allowed routes. Every existing tool keeps a home: primary destinations,
 * plain-text section tabs, the search palette and the mobile More sheet.
 * Pure data only, so it can be tested without Next or Supabase.
 */

export type DaybookPrimaryKey = 'today' | 'work' | 'projects' | 'clients' | 'money' | 'studio';

export interface DaybookLink {
  label: string;
  href: string;
  hint: string;
  group: string;
}

export interface DaybookTab {
  id: string;
  label: string;
  href: string;
  hint: string;
}

export interface DaybookDestination {
  key: DaybookPrimaryKey;
  label: string;
  href: string;
}

export interface DaybookNav {
  owner: boolean;
  primary: DaybookDestination[];
  tabs: Record<DaybookPrimaryKey, DaybookTab[]>;
  jumps: DaybookLink[];
  more: { label: string; items: DaybookLink[] }[];
  mobile: { key: DaybookPrimaryKey; label: string; href: string }[];
}

export interface DaybookNavInput {
  owner: boolean;
  /** Route ids from navigationFor / allowedRouteIdsFor. Null means role-only. */
  allowed?: ReadonlySet<string> | null;
}

interface Rule {
  ownerOnly?: boolean;
  anyOf?: string[];
  gated?: string;
}

interface NavEntry extends Rule {
  id: string;
  label: string;
  href: string;
  hint: string;
}

/** Every tab in each destination, in display order. */
const SECTION_TABS: Record<DaybookPrimaryKey, NavEntry[]> = {
  today: [
    { id: 'today', label: 'Today', href: '/', hint: 'Needs you, in the studio, next and this week' },
    { id: 'brief', label: 'Weekly brief', href: '/brief', hint: 'What moved this week and what is next', ownerOnly: true },
    { id: 'approvals', label: 'Approvals', href: '/approvals', hint: 'Decisions waiting for sign-off', ownerOnly: true, gated: 'approvals' }
  ],
  work: [
    { id: 'queue', label: 'Queue', href: '/work', hint: 'Decisions, drafts and tasks across the studio' },
    { id: 'office', label: 'Office', href: '/office', hint: 'Who is working on what today', anyOf: ['office'] },
    { id: 'channels', label: 'Channels', href: '/channels', hint: 'Team chat and one chat per agent', anyOf: ['channels'] },
    { id: 'handoffs', label: 'Handoffs', href: '/handoffs', hint: 'How work moves between the team' },
    { id: 'capacity', label: 'Capacity', href: '/projects/capacity', hint: 'Who has room for new work', anyOf: ['capacity'], gated: 'capacity' }
  ],
  projects: [
    { id: 'all', label: 'All projects', href: '/projects', hint: 'Design stages, project details and decisions', anyOf: ['projects', 'project'] },
    { id: 'decisions', label: 'Decisions', href: '/projects/decisions', hint: 'Project decisions waiting for a choice', anyOf: ['decisions', 'decision'] },
    { id: 'promises', label: 'Promises', href: '/follow-ups/promises', hint: 'Due and blocked client promises', ownerOnly: true, anyOf: ['promises', 'promise'] },
    { id: 'capacity', label: 'Capacity', href: '/projects/capacity', hint: 'Who has room for new work', anyOf: ['capacity'], gated: 'capacity' }
  ],
  clients: [
    { id: 'clients', label: 'Clients', href: '/customers', hint: 'A timeline for every client', ownerOnly: true, anyOf: ['customers', 'customer'] },
    { id: 'enquiries', label: 'Enquiries', href: '/enquiries', hint: 'Website, referral and direct enquiries', anyOf: ['enquiries', 'enquiry'] },
    { id: 'questions', label: 'Questions', href: '/questions', hint: 'Customer questions waiting for an answer', ownerOnly: true, anyOf: ['questions', 'question'] },
    { id: 'follow-ups', label: 'Follow-ups', href: '/follow-ups', hint: 'Gentle nudges for open conversations', ownerOnly: true, anyOf: ['follow-ups', 'followup', 'followups'] },
    { id: 'bookings', label: 'Bookings', href: '/bookings', hint: 'Consultations, site visits and calls', anyOf: ['bookings', 'booking'] }
  ],
  money: [
    { id: 'finance', label: 'Finance', href: '/finance', hint: 'Income, expenses, margins and forecast' },
    { id: 'procurement', label: 'Procurement', href: '/sourcing', hint: 'Products, quotes, orders and delivery', anyOf: ['sourcing', 'products', 'procurement', 'quotes', 'orders', 'risks'] },
    { id: 'growth', label: 'Growth', href: '/growth', hint: 'Pipeline, marketing and own.site', ownerOnly: true }
  ],
  studio: [
    { id: 'studio', label: 'Overview', href: '/studio', hint: 'The systems behind the studio, in one place' },
    { id: 'own-site', label: 'own.site', href: '/own.site', hint: 'Website ideas and pages', ownerOnly: true, anyOf: ['own-site', 'site'] },
    { id: 'knowledge', label: 'Knowledge', href: '/knowledge', hint: 'Policies, guides and studio documents', anyOf: ['knowledge', 'documents'] },
    { id: 'templates', label: 'Templates', href: '/templates', hint: 'Approved client email templates', anyOf: ['templates', 'template'] },
    { id: 'team', label: 'Team', href: '/team', hint: 'Who works at the studio', ownerOnly: true, anyOf: ['team'] },
    { id: 'accounts', label: 'Accounts', href: '/accounts', hint: 'Members, permissions, client access and account security', anyOf: ['accounts'] },
    { id: 'integrations', label: 'Integrations', href: '/integrations', hint: 'Connections, mailboxes and settings', anyOf: ['integrations', 'sync'] },
    { id: 'ai', label: 'AI controls', href: '/studio/ai', hint: 'Which helpers can work on their own', ownerOnly: true, gated: 'studio-ai' },
    { id: 'services', label: 'Services & pricing', href: '/studio/services', hint: 'How the studio describes its services', ownerOnly: true, gated: 'studio-services' },
    { id: 'security', label: 'Security', href: '/security', hint: 'Passkeys, sessions and account security', anyOf: ['security', 'passkeys', 'sessions'] }
  ]
};

const CLIENT_TAB_IDS = ['clients', 'enquiries', 'questions', 'follow-ups', 'bookings'];
const MONEY_TAB_IDS = ['finance', 'procurement', 'growth'];

function checker({ owner, allowed }: DaybookNavInput) {
  return (rule: Rule = {}) => {
    if (rule.ownerOnly && !owner) return false;
    if (rule.gated && allowed && !allowed.has(rule.gated)) return false;
    if (!owner && rule.anyOf && allowed && allowed.size > 0) {
      return rule.anyOf.some((id) => allowed.has(id));
    }
    return true;
  };
}

function tabVisible(entry: NavEntry, allow: (rule?: Rule) => boolean, owner: boolean, section: DaybookPrimaryKey) {
  // Finance is also the staff Expenses page, so it stays visible for both roles.
  if (section === 'money' && entry.id === 'finance') return true;
  return allow(entry);
}

export function buildAppNav(input: DaybookNavInput): DaybookNav {
  const { owner } = input;
  const allow = checker(input);
  const clientsHref = owner ? '/customers' : '/enquiries';

  const primary: DaybookDestination[] = [
    { key: 'today', label: 'Today', href: '/' },
    { key: 'work', label: 'Work', href: '/work' },
    { key: 'projects', label: 'Projects', href: '/projects' },
    { key: 'clients', label: 'Clients', href: clientsHref },
    { key: 'money', label: 'Money', href: '/finance' },
    { key: 'studio', label: 'Studio', href: '/studio' }
  ];

  const tabs = Object.fromEntries(
    (Object.keys(SECTION_TABS) as DaybookPrimaryKey[]).map((section) => [
      section,
      SECTION_TABS[section]
        .filter((entry) => tabVisible(entry, allow, owner, section))
        .map((entry) => ({
          id: entry.id,
          label: section === 'money' && entry.id === 'finance' && !owner ? 'Expenses' : entry.label,
          href: entry.href,
          hint: entry.hint
        }))
    ])
  ) as Record<DaybookPrimaryKey, DaybookTab[]>;

  const ownerLabel = (section: DaybookPrimaryKey, entry: NavEntry) =>
    section === 'money' && entry.id === 'finance' && !owner ? 'Expenses' : entry.label;
  const groupFor: Record<DaybookPrimaryKey, string> = {
    today: 'Today', work: 'Work', projects: 'Projects', clients: 'Clients', money: 'Money', studio: 'Studio'
  };

  const jumps: DaybookLink[] = [];
  const seen = new Set<string>();
  const addJump = (link: DaybookLink) => {
    const key = `${link.href}|${link.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    jumps.push(link);
  };
  for (const destination of primary) {
    addJump({ label: destination.label, href: destination.href, hint: `Page · ${destination.label}`, group: 'Go to' });
  }
  for (const section of Object.keys(SECTION_TABS) as DaybookPrimaryKey[]) {
    for (const entry of SECTION_TABS[section]) {
      if (!tabVisible(entry, allow, owner, section)) continue;
      addJump({
        label: `${section === 'today' ? 'Today' : section.charAt(0).toUpperCase() + section.slice(1)} · ${ownerLabel(section, entry)}`,
        href: entry.href,
        hint: `Page section · ${entry.hint}`,
        group: 'Go to'
      });
    }
  }
  addJump({ label: 'Search records', href: '/search', hint: 'Find work, projects, clients, documents and more', group: 'Go to' });
  if (owner) {
    addJump({ label: 'Ask Robin', href: '/ask', hint: 'Ask Robin Banks a question in plain English', group: 'Go to' });
    addJump({ label: 'Studio activity', href: '/work/activity', hint: 'Live activity across the studio', group: 'Go to' });
  }

  // Mobile More sheet. Every page a member may open, grouped by the area of
  // work so each heading has one clear set of destinations and no duplicates.
  const find = (section: DaybookPrimaryKey, id: string) => SECTION_TABS[section].find((entry) => entry.id === id);
  const moreItem = (section: DaybookPrimaryKey, id: string): DaybookLink | null => {
    const entry = find(section, id);
    if (!entry || !tabVisible(entry, allow, owner, section)) return null;
    return { label: ownerLabel(section, entry), href: entry.href, hint: entry.hint, group: groupFor[section] };
  };
  const moreGroup = (label: string, links: (DaybookLink | null)[]) => {
    const items: DaybookLink[] = [];
    const used = new Set<string>();
    for (const link of links) {
      if (!link || used.has(link.href)) continue;
      used.add(link.href);
      items.push({ ...link, group: label });
    }
    return items.length ? { label, items } : null;
  };
  const more = [
    moreGroup('Work & planning', [
      owner ? moreItem('today', 'brief') : null,
      owner ? moreItem('today', 'approvals') : null,
      moreItem('work', 'queue'),
      moreItem('work', 'office'),
      moreItem('work', 'channels'),
      moreItem('work', 'handoffs'),
      moreItem('work', 'capacity')
    ]),
    moreGroup('Clients & projects', [
      moreItem('clients', 'clients'),
      moreItem('clients', 'enquiries'),
      moreItem('clients', 'questions'),
      moreItem('clients', 'follow-ups'),
      moreItem('clients', 'bookings'),
      moreItem('projects', 'decisions'),
      moreItem('projects', 'promises')
    ]),
    moreGroup('Money & orders', [
      moreItem('money', 'finance'),
      moreItem('money', 'procurement'),
      moreItem('money', 'growth')
    ]),
    moreGroup('Studio', [
      { label: 'Studio overview', href: '/studio', hint: 'The systems behind the studio', group: 'Studio' },
      moreItem('studio', 'own-site'),
      moreItem('studio', 'knowledge'),
      moreItem('studio', 'templates'),
      moreItem('studio', 'team'),
      moreItem('studio', 'integrations'),
      moreItem('studio', 'ai'),
      moreItem('studio', 'services'),
      moreItem('studio', 'security')
    ]),
    moreGroup('Records', [
      owner ? { label: 'Ask Robin', href: '/ask', hint: 'Ask Robin Banks a question', group: 'Records' } : null,
      { label: 'Search records', href: '/search', hint: 'Find work, projects and documents', group: 'Records' },
      owner ? { label: 'Studio activity', href: '/work/activity', hint: 'Live activity across the studio', group: 'Records' } : null
    ])
  ].filter((group): group is { label: string; items: DaybookLink[] } => group !== null);

  const mobile: DaybookNav['mobile'] = [
    { key: 'today', label: 'Today', href: '/' },
    { key: 'work', label: 'Work', href: '/work' },
    { key: 'projects', label: 'Projects', href: '/projects' },
    { key: 'clients', label: 'Clients', href: clientsHref }
  ];

  return { owner, primary, tabs, jumps, more, mobile };
}

const ACTIVE_TO_PRIMARY: Record<string, DaybookPrimaryKey> = {
  desk: 'today', today: 'today', brief: 'today', approvals: 'today',
  'work-queue': 'work', work: 'work', office: 'work', channels: 'work', handoffs: 'work',
  projects: 'projects', capacity: 'projects',
  customers: 'clients', clients: 'clients', enquiries: 'clients', questions: 'clients',
  'follow-ups': 'clients', bookings: 'clients',
  finance: 'money', sourcing: 'money', growth: 'money',
  studio: 'studio', 'own-site': 'studio', knowledge: 'studio', templates: 'studio', team: 'studio',
  integrations: 'studio', 'studio-ai': 'studio', 'studio-services': 'studio', security: 'studio'
};

/** Which primary destination is current for a page's active key. */
export function primaryForActive(active: string): DaybookPrimaryKey | null {
  return ACTIVE_TO_PRIMARY[active] ?? null;
}

/** The tab id that should be underlined for a page's active key. */
export function tabForActive(active: string): string | null {
  if (active === 'desk' || active === 'today') return 'today';
  if (active === 'brief') return 'brief';
  if (active === 'approvals') return 'approvals';
  if (active === 'work-queue' || active === 'work') return 'queue';
  if (active === 'office') return 'office';
  if (active === 'channels') return 'channels';
  if (active === 'handoffs') return 'handoffs';
  if (active === 'capacity') return 'capacity';
  if (active === 'projects') return 'all';
  if (active === 'customers') return 'clients';
  if (active === 'enquiries') return 'enquiries';
  if (active === 'questions') return 'questions';
  if (active === 'follow-ups') return 'follow-ups';
  if (active === 'bookings') return 'bookings';
  if (active === 'finance') return 'finance';
  if (active === 'sourcing') return 'procurement';
  if (active === 'growth') return 'growth';
  if (active === 'own-site') return 'own-site';
  if (active === 'knowledge') return 'knowledge';
  if (active === 'templates') return 'templates';
  if (active === 'team') return 'team';
  if (active === 'integrations') return 'integrations';
  if (active === 'studio-ai') return 'ai';
  if (active === 'studio-services') return 'services';
  if (active === 'security') return 'security';
  if (active === 'studio') return 'studio';
  return null;
}

/** Canonical path for a tab in a real page, with fallbacks when a role cannot open the first one. */
export function defaultTab(nav: Pick<DaybookNav, 'tabs'>, section: DaybookPrimaryKey): DaybookTab | null {
  return nav.tabs[section][0] ?? null;
}

/** Question-like prompts should open Robin first; plain words should search records first. */
export function looksLikeQuestion(text: string) {
  const value = text.trim();
  if (!value) return false;
  if (/[?]/.test(value)) return true;
  return /^(what|who|how|when|where|why|which|can|could|should|do|does|did|is|are|draft|summarise|summarize|tell|show|find|help)\b/i.test(value);
}
