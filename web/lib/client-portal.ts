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

/** Payment status shown to clients: derived from Finance ledger invoices in SQL. */
export const ledgerPaymentStatuses = ['not_set', 'payment_due', 'part_paid', 'paid_in_full'] as const;
export type LedgerPaymentStatus = (typeof ledgerPaymentStatuses)[number];
export type PortalPaymentStatus = PaymentStatus | LedgerPaymentStatus;

export const portalPaymentLabels: Record<PortalPaymentStatus, string> = {
  ...paymentLabels,
  payment_due: 'Invoices issued — payment due',
  part_paid: 'Part paid'
};

export function isPortalPaymentStatus(value: unknown): value is PortalPaymentStatus {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(portalPaymentLabels, value);
}

export function portalPaymentLabel(value: unknown): string {
  return isPortalPaymentStatus(value) ? portalPaymentLabels[value] : portalPaymentLabels.not_set;
}

/** Distinguish a read outage from an invalid or expired capability link. */
export function portalOutcome(input: { error?: unknown; data?: unknown }): 'ok' | 'not-found' | 'unavailable' {
  if (input.error) return 'unavailable';
  if (input.data === null || input.data === undefined) return 'not-found';
  return 'ok';
}

export const isPortalToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export interface PortalProject {
  id: string;
  title: string;
  payment_status: PortalPaymentStatus;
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
    payment_status: PortalPaymentStatus;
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
  const stage = whole(p.current_stage, 0, 31);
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
      payment_status: isPortalPaymentStatus(p.payment_status) ? p.payment_status : 'not_set',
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
  const label = portalPaymentLabel(project.payment_status);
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
function parseIpv4(value: string): number[] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? octets : null;
}

function ipv4IsPublic([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return false;                       // this network, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false;                       // carrier-grade NAT
  if (a === 169 && b === 254) return false;                                 // link-local
  if (a === 172 && b >= 16 && b <= 31) return false;                        // private
  if (a === 192 && b === 0 && c === 0) return false;                        // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return false;                        // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false;                      // 6to4 relay anycast
  if (a === 192 && b === 168) return false;                                 // private
  if (a === 198 && (b === 18 || b === 19)) return false;                    // benchmarking
  if (a === 198 && b === 51 && c === 100) return false;                     // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false;                      // TEST-NET-3
  if (a >= 224) return false;                                               // multicast and reserved
  return true;
}

function parseIpv6(value: string): number[] | null {
  let text = value.toLowerCase();
  if (text.includes('%')) text = text.slice(0, text.indexOf('%'));
  let tail: number[] = [];
  const lastColon = text.lastIndexOf(':');
  if (lastColon >= 0 && text.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4(text.slice(lastColon + 1));
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    text = text.slice(0, lastColon + 1);
    if (text.endsWith(':') && !text.endsWith('::')) text = text.slice(0, -1);
    else if (text === '::') text = '::';
    else text = text.replace(/:$/, ':');
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(':') : []);
  const left = parse(halves[0]);
  const right = halves.length === 2 ? parse(halves[1]) : [];
  const total = left.length + right.length + tail.length;
  if (halves.length === 1 && total !== 8) return null;
  if (halves.length === 2 && total > 7) return null;
  const fill = halves.length === 2 ? 8 - total : 0;
  const groups = [...left, ...Array<string>(fill).fill('0'), ...right];
  if (groups.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  const hextets = [...groups.map((part) => parseInt(part, 16)), ...tail];
  return hextets.length === 8 ? hextets : null;
}

function ipv6IsPublic(h: number[]): boolean {
  const embeddedV4 = () => [h[6] >> 8, h[6] & 255, h[7] >> 8, h[7] & 255];
  const zeroPrefix = (n: number) => h.slice(0, n).every((part) => part === 0);
  if (zeroPrefix(8)) return false;                                          // ::
  if (zeroPrefix(7) && h[7] === 1) return false;                            // ::1
  if (zeroPrefix(5) && (h[5] === 0xffff || h[5] === 0)) {                   // IPv4-mapped and IPv4-compatible
    return ipv4IsPublic(embeddedV4());
  }
  if (h[0] === 0x64 && h[1] === 0xff9b) return false;                       // NAT64 well-known + local-use (64:ff9b::/96, 64:ff9b:1::/48)
  if (h[0] === 0x2002) return false;                                        // 6to4 2002::/16
  if (h[0] === 0x2001 && h[1] === 0x0000) return false;                     // Teredo 2001::/32
  if (h[0] === 0x2001 && h[1] === 0x0002) return false;                     // benchmarking 2001:2::/48
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false;                     // documentation 2001:db8::/32
  if (h[0] === 0x2001 && (h[1] === 0x0010 || h[1] === 0x0020) && (h[2] & 0xfff0) === 0) return false; // ORCHID
  if (h[0] === 0x3fff && (h[1] & 0xf000) === 0) return false;               // documentation 3fff::/20
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return false; // discard-only 100::/64
  if ((h[0] & 0xfe00) === 0xfc00) return false;                             // unique local fc00::/7
  if ((h[0] & 0xffc0) === 0xfe80) return false;                             // link-local fe80::/10
  if ((h[0] & 0xffc0) === 0xfec0) return false;                             // site-local fec0::/10
  if ((h[0] & 0xff00) === 0xff00) return false;                             // multicast ff00::/8
  return true;
}

/**
 * True only for globally routable unicast addresses. Private, loopback,
 * link-local, carrier-grade NAT, multicast, documentation, benchmarking,
 * IPv4-mapped and IPv4-embedded transition prefixes (NAT64, 6to4, Teredo)
 * are refused so the image proxy cannot be steered at internal or special
 * purpose networks.
 */
export function isPublicAddress(address: string): boolean {
  const lower = address.trim().toLowerCase();
  const v4 = parseIpv4(lower);
  if (v4) return ipv4IsPublic(v4);
  if (!lower.includes(':')) return false;
  const v6 = parseIpv6(lower);
  return v6 ? ipv6IsPublic(v6) : false;
}

export const portalNotices: Record<string, string> = {
  approved: 'Decision approved. The studio can see your answer.',
  declined: 'Decision declined. The studio can see your answer.',
  signed: 'Thank you. The project is signed off.',
  'signoff-changed': 'Sign-off was not saved. Review the project again or ask the studio to confirm all snags are closed.',
  invalid: 'That action could not be completed. Check the details and try again.'
};

export const portalNoticeIsError = (code: string | undefined) => code === 'invalid' || code === 'signoff-changed';

export interface ClientLinkPreview {
  title: string;
  stage: string;
  progress: number;
  nextStep: string | null;
  payment: string;
  signoff: string;
  updates: { title: string; note: string; date: string; hasPhoto: boolean }[];
  decisions: { title: string; detail: string; neededBy: string | null }[];
}

const previewDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

/**
 * Exactly what the client link shows, built only from client-designated fields.
 * Hidden updates, hidden or closed decisions, internal notes, costs, supplier
 * data and staff-only fields are dropped here before any preview renders.
 */
export function clientLinkPreview(input: {
  project: {
    title: string; current_stage: number; progress: number;
    payment_status: unknown; signoff_status: 'pending' | 'signed' | null;
  };
  stageLabels: readonly string[];
  /** Ledger-derived payment status from the server; undefined keeps the legacy value for pure previews. */
  paymentStatus?: unknown;
  nextStep: string | null | undefined;
  updates: { id?: string; title: string; note: string; image_url: string | null; visible: boolean; created_at: string }[];
  decisions: { id?: string; title: string; detail?: string | null; status: string; client_visible: boolean; needed_by: string | null }[];
}): ClientLinkPreview {
  const stageIndex = Math.min(Math.max(0, Math.trunc(input.project.current_stage)), input.stageLabels.length - 1);
  const next = typeof input.nextStep === 'string' ? input.nextStep.trim().slice(0, 300) : '';
  const updates = input.updates
    .filter((row) => row.visible && typeof row.title === 'string' && row.title.trim().length > 0
      && typeof row.note === 'string' && row.note.trim().length > 0 && row.created_at)
    .map((row) => {
      const date = new Date(row.created_at);
      return {
        title: row.title.trim().slice(0, 160), note: row.note.trim().slice(0, 2000),
        date: Number.isFinite(date.getTime()) ? previewDate.format(date) : row.created_at,
        hasPhoto: isPortalImageUrl(row.image_url)
      };
    });
  const decisions = input.decisions
    .filter((row) => row.status === 'open' && row.client_visible
      && typeof row.title === 'string' && row.title.trim().length > 0
      && typeof row.detail === 'string' && row.detail.trim().length > 0)
    .map((row) => ({
      title: row.title.trim().slice(0, 160), detail: row.detail!.trim().slice(0, 2000),
      neededBy: row.needed_by
    }));
  const signed = input.project.signoff_status === 'signed';
  const pending = input.project.signoff_status === 'pending';
  return {
    title: input.project.title,
    stage: input.stageLabels[stageIndex] ?? 'In progress',
    progress: Math.min(100, Math.max(0, Math.trunc(input.project.progress))),
    nextStep: next || null,
    payment: input.paymentStatus === undefined
      ? portalPaymentLabel(input.project.payment_status)
      : input.paymentStatus === null ? 'Payment status unavailable' : portalPaymentLabel(input.paymentStatus),
    signoff: signed ? 'Signed off — the client page thanks them and closes sign-off.'
      : pending ? 'Sign-off is open while the project is pending with no open snags.'
      : 'Sign-off is closed until the studio requests it.',
    updates,
    decisions
  };
}
