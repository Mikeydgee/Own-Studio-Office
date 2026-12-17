import {
  addDays, isIsoDate, isIsoDateTime, londonDate, roundHalfUp, safeText, sha256, vatPence,
  weekStartMonday, wholeNumber
} from './shared.ts';

export type CashScenario = 'base' | 'delayed_receipt' | 'pipeline';

export interface CashAnchor {
  id?: string;
  asOf: string;
  balancePence: number;
  reservePence: number;
  reconciledBy?: string;
  reconciledAt?: string;
}

export interface CashInvoice {
  id: string;
  reference?: string | null;
  customer?: string | null;
  description?: string | null;
  dueOn?: string | null;
  issuedOn?: string | null;
  amountPence: number;
  paidPence?: number;
  creditsPence?: number;
  outstandingPence?: number;
  vatBps?: number;
  amountIncludesVat?: boolean;
  voided?: boolean;
  status?: string | null;
  projectId?: string | null;
  replacedMilestoneId?: string | null;
  replacesMilestoneId?: string | null;
  replacesSourceKey?: string | null;
  cashInOpening?: boolean;
  pipeline?: boolean;
  href?: string | null;
  payments?: Array<{ amountPence: number; effectiveOn?: string | null; voided?: boolean; kind?: string | null }>;
}

export interface CashMilestone {
  id: string;
  projectId?: string | null;
  description?: string | null;
  dueOn?: string | null;
  amountPence: number;
  vatBps?: number;
  amountIncludesVat?: boolean;
  state?: 'approved' | 'draft' | 'void' | 'invoiced' | 'billed' | string | null;
  invoiceId?: string | null;
  replacedByInvoiceId?: string | null;
  voided?: boolean;
  pipeline?: boolean;
  href?: string | null;
}

export interface CashObligation {
  id?: string;
  sourceKey?: string;
  description?: string | null;
  dueOn?: string | null;
  amountPence: number;
  paidPence?: number;
  vatBps?: number;
  amountIncludesVat?: boolean;
  direction?: 'in' | 'out';
  status?: string | null;
  voided?: boolean;
  pipeline?: boolean;
  projectId?: string | null;
  href?: string | null;
}

export interface CashForecastContext {
  anchor?: CashAnchor | null;
  invoices?: CashInvoice[];
  milestones?: CashMilestone[];
  supplierObligations?: CashObligation[];
  overheads?: CashObligation[];
  taxes?: CashObligation[];
  obligations?: CashObligation[];
  ledgerComplete?: boolean;
  ledgerError?: string | null;
  priorAlerts?: string[];
  now?: string | Date;
}

export interface CashWeek {
  index: number;
  weekStart: string;
  weekEnd: string;
  from: string;
  to: string;
  partial: boolean;
  openingPence: number;
  receiptsPence: number;
  paymentsPence: number;
  closingPence: number;
  reservePence: number;
  reserveBreach: boolean;
}

export interface CashMovement {
  sourceKey: string;
  sourceId: string;
  sourceKind: 'invoice' | 'milestone' | 'obligation';
  description: string;
  direction: 'in' | 'out';
  dueOn: string;
  amountPence: number;
  projectId: string | null;
  href: string | null;
  weekIndex: number;
}

export interface CashActionItem {
  sourceKey: string;
  sourceId: string;
  sourceKind: string;
  reason: 'missing_date' | 'overdue' | 'replaced_by_invoice' | 'delayed_beyond_horizon' | 'paid_in_opening' | 'missing_ledger';
  description: string;
  dueOn: string | null;
  amountPence: number | null;
  direction: 'in' | 'out';
  href: string | null;
}

export interface CashForecastResult {
  ok: boolean;
  state: 'complete' | 'incomplete' | 'invalid';
  anchorId: string;
  scenario: CashScenario;
  cutoff: string | null;
  weeks: CashWeek[];
  closingPence: number | null;
  reservePence: number | null;
  lowestClosingPence: number | null;
  lowestWeekStart: string | null;
  movements: CashMovement[];
  topMovements: CashMovement[];
  actionList: CashActionItem[];
  exceptions: CashActionItem[];
  alerts: Array<{ key: string; weekStart: string; shortfallPence: number; message: string }>;
  sourceHealth: { ledger: 'complete' | 'incomplete' | 'unchecked'; error?: string };
  reason?: string;
}

const scenarios: readonly CashScenario[] = ['base', 'delayed_receipt', 'pipeline'];

function dateOf(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? londonDate(value) : null;
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (isIsoDateTime(value)) return londonDate(value);
  return null;
}

function grossPence(netOrGross: number, vatBps: number | undefined, includesVat: boolean | undefined): number | null {
  const amount = wholeNumber(netOrGross, 0, 2_000_000_000);
  if (amount === null) return null;
  if (includesVat) return amount;
  if (vatBps === undefined || vatBps === null) return amount;
  if (!Number.isSafeInteger(vatBps) || vatBps < 0 || vatBps > 10_000) return null;
  return amount + vatPence(amount, vatBps);
}

function emptyResult(anchorId: string, scenario: CashScenario, state: 'incomplete' | 'invalid', reason: string, cutoff: string | null = null): CashForecastResult {
  return {
    ok: false, state, anchorId, scenario, cutoff, weeks: [], closingPence: null, reservePence: null,
    lowestClosingPence: null, lowestWeekStart: null, movements: [], topMovements: [],
    actionList: [{ sourceKey: 'ledger', sourceId: 'ledger', sourceKind: 'ledger', reason: 'missing_ledger',
      description: reason, dueOn: null, amountPence: null, direction: 'in', href: null }],
    exceptions: [], alerts: [], sourceHealth: { ledger: state === 'incomplete' ? 'incomplete' : 'unchecked', error: reason }, reason
  };
}

/**
 * F21 — Thirteen-week cash forecast.
 * Forecasts only dated, credible cash movements. Undated and overdue items stay
 * in a separate action list. Future cash is never mixed with earned profit or
 * speculative pipeline except in the explicit pipeline scenario.
 */
export function forecastCash(
  anchorId: string,
  asOf: string | Date,
  scenario: CashScenario,
  context: CashForecastContext = {}
): CashForecastResult {
  const anchor = context.anchor;
  const normalizedScenario: CashScenario = scenarios.includes(scenario) ? scenario : 'base';
  if (typeof anchorId !== 'string' || !anchorId.trim()) return emptyResult(String(anchorId ?? ''), normalizedScenario, 'invalid', 'missing_anchor_id');
  if (!anchor) return emptyResult(anchorId, normalizedScenario, 'invalid', 'missing_anchor');
  if (anchor.id && anchor.id !== anchorId) return emptyResult(anchorId, normalizedScenario, 'invalid', 'anchor_mismatch');
  const cutoff = dateOf(anchor.asOf);
  if (!cutoff) return emptyResult(anchorId, normalizedScenario, 'invalid', 'invalid_anchor_date');
  const balance = wholeNumber(anchor.balancePence, -1_000_000_000, 2_000_000_000);
  const reserve = wholeNumber(anchor.reservePence, 0, 2_000_000_000);
  if (balance === null || reserve === null) return emptyResult(anchorId, normalizedScenario, 'invalid', 'invalid_anchor_balance', cutoff);

  if (context.ledgerComplete === false || context.ledgerError) {
    const result = emptyResult(anchorId, normalizedScenario, 'incomplete', context.ledgerError || 'ledger_unavailable', cutoff);
    result.state = 'incomplete';
    return result;
  }

  const horizonStart = weekStartMonday(cutoff);
  const weeks: CashWeek[] = Array.from({ length: 13 }, (_, index) => {
    const weekStart = addDays(horizonStart, index * 7);
    const weekEnd = addDays(weekStart, 6);
    return {
      index, weekStart, weekEnd, from: index === 0 ? cutoff : weekStart, to: weekEnd,
      partial: index === 0, openingPence: 0, receiptsPence: 0, paymentsPence: 0, closingPence: 0,
      reservePence: reserve, reserveBreach: false
    };
  });
  const horizonEnd = weeks[12].weekEnd;
  const movements: CashMovement[] = [];
  const actionList: CashActionItem[] = [];
  const exceptions: CashActionItem[] = [];
  const recurringKeys = new Set<string>();

  const addAction = (item: CashActionItem) => {
    const key = `${item.sourceKind}:${item.sourceId}:${item.reason}`;
    if (recurringKeys.has(key)) return;
    recurringKeys.add(key);
    actionList.push(item);
  };

  const weekFor = (date: string): CashWeek | null => {
    if (date < cutoff || date > horizonEnd) return null;
    return weeks.find((week) => date >= week.from && date <= week.to) ?? null;
  };

  const schedule = (movement: Omit<CashMovement, 'weekIndex'>, date: string) => {
    const week = weekFor(date);
    if (!week) return false;
    movements.push({ ...movement, weekIndex: week.index });
    if (movement.direction === 'in') week.receiptsPence += movement.amountPence;
    else week.paymentsPence += movement.amountPence;
    return true;
  };

  const includePipeline = normalizedScenario === 'pipeline';
  const invoices = (context.invoices ?? []).filter((invoice) => includePipeline || !invoice.pipeline);
  const invoiceIds = new Set(invoices.map((invoice) => invoice.id));
  const invoiceSourceKeys = new Set(invoices.map((invoice) => `invoice:${invoice.id}`));
  if (!includePipeline) {
    for (const invoice of context.invoices ?? []) {
      if (invoice.pipeline) continue;
      invoiceIds.add(invoice.id);
      invoiceSourceKeys.add(`invoice:${invoice.id}`);
    }
  }

  for (const invoice of invoices) {
    const sourceKey = `invoice:${invoice.id}`;
    const description = safeText(invoice.reference || invoice.description || invoice.customer || `Invoice ${invoice.id}`, 180) ?? `Invoice ${invoice.id}`;
    const voided = Boolean(invoice.voided) || ['void', 'draft', 'cancelled'].includes(String(invoice.status ?? '').toLowerCase());
    if (voided) continue;
    if (invoice.cashInOpening) {
      addAction({ sourceKey, sourceId: invoice.id, sourceKind: 'invoice', reason: 'paid_in_opening', description, dueOn: invoice.dueOn ?? null, amountPence: null, direction: 'in', href: invoice.href ?? null });
      continue;
    }
    const paidMovements = (invoice.payments ?? []).filter((payment) => !payment.voided && (payment.kind ?? 'payment') !== 'refund' && payment.kind !== 'credit')
      .reduce((sum, payment) => sum + (wholeNumber(payment.amountPence, 0, 2_000_000_000) ?? 0), 0);
    const paid = wholeNumber(invoice.paidPence, 0, 2_000_000_000) ?? paidMovements;
    const credits = wholeNumber(invoice.creditsPence, 0, 2_000_000_000) ?? 0;
    const outstanding = invoice.outstandingPence !== undefined
      ? wholeNumber(invoice.outstandingPence, 0, 2_000_000_000)
      : wholeNumber(invoice.amountPence - paid - credits, 0, 2_000_000_000);
    if (outstanding === null) continue;
    if (outstanding <= 0) continue;
    const gross = grossPence(outstanding, invoice.vatBps, invoice.amountIncludesVat);
    if (gross === null || gross <= 0) continue;
    const due = dateOf(invoice.dueOn);
    if (!due) {
      addAction({ sourceKey, sourceId: invoice.id, sourceKind: 'invoice', reason: 'missing_date', description, dueOn: null, amountPence: gross, direction: 'in', href: invoice.href ?? null });
      continue;
    }
    if (due < cutoff) {
      addAction({ sourceKey, sourceId: invoice.id, sourceKind: 'invoice', reason: 'overdue', description, dueOn: due, amountPence: gross, direction: 'in', href: invoice.href ?? null });
      continue;
    }
    let effectiveDate = due;
    if (normalizedScenario === 'delayed_receipt') effectiveDate = addDays(effectiveDate, 14);
    const ok = schedule({ sourceKey, sourceId: invoice.id, sourceKind: 'invoice', description, direction: 'in', dueOn: effectiveDate, amountPence: gross, projectId: invoice.projectId ?? null, href: invoice.href ?? null }, effectiveDate);
    if (!ok) {
      exceptions.push({ sourceKey, sourceId: invoice.id, sourceKind: 'invoice', reason: 'delayed_beyond_horizon', description, dueOn: effectiveDate, amountPence: gross, direction: 'in', href: invoice.href ?? null });
    }
  }

  const replacedMilestones = new Set<string>();
  const rememberReplacement = (invoice: CashInvoice) => {
    const replaced = invoice.replacedMilestoneId ?? invoice.replacesMilestoneId;
    if (replaced) replacedMilestones.add(replaced);
    if (invoice.replacesSourceKey?.startsWith('milestone:')) replacedMilestones.add(invoice.replacesSourceKey.slice('milestone:'.length));
  };
  for (const invoice of context.invoices ?? []) rememberReplacement(invoice);
  for (const invoice of invoices) rememberReplacement(invoice);

  for (const milestone of context.milestones ?? []) {
    if (!includePipeline && milestone.pipeline) continue;
    const sourceKey = `milestone:${milestone.id}`;
    const description = safeText(milestone.description || `Milestone ${milestone.id}`, 180) ?? `Milestone ${milestone.id}`;
    const voided = Boolean(milestone.voided) || ['void', 'draft', 'cancelled'].includes(String(milestone.state ?? 'approved').toLowerCase());
    if (voided) continue;
    const linkedInvoice = milestone.invoiceId ?? milestone.replacedByInvoiceId ?? null;
    if (linkedInvoice && (invoiceIds.has(linkedInvoice) || invoiceSourceKeys.has(`invoice:${linkedInvoice}`))) {
      addAction({ sourceKey, sourceId: milestone.id, sourceKind: 'milestone', reason: 'replaced_by_invoice', description, dueOn: milestone.dueOn ?? null, amountPence: null, direction: 'in', href: milestone.href ?? null });
      continue;
    }
    if (replacedMilestones.has(milestone.id)) {
      addAction({ sourceKey, sourceId: milestone.id, sourceKind: 'milestone', reason: 'replaced_by_invoice', description, dueOn: milestone.dueOn ?? null, amountPence: null, direction: 'in', href: milestone.href ?? null });
      continue;
    }
    if (['invoiced', 'billed'].includes(String(milestone.state ?? '').toLowerCase())) continue;
    const gross = grossPence(milestone.amountPence, milestone.vatBps, milestone.amountIncludesVat);
    if (gross === null || gross <= 0) continue;
    const due = dateOf(milestone.dueOn);
    if (!due) {
      addAction({ sourceKey, sourceId: milestone.id, sourceKind: 'milestone', reason: 'missing_date', description, dueOn: null, amountPence: gross, direction: 'in', href: milestone.href ?? null });
      continue;
    }
    if (due < cutoff) {
      addAction({ sourceKey, sourceId: milestone.id, sourceKind: 'milestone', reason: 'overdue', description, dueOn: due, amountPence: gross, direction: 'in', href: milestone.href ?? null });
      continue;
    }
    let effectiveDate = due;
    if (normalizedScenario === 'delayed_receipt') effectiveDate = addDays(effectiveDate, 14);
    const ok = schedule({ sourceKey, sourceId: milestone.id, sourceKind: 'milestone', description, direction: 'in', dueOn: effectiveDate, amountPence: gross, projectId: milestone.projectId ?? null, href: milestone.href ?? null }, effectiveDate);
    if (!ok) exceptions.push({ sourceKey, sourceId: milestone.id, sourceKind: 'milestone', reason: 'delayed_beyond_horizon', description, dueOn: effectiveDate, amountPence: gross, direction: 'in', href: milestone.href ?? null });
  }

  const obligations = [
    ...(context.supplierObligations ?? []).map((row) => ({ ...row, direction: 'out' as const })),
    ...(context.overheads ?? []).map((row) => ({ ...row, direction: 'out' as const })),
    ...(context.taxes ?? []).map((row) => ({ ...row, direction: 'out' as const })),
    ...(context.obligations ?? [])
  ];
  for (const obligation of obligations) {
    if (!includePipeline && obligation.pipeline) continue;
    const id = obligation.sourceKey ?? obligation.id ?? sha256(obligation).slice(0, 24);
    const sourceKey = obligation.sourceKey ?? `obligation:${id}`;
    const description = safeText(obligation.description || `Obligation ${id}`, 180) ?? `Obligation ${id}`;
    const direction = obligation.direction === 'in' ? 'in' : 'out';
    if (obligation.voided || ['void', 'cancelled', 'paid'].includes(String(obligation.status ?? '').toLowerCase())) continue;
    const paid = wholeNumber(obligation.paidPence, 0, 2_000_000_000) ?? 0;
    const remaining = wholeNumber(obligation.amountPence - paid, 0, 2_000_000_000);
    if (remaining === null || remaining <= 0) continue;
    const gross = grossPence(remaining, obligation.vatBps, obligation.amountIncludesVat);
    if (gross === null || gross <= 0) continue;
    const due = dateOf(obligation.dueOn);
    if (!due) {
      addAction({ sourceKey, sourceId: id, sourceKind: 'obligation', reason: 'missing_date', description, dueOn: null, amountPence: gross, direction, href: obligation.href ?? null });
      continue;
    }
    if (due < cutoff) {
      addAction({ sourceKey, sourceId: id, sourceKind: 'obligation', reason: 'overdue', description, dueOn: due, amountPence: gross, direction, href: obligation.href ?? null });
      continue;
    }
    // Supplier payments are never delayed in the delayed-receipt stress view.
    const ok = schedule({ sourceKey, sourceId: id, sourceKind: 'obligation', description, direction, dueOn: due, amountPence: gross, projectId: obligation.projectId ?? null, href: obligation.href ?? null }, due);
    if (!ok) exceptions.push({ sourceKey, sourceId: id, sourceKind: 'obligation', reason: 'delayed_beyond_horizon', description, dueOn: due, amountPence: gross, direction, href: obligation.href ?? null });
  }

  let opening = balance;
  for (const week of weeks) {
    week.openingPence = opening;
    week.closingPence = opening + week.receiptsPence - week.paymentsPence;
    week.reserveBreach = week.closingPence < reserve;
    opening = week.closingPence;
  }

  const priorAlerts = new Set(context.priorAlerts ?? []);
  const alerts: CashForecastResult['alerts'] = [];
  let priorBreach = false;
  for (const week of weeks) {
    if (week.reserveBreach && !priorBreach) {
      const key = `reserve:${anchor.id ?? anchorId}:${week.weekStart}`;
      if (!priorAlerts.has(key)) {
        alerts.push({
          key, weekStart: week.weekStart, shortfallPence: reserve - week.closingPence,
          message: `Cash is forecast ${week.closingPence < 0 ? 'negative' : 'below reserve'} in the week of ${week.weekStart}.`
        });
      }
    }
    priorBreach = week.reserveBreach;
  }

  const lowest = weeks.reduce((best, week) => week.closingPence < best.closingPence ? week : best, weeks[0]);
  const topMovements = [...movements].sort((a, b) => Math.abs(b.amountPence) - Math.abs(a.amountPence) || a.dueOn.localeCompare(b.dueOn) || a.sourceKey.localeCompare(b.sourceKey)).slice(0, 5);

  return {
    ok: true, state: 'complete', anchorId, scenario: normalizedScenario, cutoff, weeks,
    closingPence: weeks[12].closingPence, reservePence: reserve,
    lowestClosingPence: lowest.closingPence, lowestWeekStart: lowest.weekStart,
    movements, topMovements, actionList, exceptions, alerts,
    sourceHealth: { ledger: 'complete' }
  };
}
