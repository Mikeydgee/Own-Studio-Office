export const sourcingStatuses = ['proposed', 'sample_ordered', 'approved', 'declined', 'ordered', 'delivered', 'installed'] as const;
export type SourcingStatus = (typeof sourcingStatuses)[number];

export interface SourcingItem {
  id: string;
  terms_revision?: number;
  decision_revision?: number | null;
  decision_history?: {
    revision: number;
    source: 'client_link' | 'studio';
    outcome: 'approved' | 'declined';
    actor: string;
    decided_at: string;
    shown_terms: Pick<SourcingItem, 'title' | 'room' | 'supplier' | 'quantity' | 'finish' | 'price_pence' | 'lead_time'>;
  }[];
  project_id: string;
  room: string;
  title: string;
  url: string;
  image_url: string | null;
  supplier: string | null;
  price_pence: number | null;
  lead_time: string | null;
  quantity: number;
  finish: string | null;
  needed_on: string | null;
  expected_on: string | null;
  delivery_confirmed_on: string | null;
  committed_on: string | null;
  decision_id: string | null;
  status: SourcingStatus;
  order_ref: string | null;
  client_note: string | null;
  decided_at: string | null;
  decided_by_name: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
}

export interface SourcingProject {
  id: string;
  title: string;
}

export interface SourcingDecisionOption {
  id: string;
  project_id: string;
  title: string;
  status: string;
}

export const sourcingStatusLabel: Record<SourcingStatus, string> = {
  proposed: 'Proposed',
  sample_ordered: 'Sample ordered',
  approved: 'Approved',
  declined: 'Declined',
  ordered: 'Ordered',
  delivered: 'Delivered',
  installed: 'Installed'
};

export const sourcingTransitions: Record<SourcingStatus, SourcingStatus[]> = {
  proposed: ['sample_ordered', 'approved', 'declined'],
  sample_ordered: ['approved', 'declined'],
  approved: ['ordered', 'sample_ordered'],
  ordered: ['delivered'],
  delivered: ['installed'],
  installed: [],
  declined: []
};

export function canAdvanceSourcing(from: SourcingStatus, to: SourcingStatus) {
  return sourcingTransitions[from].includes(to);
}

export function canDecideSourcing(status: SourcingStatus) {
  return status === 'proposed' || status === 'sample_ordered';
}

export function canOrderSourcing(status: SourcingStatus) {
  return status === 'approved';
}

export function hasCurrentSourcingApproval(item: Pick<SourcingItem, 'status' | 'terms_revision' | 'decision_revision'>) {
  return canOrderSourcing(item.status) && item.terms_revision != null && item.decision_revision === item.terms_revision;
}

export function canLinkSourcingDecision(status: string) {
  return status === 'open' || status === 'approved';
}

export function isSourcingStatus(value: string): value is SourcingStatus {
  return Object.prototype.hasOwnProperty.call(sourcingStatusLabel, value);
}

export function sourcingStatusTone(status: SourcingStatus) {
  if (status === 'declined') return 'failed';
  if (status === 'approved' || status === 'delivered' || status === 'installed') return 'done';
  if (status === 'sample_ordered' || status === 'ordered') return 'review';
  return undefined;
}

export function sourcingDecisionLabel(status: SourcingStatus) {
  return status === 'declined' ? 'Declined' : 'Approved';
}

export function formatSourcingPrice(pence: number | null) {
  return pence === null
    ? 'Price to confirm'
    : new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
}

const sourcingDateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

export function formatSourcingDate(value: string | null) {
  if (!value) return 'To confirm';
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) ? sourcingDateFormatter.format(date) : 'To confirm';
}

export function sourcingToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
}

export function isSourcingDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function sourcingLinePence(item: Pick<SourcingItem, 'price_pence' | 'quantity'>) {
  return item.price_pence === null ? null : item.price_pence * item.quantity;
}

export function formatSourcingLine(item: Pick<SourcingItem, 'price_pence' | 'quantity'>) {
  return formatSourcingPrice(sourcingLinePence(item));
}

export function formatSourcingQuantity(item: Pick<SourcingItem, 'price_pence' | 'quantity'>) {
  return item.price_pence === null
    ? `${item.quantity} × price to confirm`
    : `${item.quantity} × ${formatSourcingPrice(item.price_pence)}`;
}

export function formatSourcingTotal(pence: number, unpriced = 0) {
  if (unpriced > 0) {
    return pence > 0
      ? `${formatSourcingPrice(pence)} + ${unpriced} to confirm`
      : 'Price to confirm';
  }
  return formatSourcingPrice(pence);
}

export function sourcingLate(item: SourcingItem, today: string) {
  if (item.voided_at || item.status === 'declined' || item.status === 'delivered' || item.status === 'installed') return false;
  if (item.needed_on && item.needed_on < today) return true;
  return Boolean(item.expected_on && item.needed_on && item.expected_on > item.needed_on);
}

export function sourcingLateReason(item: SourcingItem, today: string) {
  if (!sourcingLate(item, today)) return null;
  if (item.expected_on && item.needed_on && item.expected_on > item.needed_on) {
    return 'Expected arrival is after the needed-on-site date.';
  }
  return 'Needed-on-site date has passed.';
}

export function sourcingDeliveryUnconfirmed(item: SourcingItem) {
  return !item.voided_at && item.status === 'ordered' && !item.delivery_confirmed_on;
}

export function sourcingDeliveryLabel(item: SourcingItem) {
  if (item.delivery_confirmed_on) return `Confirmed ${formatSourcingDate(item.delivery_confirmed_on)}`;
  if (item.status === 'ordered') return 'Not confirmed';
  if (item.status === 'delivered') return 'Delivered';
  if (item.status === 'installed') return 'Installed';
  if (item.status === 'declined') return 'Not ordered';
  return 'To confirm';
}

export interface ProcurementSummary {
  open: number;
  late: number;
  unconfirmed: number;
  committedPence: number;
  committedUnpriced: number;
}

export function procurementSummary(items: SourcingItem[], today: string): ProcurementSummary {
  const openStatuses = new Set<SourcingStatus>(['proposed', 'sample_ordered', 'approved', 'ordered']);
  const active = items.filter((item) => !item.voided_at && item.status !== 'declined');
  const open = active.filter((item) => openStatuses.has(item.status));
  const committed = active.filter((item) =>
    item.status === 'ordered' || item.status === 'delivered' || item.status === 'installed');
  return {
    open: open.length,
    late: open.filter((item) => sourcingLate(item, today)).length,
    unconfirmed: active.filter(sourcingDeliveryUnconfirmed).length,
    committedPence: committed.reduce((sum, item) => sum + (sourcingLinePence(item) ?? 0), 0),
    committedUnpriced: committed.filter((item) => item.price_pence === null).length
  };
}

export interface BuyingGroup {
  supplier: string;
  items: SourcingItem[];
  totalPence: number;
  unpriced: number;
}

export function buyingGroups(items: SourcingItem[]): BuyingGroup[] {
  const groups = new Map<string, SourcingItem[]>();
  for (const item of items) {
    if (item.voided_at || item.status === 'declined') continue;
    const supplier = item.supplier?.trim() || 'Supplier to confirm';
    const group = groups.get(supplier) ?? [];
    group.push(item);
    groups.set(supplier, group);
  }
  return [...groups.entries()].map(([supplier, group]) => ({
    supplier,
    items: group.sort((a, b) =>
      (a.needed_on ?? '9999-12-31').localeCompare(b.needed_on ?? '9999-12-31') ||
      a.room.localeCompare(b.room) || a.title.localeCompare(b.title)),
    totalPence: group.reduce((sum, item) => sum + (sourcingLinePence(item) ?? 0), 0),
    unpriced: group.filter((item) => item.price_pence === null).length
  })).sort((a, b) => b.totalPence - a.totalPence || a.supplier.localeCompare(b.supplier));
}

export function priceToPence(raw: string | null | undefined, currency?: string | null) {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;
  const pounds = text.includes('£');
  const code = (currency ?? '').trim().toUpperCase();
  if (code && code !== 'GBP' && code !== '£') return null;
  if (!code && !pounds) return null;
  const number = text.replace(/[£,\s]|GBP/gi, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(number)) return null;
  const [whole, fraction = ''] = number.split('.');
  const pence = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(pence) && pence <= 100_000_000 ? pence : null;
}

export type SourcingFilter = 'all' | 'open' | 'late' | 'unconfirmed' | 'committed';

export const sourcingFilterLabels: Record<SourcingFilter, string> = {
  all: 'All items',
  open: 'Open items',
  late: 'Late',
  unconfirmed: 'Delivery not confirmed',
  committed: 'Committed value'
};

export function isSourcingFilter(value: string): value is SourcingFilter {
  return Object.hasOwn(sourcingFilterLabels, value);
}

export function parseSourcingFilter(value: unknown): SourcingFilter {
  return typeof value === 'string' && isSourcingFilter(value) ? value : 'all';
}

export type SourcingPanel = 'details' | 'review' | 'edit' | 'order' | 'advance' | 'void' | 'share' | 'add';

export const sourcingPanels: SourcingPanel[] = ['details', 'review', 'edit', 'order', 'advance', 'void', 'share', 'add'];

export function isSourcingPanel(value: string): value is SourcingPanel {
  return (sourcingPanels as string[]).includes(value);
}

export function parseSourcingPanel(value: unknown): SourcingPanel | null {
  return typeof value === 'string' && isSourcingPanel(value) ? value : null;
}

export interface ProcurementTotalRule {
  key: Exclude<SourcingFilter, 'all'>;
  label: string;
  short: string;
  rule: string;
}

/** What each summary figure counts, in the same order as the tiles. */
export const procurementTotalsHelp: ProcurementTotalRule[] = [
  {
    key: 'open', label: 'Open items', short: 'Not declined or done',
    rule: 'Proposed, sample ordered, approved or ordered items that are not declined or voided.'
  },
  {
    key: 'late', label: 'Late', short: 'Needed soon or now overdue',
    rule: 'Open items whose needed-on-site date has passed, or whose expected arrival is after the needed-on-site date.'
  },
  {
    key: 'unconfirmed', label: 'Delivery not confirmed', short: 'Ordered, no date yet',
    rule: 'Ordered items with no supplier delivery confirmation date recorded.'
  },
  {
    key: 'committed', label: 'Committed value', short: 'Ordered and beyond',
    rule: 'Line totals (price × quantity) for ordered, delivered and installed items. Unpriced items are counted separately.'
  }
];

const openSourcingStatuses = new Set<SourcingStatus>(['proposed', 'sample_ordered', 'approved', 'ordered']);
const committedSourcingStatuses = new Set<SourcingStatus>(['ordered', 'delivered', 'installed']);

export function sourcingMatchesFilter(item: SourcingItem, filter: SourcingFilter, today: string) {
  if (item.voided_at) return false;
  if (filter === 'all') return true;
  if (filter === 'open') return item.status !== 'declined' && openSourcingStatuses.has(item.status);
  if (filter === 'late') return sourcingLate(item, today);
  if (filter === 'unconfirmed') return sourcingDeliveryUnconfirmed(item);
  return item.status !== 'declined' && committedSourcingStatuses.has(item.status);
}

export function procurementFilterItems(items: SourcingItem[], filter: SourcingFilter, today: string) {
  return items.filter((item) => sourcingMatchesFilter(item, filter, today));
}

export interface SourcingMissingDetail {
  key: 'supplier' | 'price' | 'needed_on' | 'finish';
  label: string;
  core: boolean;
}

/** Short, plain labels for the details still missing on an active item. */
export function sourcingMissingDetails(
  item: Pick<SourcingItem, 'supplier' | 'price_pence' | 'needed_on' | 'finish' | 'voided_at' | 'status'>
): SourcingMissingDetail[] {
  if (item.voided_at || item.status === 'declined') return [];
  const missing: SourcingMissingDetail[] = [];
  if (!item.supplier?.trim()) missing.push({ key: 'supplier', label: 'Supplier to confirm', core: true });
  if (item.price_pence === null) missing.push({ key: 'price', label: 'Price to confirm', core: true });
  if (!item.needed_on) missing.push({ key: 'needed_on', label: 'Needed-on-site date to confirm', core: true });
  if (!item.finish?.trim()) missing.push({ key: 'finish', label: 'Finish to confirm', core: false });
  return missing;
}

export interface SourcingDecisionFlag {
  state: 'open' | 'declined' | 'withdrawn' | 'unavailable';
  label: string;
  blockOrder: boolean;
}

type DecisionLike = Pick<SourcingDecisionOption, 'title' | 'status'>;

/**
 * The routing from an item to its linked client decision. An item may be
 * ordered only after the linked decision is approved; an open, declined or
 * withdrawn decision blocks ordering and says why in plain words.
 */
export function sourcingDecisionFlag(
  item: Pick<SourcingItem, 'decision_id' | 'voided_at' | 'status'>,
  decision: DecisionLike | null | undefined
): SourcingDecisionFlag | null {
  if (!item.decision_id || item.voided_at) return null;
  const beforeOrder = item.status === 'proposed' || item.status === 'sample_ordered' || item.status === 'approved';
  if (!decision) {
    return {
      state: 'unavailable', blockOrder: beforeOrder,
      label: beforeOrder
        ? 'The linked decision could not be checked. Ordering is paused until it loads.'
        : 'The linked decision could not be checked.'
    };
  }
  if (decision.status === 'approved') return null;
  if (decision.status === 'open') {
    return {
      state: 'open', blockOrder: beforeOrder,
      label: beforeOrder
        ? `Waiting on the client decision “${decision.title}” before this can be ordered.`
        : `Linked client decision “${decision.title}” is still open.`
    };
  }
  if (decision.status === 'declined') {
    return {
      state: 'declined', blockOrder: beforeOrder,
      label: beforeOrder
        ? `The linked decision “${decision.title}” was declined. Review this item before ordering.`
        : `The linked decision “${decision.title}” was declined.`
    };
  }
  return {
    state: 'withdrawn', blockOrder: beforeOrder,
    label: beforeOrder
      ? `The linked decision “${decision.title}” was withdrawn. Review this item before ordering.`
      : `The linked decision “${decision.title}” was withdrawn.`
  };
}

export interface SourcingNextStep {
  key: 'voided' | 'declined' | 'installed' | 'decision' | 'details' | 'review' | 'sample' | 'order' | 'delivery' | 'deliver' | 'install';
  label: string;
  text: string;
  tone: 'now' | 'wait' | 'clear';
  panel?: SourcingPanel;
  href?: string;
  blocked?: boolean;
}

function plainList(parts: string[]) {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** One plain next step per item, with the primary action that carries it out. */
export function sourcingNextStep(
  item: SourcingItem,
  decision: DecisionLike | null | undefined
): SourcingNextStep {
  if (item.voided_at) {
    return {
      key: 'voided', label: '', tone: 'clear',
      text: 'Voided. This row is hidden from the active schedule and the client share link.'
    };
  }
  if (item.status === 'declined') {
    return { key: 'declined', label: 'Open item', tone: 'clear', panel: 'details', text: 'Declined. No order will be placed for this item.' };
  }
  const flag = sourcingDecisionFlag(item, decision);
  if (flag?.blockOrder) {
    return {
      key: 'decision',
      label: flag.state === 'unavailable' ? 'Check decisions' : 'Open decision',
      text: flag.label, tone: 'wait', blocked: true,
      ...(flag.state === 'unavailable' ? { panel: 'details' as const } : { href: `/projects/${item.project_id}#decision-${item.decision_id}` })
    };
  }
  const missing = sourcingMissingDetails(item);
  const core = missing.filter((detail) => detail.core);
  const missingWords = (core.length ? core : missing).map((detail) => detail.label.replace(/ to confirm$/, '').toLowerCase());
  if (item.status === 'installed') {
    return { key: 'installed', label: 'Open item', tone: 'clear', panel: 'details', text: 'Installed. This item is complete.' };
  }
  if (item.status === 'proposed') {
    if (missing.length) {
      return {
        key: 'details', label: 'Add details', tone: 'now', panel: 'edit',
        text: `Add the ${plainList(missingWords)} so the team can review this item and order it.`
      };
    }
    return {
      key: 'review', label: 'Review and approve', tone: 'now', panel: 'review',
      text: 'Check the details, then approve or decline it, or mark a sample as ordered.'
    };
  }
  if (item.status === 'sample_ordered') {
    if (missing.length) {
      return {
        key: 'details', label: 'Add details', tone: 'now', panel: 'edit',
        text: `Add the ${plainList(missingWords)} so the team can order it when the sample is approved.`
      };
    }
    return {
      key: 'sample', label: 'Review sample', tone: 'now', panel: 'review',
      text: 'Sample ordered. When it arrives, approve or decline this item.'
    };
  }
  if (item.status === 'approved') {
    if (core.length) {
      return {
        key: 'details', label: 'Add details', tone: 'now', panel: 'edit',
        text: `Add the ${plainList(missingWords)} before ordering this item.`
      };
    }
    return {
      key: 'order', label: 'Record order', tone: 'now', panel: 'order',
      text: 'Ready to order. Record the supplier order reference, commitment date and expected arrival.'
    };
  }
  if (item.status === 'ordered') {
    if (!item.delivery_confirmed_on) {
      return {
        key: 'delivery', label: 'Record delivery date', tone: 'now', panel: 'edit',
        text: 'Ask the supplier to confirm delivery, then record the confirmed date. The buying view flags this until then.'
      };
    }
    return {
      key: 'deliver', label: 'Mark delivered', tone: 'now', panel: 'advance',
      text: 'Delivery is confirmed. Mark delivered when the item arrives.'
    };
  }
  return {
    key: 'install', label: 'Mark installed', tone: 'now', panel: 'advance',
    text: 'Delivered. Mark installed when the work is complete.'
  };
}

export interface SourcingSharePreviewItem {
  id: string;
  room: string;
  title: string;
  supplier: string | null;
  quantity: number;
  finish: string | null;
  status: SourcingStatus;
}

/** The fields the client share board may reveal. Never schedule dates, decisions or void data. */
export function sourcingSharePreview(items: SourcingItem[]): SourcingSharePreviewItem[] {
  return items
    .filter((item) => !item.voided_at)
    .map((item) => ({
      id: item.id, room: item.room, title: item.title, supplier: item.supplier,
      quantity: item.quantity, finish: item.finish, status: item.status
    }))
    .sort((a, b) => a.room.localeCompare(b.room) || a.title.localeCompare(b.title));
}

const sourcingExpiryFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

export function formatSourcingExpiry(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? sourcingExpiryFormatter.format(date) : null;
}

/** Build a /sourcing URL that keeps the project focus and active filter. */
export function sourcingHref({ project, filter = 'all', item, panel }: {
  project?: string | null; filter?: SourcingFilter; item?: string | null; panel?: SourcingPanel | null;
}) {
  const query = new URLSearchParams();
  if (project) query.set('project', project);
  if (filter !== 'all') query.set('filter', filter);
  if (panel === 'share' && item) {
    query.set('item', item);
    query.set('panel', 'share');
  } else if (panel === 'share' && project) query.set('panel', 'share');
  else if (panel === 'add') query.set('panel', 'add');
  else if (item && panel) {
    query.set('item', item);
    query.set('panel', panel);
  }
  const search = query.toString();
  return `/sourcing${search ? `?${search}` : ''}`;
}
