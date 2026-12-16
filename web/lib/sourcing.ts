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
