export const searchKindLabels = {
  task: 'Work',
  project: 'Projects',
  enquiry: 'Enquiries',
  question: 'Questions',
  followup: 'Follow-ups',
  lead: 'Leads'
} as const;

export type SearchKind = keyof typeof searchKindLabels;

export interface SearchResult {
  id: string;
  kind: SearchKind;
  title: string;
  detail: string;
  at: string | null;
  href: string;
}

export interface SearchGroup {
  kind: SearchKind;
  label: string;
  items: SearchResult[];
}

export const searchKindOrder: SearchKind[] = ['enquiry', 'followup', 'question', 'task', 'project', 'lead'];

/** Staff may search work, projects and website enquiries. Commercial records stay private. */
const staffKinds = new Set<SearchKind>(['task', 'project', 'enquiry']);

export const searchExamples = ['Alex Sample', 'garden room', 'quote', 'bedroom brief', 'window seat'];

export function searchHref(query: string) {
  const text = query.trim().slice(0, 80);
  return text ? `/search?${new URLSearchParams({ q: text }).toString()}` : '/search';
}

export function matchesQuery(query: string, ...fields: (string | null | undefined)[]) {
  const term = query.trim().toLowerCase();
  if (!term) return false;
  return fields.some((field) => (field ?? '').toLowerCase().includes(term));
}

/** Group the matching records, hide owner-only kinds from staff, and cap each list. */
export function buildSearchGroups(results: SearchResult[], query: string, owner: boolean): SearchGroup[] {
  const term = query.trim();
  if (!term) return [];
  const allowed = owner ? new Set<SearchKind>(searchKindOrder) : staffKinds;
  return searchKindOrder.flatMap((kind) => {
    if (!allowed.has(kind)) return [];
    const items = results
      .filter((item) => item.kind === kind && matchesQuery(term, item.title, item.detail))
      .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
      .slice(0, 10);
    return items.length ? [{ kind, label: searchKindLabels[kind], items }] : [];
  });
}

const sampleResults: SearchResult[] = [
  {
    id: 'sample-enquiry-home', kind: 'enquiry', title: 'Alex Sample',
    detail: 'ENQ-024 · Residential · New', at: '2026-12-08T10:00:00Z',
    href: '/preview?view=enquiries&enquiry=sample-enquiry-home#enquiry-detail'
  },
  {
    id: 'sample-enquiry-retail', kind: 'enquiry', title: 'Sam Sample',
    detail: 'ENQ-025 · Commercial · New', at: '2026-12-07T10:00:00Z',
    href: '/preview?view=enquiries&enquiry=sample-enquiry-retail#enquiry-detail'
  },
  {
    id: 'sample-followup-alex', kind: 'followup', title: 'Alex Sample',
    detail: 'Waiting on a reply · Asked whether the first consultation is charged', at: '2026-12-09',
    href: '/preview?view=follow-ups#due'
  },
  {
    id: 'sample-question-fees', kind: 'question', title: 'Do you charge for the first consultation?',
    detail: 'Waiting on you · Pricing and payment', at: '2026-12-09T09:20:00Z',
    href: '/preview?view=questions#waiting'
  },
  {
    id: 'sample-brief', kind: 'task', title: 'Review the bedroom brief',
    detail: 'eDesign · Pam · Needs review · ceiling height missing', at: '2026-12-08T09:00:00Z',
    href: '/preview?task=sample-brief#review'
  },
  {
    id: 'sample-residential', kind: 'project', title: 'Garden Room Residence',
    detail: 'Residential · West Bridgford, Nottingham · 3D Visualisation', at: '2026-12-10T10:00:00Z',
    href: '/preview?view=projects&project=sample-residential'
  },
  {
    id: 'sample-lead-garden', kind: 'lead', title: 'Garden room, West Bridgford',
    detail: 'Scoping · £18,500 · Website · Send the fee proposal', at: '2026-12-10T10:00:00Z',
    href: '/preview?view=growth#pipeline'
  },
  {
    id: 'sample-lead-office', kind: 'lead', title: 'Office refresh, Nottingham',
    detail: 'Lost · £15,000 · Google search · Our reply took four days', at: '2026-11-20T10:00:00Z',
    href: '/preview?view=growth#missed'
  }
];

export function demoSearch(query: string) {
  return buildSearchGroups(sampleResults, query, true);
}
