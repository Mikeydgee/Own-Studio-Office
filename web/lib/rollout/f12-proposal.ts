import { priceScope, type PriceLineInput, type PriceScopeResult, type ServicePolicyRevision } from './f10-pricing.ts';
import { addDays, isIsoDate, roundHalfUp, safeText, sha256 } from './shared.ts';

export interface ProposalGap {
  key?: string;
  label?: string;
  blocking?: boolean;
  resolved?: boolean;
}

export interface ProposalBriefRevision {
  id?: string;
  version?: number;
  state?: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  projectId?: string | null;
  enquiryId?: string | null;
  clientName?: string | null;
  projectTitle?: string | null;
  title?: string | null;
  objectives?: string[] | string | null;
  rooms?: unknown;
  deliverables?: unknown;
  exclusions?: unknown;
  revisionAllowance?: unknown;
  assumptions?: unknown;
  programme?: unknown;
  paymentMilestones?: unknown;
  validityDays?: number | null;
  validUntil?: string | null;
  lineItems?: PriceLineInput[] | null;
  feesLines?: PriceLineInput[] | null;
  unresolvedCosts?: unknown[] | null;
  gaps?: ProposalGap[] | null;
  attachments?: unknown[] | null;
  [key: string]: unknown;
}

export interface PaymentMilestone {
  label: string;
  percentageBps?: number | null;
  amountPence: number;
  dueOn?: string | null;
}

export interface ProposalSections {
  objectives: string[];
  rooms: Array<{ name: string; deliverables: string[]; notes: string[] }>;
  deliverables: string[];
  exclusions: string[];
  revisionAllowance: string[];
  assumptions: string[];
  programme: string[];
  fees: PriceScopeResult['trace'];
  paymentMilestones: PaymentMilestone[];
  validity: { validUntil: string; validityDays: number | null };
}

export interface OfferDraft {
  quoteId: string;
  quoteVersion: number;
  status: 'draft';
  briefRevisionId: string;
  briefRevision: number;
  policyId: string | null;
  policyRevision: string | number | null;
  service: string | null;
  enquiryId: string | null;
  projectId: string | null;
  clientName: string | null;
  projectTitle: string;
  sections: ProposalSections;
  lineItems: PriceScopeResult['trace'];
  netPence: number;
  vatPence: number;
  grossPence: number;
  totalPence: number;
  termsRef: unknown;
  termsHash: string;
  pdfHash: string;
  pdfProof: { hash: string; totalPence: number; netPence: number; vatPence: number; renderedBy: 'existing-versioned-pdf'; bytes?: number };
  validUntil: string;
  coveringEmail: { subject: string; body: string; recipient: string | null };
  terms: string[];
  attachments: string[];
  paymentMilestones: PaymentMilestone[];
  supersedesVersion: number | null;
  cancelledReminderKeys: string[];
  chaseEligible: false;
  queueState: 'not_queued';
  providerAcceptedAt: string | null;
  deliveredAt: string | null;
  clientDecision: 'accepted' | 'declined' | null;
  mobilisationChecklist: MobilisationChecklistData;
  basis: ProposalBasis;
  snapshotHash: string;
  difference: OfferDiff | null;
}

export interface ProposalBasis {
  quoteId: string;
  quoteVersion: number;
  briefRevisionId: string;
  briefRevision: number;
  policyId: string | null;
  policyRevision: string | number | null;
  lineTrace: PriceScopeResult['trace'];
  termsHash: string;
  pdfHash: string;
  totalPence: number;
  enquiryId: string | null;
  projectId: string | null;
  pricingSnapshotHash: string;
}

export interface MobilisationChecklistData {
  projectCreation: { title: string; clientName: string | null; enquiryId: string | null; sourceQuoteId: string; sourceQuoteVersion: number };
  scopeBaseline: { quoteId: string; quoteVersion: number; briefRevisionId: string; rooms: unknown; deliverables: unknown; exclusions: unknown };
  linkedTasks: Array<{ key: string; title: string; source: string }>;
  invoiceSchedule: Array<{ sequence: number; label: string; amountPence: number; dueOn: string | null; status: 'proposed' }>;
}

export interface OfferDiffRow {
  field: string;
  label: string;
  previous: unknown;
  current: unknown;
  changed: boolean;
}

export interface OfferDiff {
  rows: OfferDiffRow[];
  changedCount: number;
  summary: string;
}

export interface OfferAcceptance {
  quoteId?: string;
  quoteVersion: number;
  acceptedAt?: string;
  evidenceRef?: string;
  clientDecision?: 'accepted' | 'declined';
  reason?: string;
  id?: string;
  replayed?: boolean;
}

export interface MobilisationResult {
  created: boolean;
  duplicate: boolean;
  key: string | null;
  reason?: string;
  checklist: MobilisationChecklistData | null;
}

export interface ProposalContext {
  asOf?: string;
  lines?: PriceLineInput[];
  quoteId?: string;
  quoteVersion?: number;
  previous?: OfferDraft | null;
  approvedPreview?: { briefRevisionId?: string; briefVersion?: number; termsHash?: string; payloadHash?: string; pdfHash?: string } | null;
  expectedBriefVersion?: number;
  recipient?: string | null;
  pricingRequireApproved?: boolean;
}

export interface ProposalResult {
  ok: boolean;
  blocked: string[];
  draft: OfferDraft | null;
  basis: ProposalBasis | null;
  pricing: PriceScopeResult | null;
  difference: OfferDiff | null;
  mobilisationChecklist: MobilisationChecklistData | null;
  pdfProof: { hash: string; totalPence: number } | null;
}

function toLines(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.flatMap((item) => toLines(item));
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const label = record.name ?? record.title ?? record.label ?? record.description;
    if (typeof label === 'string' && Object.keys(record).length === 1) return [label.trim()];
    return Object.entries(record).map(([key, item]) => `${key}: ${Array.isArray(item) ? item.join(', ') : String(item)}`);
  }
  if (typeof value === 'number') return [String(value)];
  return [];
}

function normaliseRooms(value: unknown): Array<{ name: string; deliverables: string[]; notes: string[] }> {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string') return { name: item, deliverables: [], notes: [] };
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const name = safeText(record.name ?? record.room, 120) ?? 'Room';
        const deliverables = toLines(record.deliverables ?? record.items ?? record.scope);
        const notes = [...toLines(record.notes ?? record.preferences), ...toLines(record.exclusions).map((line) => `Exclude: ${line}`)];
        return { name, deliverables, notes };
      }
      return { name: String(item), deliverables: [], notes: [] };
    });
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([name, item]) => ({
      name,
      deliverables: toLines(item),
      notes: []
    }));
  }
  if (typeof value === 'string') return value.split(/,\s*|\n+/).map((name) => ({ name: name.trim(), deliverables: [], notes: [] })).filter((room) => room.name);
  return [];
}

function normaliseAttachments(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string') return [item];
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      const label = record.name ?? record.label ?? record.title ?? record.id;
      return typeof label === 'string' ? [label] : [];
    }
    return [];
  }).sort();
}

function buildMilestones(raw: unknown, grossPence: number): PaymentMilestone[] {
  let items: Array<{ label: string; percentageBps?: number | null; amountPence?: number | null; dueOn?: string | null }> = [];
  if (Array.isArray(raw)) {
    items = raw.flatMap((item) => {
      if (typeof item === 'string') return [{ label: item }];
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const label = safeText(record.label ?? record.name, 120);
        if (!label) return [];
        return [{
          label,
          percentageBps: typeof record.percentageBps === 'number' ? record.percentageBps : typeof record.percent === 'number' ? Math.round(record.percent * 100) : null,
          amountPence: typeof record.amountPence === 'number' ? record.amountPence : null,
          dueOn: isIsoDate(record.dueOn) ? record.dueOn as string : null
        }];
      }
      return [];
    });
  }
  if (!items.length) items = [{ label: 'On acceptance', percentageBps: 5000 }, { label: 'On completion', percentageBps: 5000 }];
  // Normalize to whole pence and make the last milestone absorb any rounding remainder.
  const computed = items.map((item) => {
    if (typeof item.amountPence === 'number' && Number.isSafeInteger(item.amountPence)) return item.amountPence;
    const bps = typeof item.percentageBps === 'number' && item.percentageBps >= 0 && item.percentageBps <= 10_000 ? item.percentageBps : Math.floor(10_000 / items.length);
    return roundHalfUp((grossPence * bps) / 10_000);
  });
  const total = computed.reduce((sum, value) => sum + value, 0);
  if (total !== grossPence && computed.length) computed[computed.length - 1] += grossPence - total;
  return items.map((item, index) => ({
    label: item.label,
    percentageBps: typeof item.percentageBps === 'number' ? item.percentageBps : null,
    amountPence: computed[index],
    dueOn: item.dueOn ?? null
  }));
}

function buildChecklistData(input: {
  quoteId: string; quoteVersion: number; projectTitle: string; clientName: string | null; enquiryId: string | null;
  brief: ProposalBriefRevision; sections: ProposalSections; grossPence: number;
}): MobilisationChecklistData {
  const linkedTasks: Array<{ key: string; title: string; source: string }> = [];
  const add = (title: string, source: string) => {
    const clean = title.slice(0, 160);
    if (!clean || linkedTasks.some((task) => task.title.toLowerCase() === clean.toLowerCase())) return;
    linkedTasks.push({ key: `offer:${sha256({ quoteId: input.quoteId, version: input.quoteVersion, title: clean }).slice(0, 20)}`, title: clean, source });
  };
  add(`Create project: ${input.projectTitle}`, 'offer acceptance');
  add('Lock agreed scope baseline from the accepted proposal', 'offer acceptance');
  for (const deliverable of input.sections.deliverables.slice(0, 8)) add(`Deliver: ${deliverable}`, 'proposal deliverable');
  for (const room of input.sections.rooms.slice(0, 8)) {
    if (room.deliverables.length) room.deliverables.forEach((deliverable) => add(`${room.name}: ${deliverable}`, 'proposal room'));
  }
  return {
    projectCreation: {
      title: input.projectTitle,
      clientName: input.clientName,
      enquiryId: input.enquiryId,
      sourceQuoteId: input.quoteId,
      sourceQuoteVersion: input.quoteVersion
    },
    scopeBaseline: {
      quoteId: input.quoteId,
      quoteVersion: input.quoteVersion,
      briefRevisionId: safeText(input.brief.id, 120) ?? 'brief',
      rooms: input.sections.rooms,
      deliverables: input.sections.deliverables,
      exclusions: input.sections.exclusions
    },
    linkedTasks,
    invoiceSchedule: input.sections.paymentMilestones.map((milestone, index) => ({
      sequence: index + 1, label: milestone.label, amountPence: milestone.amountPence, dueOn: milestone.dueOn ?? null, status: 'proposed' as const
    }))
  };
}

function offerCoreForHash(draft: Omit<OfferDraft, 'pdfHash' | 'pdfProof' | 'basis' | 'difference' | 'snapshotHash'>) {
  return {
    quoteId: draft.quoteId, quoteVersion: draft.quoteVersion, briefRevisionId: draft.briefRevisionId,
    policyId: draft.policyId, policyRevision: draft.policyRevision, totalPence: draft.totalPence,
    netPence: draft.netPence, vatPence: draft.vatPence, termsHash: draft.termsHash, validUntil: draft.validUntil,
    sections: draft.sections, paymentMilestones: draft.paymentMilestones, terms: draft.terms, attachments: draft.attachments
  };
}

/** Side-by-side difference against the previous issued proposal. */
export function diffOffers(previous: OfferDraft | null | undefined, current: Omit<OfferDraft, 'difference'> | OfferDraft | null | undefined): OfferDiff {
  if (!previous || !current) return { rows: [], changedCount: 0, summary: 'No previous issue to compare.' };
  const rows: OfferDiffRow[] = [];
  const add = (field: string, label: string, before: unknown, after: unknown) => {
    const changed = sha256(before) !== sha256(after);
    rows.push({ field, label, previous: before, current: after, changed });
  };
  add('totalPence', 'Total', previous.totalPence, current.totalPence);
  add('netPence', 'Net', previous.netPence, current.netPence);
  add('vatPence', 'VAT', previous.vatPence, current.vatPence);
  add('validUntil', 'Validity date', previous.validUntil, current.validUntil);
  add('termsHash', 'Terms', previous.termsHash, current.termsHash);
  add('briefRevision', 'Brief revision', previous.briefRevision, current.briefRevision);
  add('paymentMilestones', 'Payment milestones', previous.paymentMilestones, current.paymentMilestones);
  add('exclusions', 'Exclusions', previous.sections.exclusions, current.sections.exclusions);
  add('assumptions', 'Assumptions', previous.sections.assumptions, current.sections.assumptions);
  add('programme', 'Programme', previous.sections.programme, current.sections.programme);
  add('deliverables', 'Deliverables', previous.sections.deliverables, current.sections.deliverables);
  add('attachments', 'Attachments', previous.attachments, current.attachments);
  add('lineItems', 'Fee lines', previous.lineItems.map((item) => `${item.code}:${item.netPence}`), current.lineItems.map((item) => `${item.code}:${item.netPence}`));
  const changed = rows.filter((row) => row.changed);
  const summary = changed.length
    ? `${changed.length} change${changed.length === 1 ? '' : 's'}: ${changed.map((row) => row.label).join(', ')}.`
    : 'No changes from the previous issue.';
  return { rows, changedCount: changed.length, summary };
}

/**
 * compileOffer(briefRevision, policyRevision, termsRef)
 * Builds the proposal from an approved brief and governed pricing. Unresolved
 * blocking facts or costs prevent issue, and a stale preview approval is refused.
 */
export function compileOffer(
  briefRevision: ProposalBriefRevision | null | undefined,
  policyRevision: ServicePolicyRevision | null | undefined,
  termsRef: unknown,
  context: ProposalContext = {}
): ProposalResult {
  const blocked: string[] = [];
  const empty = (extra: Partial<ProposalResult> = {}): ProposalResult => ({
    ok: false, blocked: [...new Set(blocked)], draft: null, basis: null, pricing: null, difference: null,
    mobilisationChecklist: null, pdfProof: null, ...extra
  });
  if (!briefRevision || typeof briefRevision !== 'object') { blocked.push('brief_missing'); return empty(); }
  const briefId = safeText(briefRevision.id, 120) ?? '';
  if (!briefId) blocked.push('brief_id_missing');
  const briefVersion = Number.isInteger(briefRevision.version) && briefRevision.version! > 0 ? briefRevision.version! : 0;
  if (!briefVersion) blocked.push('brief_version_invalid');
  const approved = briefRevision.state === 'approved' || (Boolean(briefRevision.approvedBy) && Boolean(briefRevision.approvedAt));
  if (!approved) blocked.push('brief_not_approved');
  const blockingGaps = (Array.isArray(briefRevision.gaps) ? briefRevision.gaps : []).filter((gap) => gap && gap.blocking !== false && !gap.resolved);
  if (blockingGaps.length) blocked.push('blocking_gaps');
  const unresolvedCosts = Array.isArray(briefRevision.unresolvedCosts) ? briefRevision.unresolvedCosts : [];
  if (unresolvedCosts.length) blocked.push('unresolved_costs');
  const termsValid = typeof termsRef === 'string' ? Boolean(safeText(termsRef, 200)) : Boolean(termsRef && typeof termsRef === 'object' && Object.keys(termsRef as Record<string, unknown>).length);
  if (!termsValid) blocked.push('terms_missing');
  if (!policyRevision || typeof policyRevision !== 'object') blocked.push('policy_missing');
  const lines = context.lines ?? briefRevision.feesLines ?? briefRevision.lineItems ?? [];
  if (!Array.isArray(lines) || lines.length === 0) blocked.push('fee_lines_missing');
  const asOf = context.asOf ?? (briefRevision.approvedAt ? String(briefRevision.approvedAt).slice(0, 10) : new Date().toISOString().slice(0, 10));
  if (!isIsoDate(asOf)) blocked.push('as_of_invalid');
  const termsHash = sha256(termsRef ?? null);
  if (context.expectedBriefVersion !== undefined && context.expectedBriefVersion !== briefVersion) blocked.push('stale_approval');
  if (context.approvedPreview) {
    const preview = context.approvedPreview;
    if (preview.briefRevisionId && preview.briefRevisionId !== briefId) blocked.push('stale_approval');
    if (preview.briefVersion !== undefined && preview.briefVersion !== briefVersion) blocked.push('stale_approval');
    if (preview.termsHash && preview.termsHash !== termsHash) blocked.push('stale_approval');
    if (preview.payloadHash) {
      const previewHash = sha256({ briefRevision, termsHash, lines, policyRevision });
      if (preview.payloadHash !== previewHash) blocked.push('stale_approval');
    }
  }
  if (blocked.length || !policyRevision || !isIsoDate(asOf) || !Array.isArray(lines)) return empty();

  const pricing = priceScope(lines, policyRevision, asOf, { requireApproved: context.pricingRequireApproved });
  if (!pricing.ok) {
    blocked.push(...pricing.blocked.map((reason) => `pricing:${reason}`));
    return empty({ pricing });
  }

  const validityDays = Number.isInteger(briefRevision.validityDays) && briefRevision.validityDays! >= 0 && briefRevision.validityDays! <= 365
    ? briefRevision.validityDays! : null;
  const validUntil = isIsoDate(briefRevision.validUntil)
    ? briefRevision.validUntil!
    : addDays(asOf, validityDays ?? 30);
  if (!isIsoDate(validUntil) || validUntil < asOf) {
    blocked.push('offer_expired');
    return empty({ pricing });
  }

  const projectTitle = safeText(briefRevision.projectTitle ?? briefRevision.title, 160) ?? 'Interior design proposal';
  const clientName = safeText(briefRevision.clientName, 120);
  const enquiryId = safeText(briefRevision.enquiryId, 120);
  const projectId = safeText(briefRevision.projectId, 120);
  const rooms = normaliseRooms(briefRevision.rooms);
  const deliverables = toLines(briefRevision.deliverables);
  const exclusions = toLines(briefRevision.exclusions);
  const assumptions = toLines(briefRevision.assumptions);
  const programme = toLines(briefRevision.programme);
  const revisionAllowance = toLines(briefRevision.revisionAllowance);
  const objectives = toLines(briefRevision.objectives);
  const paymentMilestones = buildMilestones(briefRevision.paymentMilestones, pricing.grossPence);
  const sections: ProposalSections = {
    objectives, rooms, deliverables, exclusions,
    revisionAllowance: revisionAllowance.length ? revisionAllowance : ['As stated in the issued terms.'],
    assumptions, programme, fees: pricing.trace, paymentMilestones,
    validity: { validUntil, validityDays }
  };
  const quoteId = safeText(context.quoteId, 120) ?? (context.previous?.quoteId ?? `quote:${sha256({ briefId, briefVersion, termsHash }).slice(0, 20)}`);
  const quoteVersion = Number.isInteger(context.quoteVersion) && context.quoteVersion! > 0
    ? context.quoteVersion! : (context.previous?.quoteVersion ?? 0) + 1;
  const terms = toLines(briefRevision.terms ?? []);
  const attachments = normaliseAttachments(briefRevision.attachments);
  const checklist = buildChecklistData({
    quoteId, quoteVersion, projectTitle, clientName, enquiryId, brief: briefRevision, sections, grossPence: pricing.grossPence
  });
  const supersedesVersion = context.previous?.quoteVersion ?? null;
  const cancelledReminderKeys = context.previous
    ? [`proposal:${context.previous.quoteId}:${context.previous.quoteVersion}:chase`, `proposal:${context.previous.quoteId}:${context.previous.quoteVersion}:acceptance`] : [];
  const core = {
    quoteId, quoteVersion, status: 'draft' as const, briefRevisionId: briefId, briefRevision: briefVersion,
    policyId: pricing.policyId, policyRevision: pricing.policyRevision, service: pricing.service,
    enquiryId, projectId, clientName, projectTitle, sections, lineItems: pricing.trace,
    netPence: pricing.netPence, vatPence: pricing.vatPence, grossPence: pricing.grossPence, totalPence: pricing.grossPence,
    termsRef, termsHash,
    validUntil, terms, attachments, paymentMilestones, supersedesVersion, cancelledReminderKeys,
    coveringEmail: {
      subject: `Your proposal for ${projectTitle}`.slice(0, 160),
      body: `Hello ${clientName ? clientName.split(/\s+/)[0] : 'there'},\n\nPlease find your proposal for ${projectTitle}. The total is ${formatPounds(pricing.grossPence)} including VAT where applicable, valid until ${validUntil}.\n\nReview the scope, fees and payment milestones, and reply with any questions or your decision. No work starts until the proposal is accepted and the first milestone is agreed.\n\nWith best wishes,\nOwn. Interior Design`,
      recipient: safeText(context.recipient, 254)
    },
    chaseEligible: false as const, queueState: 'not_queued' as const, providerAcceptedAt: null, deliveredAt: null, clientDecision: null,
    mobilisationChecklist: checklist
  };
  const coreHash = offerCoreForHash(core);
  const preliminaryPdfHash = sha256({ coreHash, renderedBy: 'existing-versioned-pdf', grossPence: pricing.grossPence });
  if (context.approvedPreview?.pdfHash && context.approvedPreview.pdfHash !== preliminaryPdfHash) {
    blocked.push('stale_approval');
    return empty({ pricing });
  }
  const pdfHash = sha256({ coreHash, renderedBy: 'existing-versioned-pdf', grossPence: pricing.grossPence });
  const basis: ProposalBasis = {
    quoteId, quoteVersion, briefRevisionId: briefId, briefRevision: briefVersion,
    policyId: pricing.policyId, policyRevision: pricing.policyRevision, lineTrace: pricing.trace,
    termsHash, pdfHash, totalPence: pricing.grossPence, enquiryId, projectId,
    pricingSnapshotHash: pricing.snapshotHash
  };
  const draftWithoutDifference = {
    ...core, pdfHash, pdfProof: { hash: pdfHash, totalPence: pricing.grossPence, netPence: pricing.netPence, vatPence: pricing.vatPence, renderedBy: 'existing-versioned-pdf' as const },
    basis
  };
  const difference = context.previous ? diffOffers(context.previous, { ...draftWithoutDifference, snapshotHash: sha256(draftWithoutDifference), difference: null } as OfferDraft) : null;
  const draft: OfferDraft = {
    ...draftWithoutDifference,
    difference,
    snapshotHash: sha256(draftWithoutDifference)
  };
  return {
    ok: true,
    blocked: [],
    draft,
    basis,
    pricing,
    difference,
    mobilisationChecklist: checklist,
    pdfProof: { hash: pdfHash, totalPence: pricing.grossPence }
  };
}

function formatPounds(pence: number): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2 }).format(pence / 100);
}

/**
 * On evidenced acceptance, produce one deterministic mobilisation checklist.
 * A replay returns the existing checklist instead of creating another.
 */
export function mobilisationChecklist(
  offer: Pick<OfferDraft, 'quoteId' | 'quoteVersion' | 'mobilisationChecklist' | 'grossPence'> | null | undefined,
  acceptance: OfferAcceptance | null | undefined,
  existing?: { key?: string; checklist?: MobilisationChecklistData } | null
): MobilisationResult {
  if (!offer) return { created: false, duplicate: false, key: null, reason: 'offer_missing', checklist: null };
  if (!acceptance || acceptance.clientDecision !== 'accepted') {
    return { created: false, duplicate: false, key: null, reason: 'acceptance_not_evidenced', checklist: null };
  }
  if (!safeText(acceptance.evidenceRef, 300)) {
    return { created: false, duplicate: false, key: null, reason: 'acceptance_evidence_missing', checklist: null };
  }
  if (acceptance.quoteId && acceptance.quoteId !== offer.quoteId) {
    return { created: false, duplicate: false, key: null, reason: 'quote_mismatch', checklist: null };
  }
  if (acceptance.quoteVersion !== offer.quoteVersion) {
    return { created: false, duplicate: false, key: null, reason: 'stale_quote_version', checklist: null };
  }
  if (!isIsoDate(acceptance.acceptedAt ?? '') && acceptance.acceptedAt !== undefined) {
    return { created: false, duplicate: false, key: null, reason: 'accepted_at_invalid', checklist: null };
  }
  const key = sha256({ quoteId: offer.quoteId, quoteVersion: offer.quoteVersion, evidenceRef: acceptance.evidenceRef }).slice(0, 32);
  if (existing && (existing.key === key || existing.checklist)) {
    return { created: false, duplicate: true, key, reason: 'already_created', checklist: existing.checklist ?? offer.mobilisationChecklist };
  }
  if (acceptance.replayed) {
    return { created: false, duplicate: true, key, reason: 'replayed_acceptance', checklist: offer.mobilisationChecklist };
  }
  return { created: true, duplicate: false, key, checklist: offer.mobilisationChecklist };
}

/** A queued quote is not a sent/delivered quote and must not start a sent-date chase. */
export function canStartSentChase(offer: Pick<OfferDraft, 'providerAcceptedAt' | 'deliveredAt' | 'queueState'> | null | undefined): boolean {
  return Boolean(offer && offer.providerAcceptedAt && offer.deliveredAt);
}

export interface ProposalDecisionResult {
  ok: boolean;
  status: 'accepted' | 'declined' | 'queued' | 'delivered' | 'conflict';
  reason?: string;
  closeReminders: boolean;
  closeChasers: boolean;
  keepAuditHistory: true;
  mobilisation: MobilisationResult | null;
}

/** Record a client decision separately from queue/provider/delivery receipts. */
export function recordProposalDecision(
  offer: OfferDraft | null | undefined,
  decision: 'accepted' | 'declined' | 'queued' | 'provider_accepted' | 'delivered',
  context: { acceptedAt?: string; evidenceRef?: string; reason?: string; existingChecklist?: { key?: string; checklist?: MobilisationChecklistData } | null; replayed?: boolean } = {}
): ProposalDecisionResult {
  if (!offer) return { ok: false, status: 'conflict', reason: 'offer_missing', closeReminders: false, closeChasers: false, keepAuditHistory: true, mobilisation: null };
  if (decision === 'queued') {
    return { ok: true, status: 'queued', closeReminders: false, closeChasers: false, keepAuditHistory: true, mobilisation: null };
  }
  if (decision === 'provider_accepted' || decision === 'delivered') {
    return { ok: true, status: decision === 'delivered' ? 'delivered' : 'queued', closeReminders: false, closeChasers: false, keepAuditHistory: true, mobilisation: null };
  }
  if (decision === 'declined') {
    return { ok: true, status: 'declined', reason: safeText(context.reason, 400) ?? 'declined', closeReminders: true, closeChasers: true, keepAuditHistory: true, mobilisation: null };
  }
  const mobilisation = mobilisationChecklist(offer, {
    quoteId: offer.quoteId, quoteVersion: offer.quoteVersion, clientDecision: 'accepted',
    acceptedAt: context.acceptedAt, evidenceRef: context.evidenceRef, replayed: context.replayed
  }, context.existingChecklist);
  if (!mobilisation.created && !mobilisation.duplicate) {
    return { ok: false, status: 'conflict', reason: mobilisation.reason, closeReminders: false, closeChasers: false, keepAuditHistory: true, mobilisation };
  }
  return { ok: true, status: 'accepted', closeReminders: true, closeChasers: true, keepAuditHistory: true, mobilisation };
}
