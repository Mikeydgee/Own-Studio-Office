export const searchKindLabels = {
  task: 'Work',
  project: 'Projects',
  enquiry: 'Enquiries',
  customer: 'Customers',
  question: 'Questions',
  followup: 'Follow-ups',
  quote: 'Quotes',
  note: 'Notes',
  document: 'Knowledge',
  template: 'Templates',
  file: 'Files',
  lead: 'Leads'
} as const;

export type SearchKind = keyof typeof searchKindLabels;

/** One badge per group, so "Enquiries" never becomes "Enquirie". */
export const searchKindSingular: Record<SearchKind, string> = {
  task: 'Task', project: 'Project', enquiry: 'Enquiry', customer: 'Customer',
  question: 'Question', followup: 'Follow-up', quote: 'Quote', note: 'Note',
  document: 'Knowledge', template: 'Template', file: 'File', lead: 'Lead'
};

export interface SearchResult {
  id: string;
  kind: SearchKind;
  title: string;
  detail: string;
  at: string | null;
  href: string;
  /** Search-only source material omitted before the result goes to the browser. */
  searchable?: string;
}

export interface SearchGroup {
  kind: SearchKind;
  label: string;
  items: SearchResult[];
}

export const searchKindOrder: SearchKind[] = [
  'enquiry', 'customer', 'followup', 'question', 'quote',
  'task', 'project', 'note', 'document', 'template', 'file', 'lead'
];

/** Staff may search work, projects, website enquiries and company records.
 * Money and customer care stay private to the owner. */
const staffKinds = new Set<SearchKind>([
  'task', 'project', 'enquiry', 'note', 'document', 'template', 'file'
]);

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
export function buildSearchGroups(results: SearchResult[], query: string, owner: boolean, scope: SearchKind | 'all' = 'all'): SearchGroup[] {
  const term = query.trim();
  if (!term) return [];
  const allowed = owner ? new Set<SearchKind>(searchKindOrder) : staffKinds;
  return searchKindOrder.flatMap((kind) => {
    if (!allowed.has(kind) || (scope !== 'all' && scope !== kind)) return [];
    const items = results
      .filter((item) => item.kind === kind && matchesQuery(term, item.title, item.detail, item.searchable))
      .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
      .slice(0, 10)
      .map(({ searchable: _searchable, ...item }) => item);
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
    detail: 'eDesign · Ella Vator · Needs review · ceiling height missing', at: '2026-12-08T09:00:00Z',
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
  },
  {
    id: 'sample-document-refunds', kind: 'document', title: 'Refund and cancellation policy',
    detail: 'Policy · Approved · revision 3', at: '2026-11-28T10:00:00Z',
    href: '/preview?view=knowledge'
  },
  {
    id: 'sample-template-welcome', kind: 'template', title: 'New enquiry welcome',
    detail: 'First reply · Approved · version 2', at: '2026-11-30T10:00:00Z',
    href: '/preview?view=templates'
  },
  {
    id: 'sample-note-window', kind: 'note', title: 'Alex Sample · window seat',
    detail: 'Client wants the seat in oak, not painted. Check the supplier lead time.', at: '2026-12-09T16:00:00Z',
    href: '/preview?view=customer&name=Alex%20Sample'
  },
  {
    id: 'sample-quote-alex', kind: 'quote', title: 'Alex Sample · quote version 2',
    detail: '£24,000 · sent 5 December · valid until 4 January', at: '2026-12-05T10:00:00Z',
    href: '/preview?view=enquiries&enquiry=sample-enquiry-home#quote-documents'
  },
  {
    id: 'sample-customer-alex', kind: 'customer', title: 'Alex Sample',
    detail: 'alex@example.com · ENQ-024 · Residential', at: '2026-12-08T10:00:00Z',
    href: '/preview?view=customer&name=Alex%20Sample'
  }
];

export function demoSearch(query: string, scope: SearchKind | 'all' = 'all') {
  return buildSearchGroups(sampleResults, query, true, scope);
}
