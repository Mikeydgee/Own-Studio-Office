import {
  addDays, isIsoDate, isIsoDateTime, londonDate, nextWorkingDay, safeText, sha256, wholeNumber
} from './shared.ts';

export const collectionCheckpoints = [-3, 1, 7, 14] as const;
export type CollectionCheckpoint = typeof collectionCheckpoints[number];

export interface CollectionTerms {
  checkpoints?: number[];
  reference?: string | null;
  approvedBy?: string | null;
}

export interface CollectionInvoice {
  id: string;
  reference?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  recipientValid?: boolean;
  issuedOn?: string | null;
  dueOn?: string | null;
  amountPence: number;
  paidPence?: number;
  creditsPence?: number;
  outstandingPence?: number;
  balanceVersion?: number;
  status?: string | null;
  voided?: boolean;
  disputed?: boolean;
  paymentPlan?: boolean;
  uncertainBalance?: boolean;
  pendingDelivery?: boolean;
  hold?: boolean;
  holdReason?: string | null;
  projectId?: string | null;
  payments?: Array<{ amountPence: number; effectiveOn: string; kind?: string | null; voided?: boolean }>;
  correspondence?: Array<{ at: string; subject?: string | null; direction?: string | null }>;
}

export interface CollectionStep {
  id?: string;
  caseId?: string;
  invoiceId?: string;
  checkpoint: number;
  balanceVersion: number;
  outcome: 'draft' | 'queued' | 'sent' | 'suppressed' | 'failed';
  sentAt?: string | null;
  recipient?: string | null;
  draftRef?: string | null;
}

export interface ReviewDebtContext {
  invoice?: CollectionInvoice | null;
  terms?: CollectionTerms | null;
  sentStages?: CollectionStep[];
  holidays?: string[];
  ownerInterventionAt?: number;
  mode?: 'review' | 'queue' | 'dispatch';
  priorDraft?: {
    balanceVersion?: number;
    recipient?: string | null;
    outstandingPence?: number;
    hold?: boolean;
    checkpoint?: number;
  } | null;
  currentVersion?: number;
  now?: string | Date;
}

export interface DebtDraft {
  invoiceId: string;
  invoiceReference: string;
  recipient: string;
  subject: string;
  body: string;
  checkpoint: CollectionCheckpoint;
  balanceVersion: number;
  outstandingPence: number;
  originalDueOn: string;
  paymentReference: string | null;
  includesNewBankDetails: false;
  includesPenalty: false;
}

export interface DebtReview {
  ok: boolean;
  action: 'send' | 'hold' | 'wait' | 'complete' | 'conflict' | 'invalid';
  reason?: string;
  invoiceId: string;
  checkpoint: CollectionCheckpoint | null;
  nextCheckpoint: CollectionCheckpoint | null;
  nextDate: string | null;
  balanceVersion: number | null;
  outstandingPence: number | null;
  ownerIntervention: boolean;
  draft: DebtDraft | null;
  payments: Array<{ amountPence: number; effectiveOn: string; kind: string }>;
  correspondence: Array<{ at: string; subject: string | null; direction: string | null }>;
  eligibleStages: CollectionCheckpoint[];
  sentStages: number[];
}

const validEmail = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 254 && !/[\s,;<>]/.test(value)
  && /^[^@]+@[^@]+\.[^@]+$/.test(value);

function dateOnly(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (isIsoDateTime(value)) return londonDate(value);
  return null;
}

function londonTodayOf(value: string | Date | undefined): string | null {
  if (value === undefined) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? londonDate(value) : null;
  return dateOnly(value);
}

function defaultDraft(invoice: CollectionInvoice, checkpoint: CollectionCheckpoint, outstandingPence: number, dueOn: string, reference: string | null): DebtDraft {
  const invoiceReference = safeText(invoice.reference, 80) ?? invoice.id;
  const greetingName = safeText(invoice.customerName, 80) ?? 'there';
  const balance = `£${(outstandingPence / 100).toFixed(2)}`;
  const subject = checkpoint === 14
    ? `Invoice ${invoiceReference} — request for a payment update`
    : checkpoint < 0
      ? `Reminder: invoice ${invoiceReference} due ${dueOn}`
      : `Invoice ${invoiceReference} — payment due`;
  const referenceLine = reference ? ` Please use the payment reference ${reference} if you make a payment.` : '';
  const timing = checkpoint < 0
    ? `This is a friendly reminder that invoice ${invoiceReference} for ${balance} is due on ${dueOn}.`
    : `Invoice ${invoiceReference} for ${balance} was due on ${dueOn} and remains outstanding.`;
  const body = `Hello ${greetingName},\n\n${timing}${referenceLine}\n\nIf you have already paid, please reply with the payment date so we can update our records. If something needs checking, let us know and we will look into it.\n\nWith best wishes,\nOwn. Interior Design`;
  return {
    invoiceId: invoice.id, invoiceReference, recipient: invoice.customerEmail ?? '',
    subject, body, checkpoint, balanceVersion: invoice.balanceVersion ?? 1,
    outstandingPence, originalDueOn: dueOn, paymentReference: reference,
    includesNewBankDetails: false, includesPenalty: false
  };
}

/**
 * F22 — Review an invoice for the next collections action.
 * Reminders are suppressed for settled, void, disputed, planned, uncertain,
 * missing-recipient or pending-delivery invoices. Only one stage is offered
 * per run, using the latest eligible unsent stage after an outage.
 */
export function reviewDebt(
  invoiceId: string,
  balanceVersion: number,
  asOf: string | Date,
  context: ReviewDebtContext = {}
): DebtReview {
  const empty: DebtReview = {
    ok: false, action: 'invalid', invoiceId: typeof invoiceId === 'string' ? invoiceId : '',
    checkpoint: null, nextCheckpoint: null, nextDate: null, balanceVersion: null, outstandingPence: null,
    ownerIntervention: false, draft: null, payments: [], correspondence: [], eligibleStages: [], sentStages: []
  };
  const invoice = context.invoice;
  if (!invoice || invoice.id !== invoiceId) return { ...empty, reason: 'invoice_not_found' };
  const today = londonTodayOf(asOf);
  if (!today) return { ...empty, reason: 'invalid_as_of' };
  const terms = context.terms ?? {};
  const rawCheckpoints = (terms.checkpoints ?? [...collectionCheckpoints]).filter((value): value is CollectionCheckpoint =>
    (collectionCheckpoints as readonly number[]).includes(value));
  const checkpoints = rawCheckpoints.length ? [...new Set(rawCheckpoints)].sort((a, b) => a - b) as CollectionCheckpoint[] : [...collectionCheckpoints];
  const holidays = new Set(context.holidays ?? []);
  const invoiceVersion = Number.isSafeInteger(balanceVersion) && balanceVersion > 0 ? balanceVersion : null;
  if (invoiceVersion === null) return { ...empty, reason: 'invalid_balance_version' };
  if (context.currentVersion !== undefined && context.currentVersion !== invoiceVersion) {
    return { ...empty, action: 'conflict', reason: 'stale_balance', balanceVersion: invoiceVersion };
  }
  if (invoice.balanceVersion !== undefined && invoice.balanceVersion !== invoiceVersion) {
    return { ...empty, action: 'conflict', reason: 'stale_balance', balanceVersion: invoiceVersion };
  }

  const payments = (invoice.payments ?? []).filter((row) => !row.voided).map((row) => ({
    amountPence: wholeNumber(row.amountPence, 0, 2_000_000_000) ?? 0,
    effectiveOn: dateOnly(row.effectiveOn) ?? today,
    kind: String(row.kind ?? 'payment')
  }));
  const correspondence = (invoice.correspondence ?? []).map((row) => ({
    at: row.at, subject: safeText(row.subject, 180), direction: safeText(row.direction, 20)
  }));
  const paidFromMovements = payments.filter((row) => row.kind !== 'credit' && row.kind !== 'refund')
    .reduce((sum, row) => sum + row.amountPence, 0)
    + payments.filter((row) => row.kind === 'refund').reduce((sum, row) => sum + row.amountPence, 0);
  const creditsFromMovements = payments.filter((row) => row.kind === 'credit')
    .reduce((sum, row) => sum + row.amountPence, 0);
  const paid = invoice.paidPence !== undefined ? (wholeNumber(invoice.paidPence, 0, 2_000_000_000) ?? 0) : paidFromMovements;
  const credits = invoice.creditsPence !== undefined ? (wholeNumber(invoice.creditsPence, 0, 2_000_000_000) ?? 0) : creditsFromMovements;
  const outstanding = invoice.outstandingPence !== undefined
    ? wholeNumber(invoice.outstandingPence, 0, 2_000_000_000)
    : wholeNumber(invoice.amountPence - paid - credits, 0, 2_000_000_000);
  const base: DebtReview = {
    ...empty, ok: true, action: 'hold', balanceVersion: invoiceVersion,
    outstandingPence: outstanding, payments, correspondence, sentStages: [],
    nextCheckpoint: null, nextDate: null
  };

  const status = String(invoice.status ?? 'issued').toLowerCase();
  const suppressed = (reason: string): DebtReview => ({ ...base, action: 'hold', reason });
  if (invoice.voided || status === 'void' || status === 'voided' || status === 'draft') return suppressed('invoice_not_collectable');
  if (outstanding === null) return suppressed('uncertain_balance');
  if (outstanding <= 0) return { ...base, action: 'complete', reason: 'settled' };
  if (invoice.disputed) return suppressed('disputed');
  if (invoice.paymentPlan) return suppressed('payment_plan');
  if (invoice.uncertainBalance) return suppressed('uncertain_balance');
  if (invoice.pendingDelivery) return suppressed('pending_delivery');
  if (invoice.hold) return suppressed(safeText(invoice.holdReason, 80) ?? 'held');
  if (invoice.recipientValid === false || !validEmail(invoice.customerEmail)) return suppressed('missing_recipient');
  const dueOn = dateOnly(invoice.dueOn);
  if (!dueOn) return suppressed('missing_due_date');

  const sent = (context.sentStages ?? []).filter((step) => (collectionCheckpoints as readonly number[]).includes(step.checkpoint));
  const sentSuccess = sent.filter((step) => step.outcome === 'sent');
  const sentNumbers = [...new Set(sentSuccess.map((step) => step.checkpoint))].sort((a, b) => a - b);
  const scheduled = checkpoints.map((checkpoint) => {
    const nominal = addDays(dueOn, checkpoint);
    const adjusted = nextWorkingDay(addDays(nominal, -1), holidays);
    return { checkpoint, date: adjusted };
  });

  if (context.mode && context.mode !== 'review' && context.priorDraft) {
    const prior = context.priorDraft;
    if (prior.balanceVersion !== undefined && prior.balanceVersion !== invoiceVersion) return suppressed('changed_before_dispatch');
    if (prior.outstandingPence !== undefined && outstanding !== null && prior.outstandingPence !== outstanding) return suppressed('changed_before_dispatch');
    if (prior.recipient && prior.recipient.toLowerCase() !== (invoice.customerEmail ?? '').toLowerCase()) return suppressed('changed_before_dispatch');
    if (prior.hold) return suppressed('changed_before_dispatch');
  }

  const eligible = scheduled.filter(({ date }) => date <= today).map(({ checkpoint }) => checkpoint);
  const eligibleStages = eligible.filter((checkpoint) => !sentNumbers.includes(checkpoint));
  if (!eligible.length) {
    const next = scheduled[0] ?? null;
    return { ...base, action: 'wait', reason: 'before_first_checkpoint', nextCheckpoint: next?.checkpoint ?? null, nextDate: next?.date ?? null, eligibleStages, sentStages: sentNumbers };
  }
  if (!eligibleStages.length) {
    const pendingFuture = scheduled.find(({ checkpoint: futureCheckpoint, date }) => date > today && !sentNumbers.includes(futureCheckpoint));
    if (pendingFuture) {
      return { ...base, action: 'wait', reason: 'all_eligible_stages_sent', nextCheckpoint: pendingFuture.checkpoint, nextDate: pendingFuture.date, eligibleStages, sentStages: sentNumbers };
    }
    return { ...base, action: 'complete', reason: 'all_eligible_stages_sent', eligibleStages, sentStages: sentNumbers };
  }
  const checkpoint = eligibleStages[eligibleStages.length - 1];
  const checkpointDate = scheduled.find((row) => row.checkpoint === checkpoint)?.date ?? null;
  if (checkpoint === 14 || (context.ownerInterventionAt !== undefined && checkpoint >= context.ownerInterventionAt)) {
    const interventionDraft = defaultDraft(invoice, checkpoint, outstanding, dueOn, safeText(terms.reference, 120));
    interventionDraft.balanceVersion = invoiceVersion;
    return {
      ...base, action: 'send', reason: 'owner_intervention', checkpoint, nextCheckpoint: null, nextDate: checkpointDate,
      ownerIntervention: true, draft: interventionDraft, eligibleStages, sentStages: sentNumbers
    };
  }
  const draft = defaultDraft(invoice, checkpoint, outstanding, dueOn, safeText(terms.reference, 120));
  draft.balanceVersion = invoiceVersion;
  return {
    ...base, action: 'send', checkpoint, nextCheckpoint: null, nextDate: checkpointDate,
    draft, eligibleStages, sentStages: sentNumbers
  };
}

/**
 * Record one collections step idempotently.
 * A sent step is unique per case and checkpoint; the same payload replays,
 * while a repeated attempt to send the same stage is refused.
 */
export function recordCollectionStep(
  caseId: string,
  checkpoint: number,
  balanceVersion: number,
  outcome: CollectionStep['outcome'],
  context: { previous?: CollectionStep[]; sentAt?: string | null; recipient?: string | null; draftRef?: string | null } = {}
): { ok: boolean; outcome: 'recorded' | 'replayed' | 'duplicate' | 'invalid'; step?: CollectionStep; reason?: string } {
  if (!safeText(caseId, 120) || !(collectionCheckpoints as readonly number[]).includes(checkpoint)
    || !Number.isSafeInteger(balanceVersion) || balanceVersion <= 0
    || !['draft', 'queued', 'sent', 'suppressed', 'failed'].includes(outcome)) {
    return { ok: false, outcome: 'invalid', reason: 'invalid_step' };
  }
  const previous = context.previous ?? [];
  const exact = previous.find((step) => step.checkpoint === checkpoint && step.balanceVersion === balanceVersion && step.outcome === outcome
    && (step.caseId ?? caseId) === caseId && (step.recipient ?? null) === (context.recipient ?? null));
  if (exact) return { ok: true, outcome: 'replayed', step: exact, reason: 'identical_step_exists' };
  if (outcome === 'sent' && previous.some((step) => step.checkpoint === checkpoint && step.outcome === 'sent')) {
    return { ok: false, outcome: 'duplicate', reason: 'checkpoint_already_contacted' };
  }
  const step: CollectionStep = {
    id: sha256({ caseId, checkpoint, balanceVersion, outcome, sentAt: context.sentAt ?? null }).slice(0, 32),
    caseId, checkpoint, balanceVersion, outcome,
    sentAt: context.sentAt ?? null, recipient: context.recipient ?? null, draftRef: context.draftRef ?? null
  };
  return { ok: true, outcome: 'recorded', step };
}
