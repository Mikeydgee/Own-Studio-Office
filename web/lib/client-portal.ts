import { issuedNumberPattern } from './issued-documents.ts';

export const paymentStatuses = ['not_set', 'deposit_due', 'deposit_paid', 'paid_in_full'] as const;
export type PaymentStatus = (typeof paymentStatuses)[number];

export const paymentLabels: Record<PaymentStatus, string> = {
  not_set: 'No payment update yet',
  deposit_due: 'Deposit due',
  deposit_paid: 'Deposit paid',
  paid_in_full: 'Paid in full'
};

export function isPaymentStatus(value: unknown): value is PaymentStatus {
  return typeof value === 'string' && (paymentStatuses as readonly string[]).includes(value);
}

export function paymentLabel(value: unknown): string {
  return isPaymentStatus(value) ? paymentLabels[value] : paymentLabels.not_set;
}

export const isPortalToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export interface PortalProject {
  id: string;
  title: string;
  payment_status: PaymentStatus;
  signoff_status: 'pending' | 'signed' | null;
  open_snags: number | null;
  source_enquiry_id?: string | null;
}

export interface PortalUpdate {
  id: string;
  title: string;
  note: string;
  image_url: string | null;
  created_at: string;
}

export interface PortalDecision {
  id: string;
  title: string;
  detail: string;
  needed_by: string | null;
}

export interface PortalQuote {
  version: number;
  status: string;
  sent_at: string | null;
}

export interface PortalDocument {
  id: string;
  number: string;
  title: string;
  version: number;
  issued_on: string;
  sent_at: string | null;
}

export interface PortalPaymentSummary {
  source: 'ledger';
  total_pence: number;
  settled_pence: number;
  outstanding_pence: number;
}

export interface ClientPortalData {
  project: {
    title: string;
    current_stage: number;
    progress: number;
    next_step: string;
    payment_status: PaymentStatus;
    payment_summary?: PortalPaymentSummary;
    signoff_status: 'pending' | 'signed' | null;
    can_sign: boolean;
    signoff_revision?: number;
    completed_on?: string;
  };
  updates: PortalUpdate[];
  decisions: PortalDecision[];
  quote: PortalQuote | null;
  documents: PortalDocument[];
}

const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value : null;

const optionalText = (value: unknown, max: number) =>
  typeof value === 'string' && value.length <= max ? value : null;

const whole = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;

// The RPC returns JSON. This projection is the second guard: only fields the
// client may see survive, even if the SQL projection changes later.
export function safePortal(value: unknown): ClientPortalData | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const project = raw.project;
  if (!project || typeof project !== 'object' || Array.isArray(project)) return null;
  const p = project as Record<string, unknown>;
  const title = text(p.title, 160);
  const stage = whole(p.current_stage, 0, 6);
  const progress = whole(p.progress, 0, 100);
  const nextStep = optionalText(p.next_step, 300);
  const signoffRevision = whole(p.signoff_revision, 1, 2_147_483_647);
  const completedOn = typeof p.completed_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.completed_on) ? p.completed_on : null;
  const signoff = p.signoff_status === 'pending' || p.signoff_status === 'signed' ? p.signoff_status : null;
  if (!title || stage === null || progress === null || nextStep === null) return null;

  let paymentSummary: PortalPaymentSummary | null = null;
  if (p.payment_summary && typeof p.payment_summary === 'object' && !Array.isArray(p.payment_summary)) {
    const summary = p.payment_summary as Record<string, unknown>;
    const total = whole(summary.total_pence, 0, 1_000_000_000_000);
    const settled = whole(summary.settled_pence, 0, 1_000_000_000_000);
    const outstanding = whole(summary.outstanding_pence, 0, 1_000_000_000_000);
    if (summary.source === 'ledger' && total !== null && settled !== null && outstanding !== null) {
      paymentSummary = { source: 'ledger', total_pence: total, settled_pence: settled, outstanding_pence: outstanding };
    }
  }

  const updates = Array.isArray(raw.updates) ? raw.updates.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const id = isUuid(row.id) ? row.id : null;
    const updateTitle = text(row.title, 160);
    const note = text(row.note, 2000);
    const created = typeof row.created_at === 'string' ? row.created_at : null;
    if (!id || !updateTitle || !note || !created) return [];
    const image = typeof row.image_url === 'string' && isPortalImageUrl(row.image_url) ? row.image_url : null;
    return [{ id, title: updateTitle, note, image_url: image, created_at: created }];
  }) : [];

  const decisions = Array.isArray(raw.decisions) ? raw.decisions.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const id = isUuid(row.id) ? row.id : null;
    const decisionTitle = text(row.title, 160);
    const detail = text(row.detail, 2000);
    if (!id || !decisionTitle || !detail) return [];
    return [{ id, title: decisionTitle, detail, needed_by: typeof row.needed_by === 'string' ? row.needed_by : null }];
  }) : [];

  let quote: PortalQuote | null = null;
  if (raw.quote && typeof raw.quote === 'object' && !Array.isArray(raw.quote)) {
    const q = raw.quote as Record<string, unknown>;
    const version = whole(q.version, 1, 999);
    const status = typeof q.status === 'string' ? q.status : null;
    if (version !== null && status) {
      quote = { version, status, sent_at: typeof q.sent_at === 'string' ? q.sent_at : null };
    }
  }

  const documents = Array.isArray(raw.documents) ? raw.documents.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const id = isUuid(row.id) ? row.id : null;
    const number = typeof row.number === 'string' && issuedNumberPattern.test(row.number) ? row.number : null;
    const documentTitle = text(row.title, 160);
    const version = whole(row.version, 1, 999);
    const issued = typeof row.issued_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.issued_on) ? row.issued_on : null;
    if (!id || !number || !documentTitle || version === null || !issued) return [];
    return [{
      id, number, title: documentTitle, version, issued_on: issued,
      sent_at: typeof row.sent_at === 'string' ? row.sent_at : null
    }];
  }) : [];

  return {
    project: {
      title,
      current_stage: stage,
      progress,
      next_step: nextStep,
      payment_status: isPaymentStatus(p.payment_status) ? p.payment_status : 'not_set',
      ...(paymentSummary ? { payment_summary: paymentSummary } : {}),
      signoff_status: signoff,
      can_sign: p.can_sign === true,
      ...(signoffRevision !== null ? { signoff_revision: signoffRevision } : {}),
      ...(signoff === 'signed' && completedOn ? { completed_on: completedOn } : {})
    },
    updates,
    decisions,
    quote,
    documents
  };
}

export function canClientSign(project: Pick<ClientPortalData['project'], 'signoff_status' | 'can_sign'>): boolean {
  return project.signoff_status === 'pending' && project.can_sign;
}

const pounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });

/** J-15: show the ledger label and the outstanding balance when the ledger sets the status. */
export function portalPaymentText(
  project: Pick<ClientPortalData['project'], 'payment_status' | 'payment_summary'>
): string {
  const label = paymentLabel(project.payment_status);
  const summary = project.payment_summary;
  if (!summary) return label;
  return `${label} · ${pounds.format(summary.outstanding_pence / 100)} outstanding`;
}

export type ClientReadResult<T> =
  | { state: 'ready'; data: T }
  | { state: 'missing' }
  | { state: 'unavailable' };

/** UI-13: a failed RPC is not the same as an invalid, revoked or absent link. */
export function classifyClientRead<T>(result: { data: T | null | undefined; error: unknown }): ClientReadResult<T> {
  if (result.error) return { state: 'unavailable' };
  if (result.data === null || result.data === undefined) return { state: 'missing' };
  return { state: 'ready', data: result.data };
}

export function isPortalImageUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && Boolean(url.hostname)
      && (!url.port || url.port === '443');
  } catch {
    return false;
  }
}

export function portalImagePath(token: string, update: string): string {
  return `/client/${token}/photo/${update}`;
}

export function portalDocumentPath(token: string, document: string): string {
  return `/client/${token}/document/${document}`;
}

// The public image route fetches a staff-supplied URL. It must never reach a
// loopback or private address, including an IPv4 address embedded in IPv6.
export function isPublicAddress(address: string): boolean {
  const lower = address.toLowerCase();
  if (/^::ffff:(\d+\.\d+\.\d+\.\d+)$/.test(lower)) {
    return isPublicAddress(lower.replace('::ffff:', ''));
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(lower)) {
    const [a, b] = lower.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a >= 224) return false;
    return true;
  }
  if (!lower.includes(':')) return false;
  if (lower === '::' || lower === '::1') return false;
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return false;
  if (/^fe[89ab][0-9a-f]:/.test(lower)) return false;
  if (/^ff[0-9a-f]{2}:/.test(lower)) return false;
  if (/^2001:db8:/.test(lower)) return false;
  return true;
}

export const portalNotices: Record<string, string> = {
  approved: 'Decision approved. The studio can see your answer.',
  declined: 'Decision declined. The studio can see your answer.',
  signed: 'Thank you. The project is signed off.',
  'signoff-changed': 'Sign-off was not saved. Review the project again or ask the studio to confirm all snags are closed.',
  invalid: 'That action could not be completed. Check the details and try again.'
};

export const portalNoticeIsError = (code: string | undefined) => code === 'invalid' || code === 'signoff-changed';
