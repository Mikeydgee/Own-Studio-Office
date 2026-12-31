import { isIsoDate, londonDate, safeText, sha256, wholeNumber } from './shared.ts';

export interface AcceptedQuoteSchedule {
  id: string;
  projectId?: string | null;
  acceptedVersion?: number;
  acceptedValuePence?: number;
  milestones?: Array<{ id?: string; sequence: number; amountPence: number; dueOn?: string | null; invoiceId?: string | null }>;
}

export interface ReconcileInvoice {
  id: string;
  reference?: string | null;
  quoteId?: string | null;
  projectId?: string | null;
  customer?: string | null;
  amountPence: number;
  vatBps?: number | null;
  vatTreatment?: string | null;
  issuedOn?: string | null;
  dueOn?: string | null;
  status?: string | null;
  voided?: boolean;
}

export interface ReconcilePayment {
  id: string;
  invoiceId?: string | null;
  creditId?: string | null;
  kind: 'payment' | 'credit' | 'refund' | string;
  amountPence: number;
  effectiveOn: string;
  reference?: string | null;
  voided?: boolean;
}

export interface ReconcileSupplierOrder {
  id: string;
  projectId?: string | null;
  itemId?: string | null;
  reference?: string | null;
  amountPence: number;
  revision?: number;
  substitutedBy?: string | null;
  substituted?: boolean;
  voided?: boolean;
  orderOn?: string | null;
}

export interface ReconcileExpense {
  id: string;
  projectId?: string | null;
  supplierOrderId?: string | null;
  reference?: string | null;
  amountPence: number;
  vatPence?: number | null;
  vatBps?: number | null;
  vatTreatment?: string | null;
  receiptRef?: string | null;
  receiptUrl?: string | null;
  documentDate?: string | null;
  status?: string | null;
  voided?: boolean;
}

export interface ReconcilePromise {
  id: string;
  projectId?: string | null;
  title?: string | null;
  dueOn?: string | null;
  state?: 'open' | 'overdue' | 'kept' | 'closed' | string | null;
  evidenceRef?: string | null;
}

export interface PriorFinanceException {
  rule: string;
  canonicalKey?: string;
  state: 'open' | 'deferred' | 'resolved' | 'dismissed';
  materialHash?: string | null;
  reviewer?: string | null;
  expiresAt?: string | null;
  resolutionNote?: string | null;
}

export interface ReconcileQuoteIncomeRow {
  id: string;
  project_id?: string | null;
  accepted_quote_id?: string | null;
  accepted_quote_version?: number | null;
  accepted_milestone_sequence?: number | null;
  amount_pence?: number | null;
  kind?: string | null;
  voided_at?: string | null;
}

export interface ReconcileBasisRow {
  id: string;
  quote_id?: string | null;
  quote_version?: number | null;
  project_id?: string | null;
  total_pence?: number | null;
  state?: string | null;
}

export interface ReconcileMilestonePlanRow {
  quote_id: string;
  project_id?: string | null;
  quote_version?: number | null;
}

export interface ReconcileMilestoneItemRow {
  quote_id: string;
  sequence: number;
  amount_pence?: number | null;
  due_on?: string | null;
}

const quotePence = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
const quoteVersion = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 1;

/**
 * BQ-13: build accepted quote schedules for F24 from live quote invoices,
 * milestone plans and accepted proposal basis rows. Invoices use
 * `accepted_quote_id` so missing whole-quote or milestone invoices are found.
 */
export function mapAcceptedQuoteSchedules(input: {
  incomes?: ReconcileQuoteIncomeRow[];
  bases?: ReconcileBasisRow[];
  plans?: ReconcileMilestonePlanRow[];
  items?: ReconcileMilestoneItemRow[];
} = {}): AcceptedQuoteSchedule[] {
  const plans = new Map<string, ReconcileMilestonePlanRow>();
  for (const plan of input.plans ?? []) if (plan?.quote_id) plans.set(plan.quote_id, plan);
  const itemsByQuote = new Map<string, ReconcileMilestoneItemRow[]>();
  for (const item of input.items ?? []) {
    if (!item?.quote_id) continue;
    itemsByQuote.set(item.quote_id, [...(itemsByQuote.get(item.quote_id) ?? []), item]);
  }
  for (const [quoteId, items] of itemsByQuote) {
    itemsByQuote.set(quoteId, [...items].sort((a, b) => a.sequence - b.sequence));
  }
  const liveByQuote = new Map<string, ReconcileQuoteIncomeRow[]>();
  for (const row of input.incomes ?? []) {
    if (!row?.accepted_quote_id) continue;
    if (row.kind && row.kind !== 'invoice') continue;
    if (row.voided_at) continue;
    liveByQuote.set(row.accepted_quote_id, [...(liveByQuote.get(row.accepted_quote_id) ?? []), row]);
  }
  const schedules = new Map<string, AcceptedQuoteSchedule>();
  for (const [quoteId, rows] of liveByQuote) {
    const plan = plans.get(quoteId);
    const items = itemsByQuote.get(quoteId) ?? [];
    if (plan && items.length) {
      const milestones = items.map((item) => {
        const invoice = rows.find((row) => row.accepted_milestone_sequence === item.sequence);
        return {
          id: `${quoteId}:${item.sequence}`, sequence: item.sequence,
          amountPence: quotePence(item.amount_pence), dueOn: item.due_on ?? null,
          invoiceId: invoice?.id ?? null
        };
      });
      schedules.set(quoteId, {
        id: quoteId, projectId: plan.project_id ?? rows[0].project_id ?? null,
        acceptedVersion: quoteVersion(plan.quote_version ?? rows[0].accepted_quote_version),
        acceptedValuePence: milestones.reduce((sum, item) => sum + item.amountPence, 0), milestones
      });
    } else {
      schedules.set(quoteId, {
        id: quoteId, projectId: rows[0].project_id ?? null,
        acceptedVersion: Math.max(...rows.map((row) => quoteVersion(row.accepted_quote_version))),
        acceptedValuePence: rows.reduce((sum, row) => sum + quotePence(row.amount_pence), 0)
      });
    }
  }
  for (const [quoteId, plan] of plans) {
    if (schedules.has(quoteId)) continue;
    const items = itemsByQuote.get(quoteId) ?? [];
    if (!items.length) continue;
    const milestones = items.map((item) => ({
      id: `${quoteId}:${item.sequence}`, sequence: item.sequence,
      amountPence: quotePence(item.amount_pence), dueOn: item.due_on ?? null, invoiceId: null
    }));
    schedules.set(quoteId, {
      id: quoteId, projectId: plan.project_id ?? null, acceptedVersion: quoteVersion(plan.quote_version),
      acceptedValuePence: milestones.reduce((sum, item) => sum + item.amountPence, 0), milestones
    });
  }
  const bestBasis = new Map<string, ReconcileBasisRow>();
  for (const row of input.bases ?? []) {
    if (String(row?.state ?? '').toLowerCase() !== 'accepted') continue;
    const key = row.quote_id ?? `basis:${row.id}`;
    if (row.quote_id && schedules.has(row.quote_id)) continue;
    const current = bestBasis.get(key);
    if (!current || quoteVersion(row.quote_version) > quoteVersion(current.quote_version)) bestBasis.set(key, row);
  }
  for (const [key, row] of bestBasis) {
    if (schedules.has(key)) continue;
    schedules.set(key, {
      id: row.quote_id ?? `basis:${row.id}`, projectId: row.project_id ?? null,
      acceptedVersion: quoteVersion(row.quote_version), acceptedValuePence: quotePence(row.total_pence)
    });
  }
  return [...schedules.values()];
}

export interface ReconcileMonthContext {
  acceptedQuotes?: AcceptedQuoteSchedule[];
  invoices?: ReconcileInvoice[];
  payments?: ReconcilePayment[];
  supplierOrders?: ReconcileSupplierOrder[];
  expenses?: ReconcileExpense[];
  openingBalance?: { asOf?: string | null; amountPence?: number | null } | null;
  closingBalancePence?: number | null;
  ledgerMovements?: Array<{ id: string; sourceKey?: string; amountPence: number; effectiveOn: string; reference?: string | null }>;
  promises?: ReconcilePromise[];
  priorExceptions?: PriorFinanceException[];
  sourceHealth?: Record<string, boolean | { available?: boolean; error?: string }>;
  allowedVatBps?: number[];
  previousRun?: { runId: string; sourceHash?: string } | null;
  owner?: boolean;
  staff?: boolean;
  now?: string | Date;
}

export interface FinanceException {
  id: string;
  rule: string;
  canonicalKey: string;
  materialHash: string;
  sourceRefs: string[];
  variancePence: number;
  state: 'open' | 'deferred' | 'resolved' | 'dismissed';
  reviewer: string | null;
  expiresAt: string | null;
  resolutionNote: string | null;
  reopened: boolean;
  summary: string;
}

export interface ReconciliationExport {
  version: string;
  state: 'ready' | 'provisional';
  period: string;
  cutoff: string;
  totals: {
    invoicedPence: number;
    paidPence: number;
    creditedPence: number;
    expensePence: number;
    netVariancePence: number;
    openExceptions: number;
    allExceptions: number;
  };
  exceptions: FinanceException[];
  evidenceRefs: string[];
  csv: string;
  supersedesRunId: string | null;
}

const defaultVatBps = [0, 500, 2000];

export function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function safeFinanceCsv(exceptions: FinanceException[]): string {
  const header = ['rule', 'state', 'variance_pence', 'source_refs', 'summary'];
  return [header.join(','), ...exceptions.map((row) => [
    csvCell(row.rule), csvCell(row.state), csvCell(row.variancePence), csvCell(row.sourceRefs.join('|')), csvCell(row.summary)
  ].join(','))].join('\n');
}

function monthBounds(period: string): { month: string; start: string; end: string } | null {
  if (typeof period !== 'string') return null;
  const monthMatch = period.match(/^(\d{4})-(\d{2})$/);
  const dateMatch = period.match(/^(\d{4})-(\d{2})-\d{2}$/);
  const match = monthMatch ?? dateMatch;
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const start = `${match[1]}-${match[2]}-01`;
  if (!isIsoDate(start)) return null;
  const end = new Date(Date.UTC(year, month, 0, 12)).toISOString().slice(0, 10);
  return { month: `${match[1]}-${match[2]}`, start, end };
}

function cutoffDate(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? londonDate(value) : null;
  if (isIsoDate(value)) return value;
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return londonDate(value);
  return null;
}

function exceptionFor(
  rule: string,
  sourceRefs: string[],
  variancePence: number,
  summary: string,
  material: unknown,
  prior: Map<string, PriorFinanceException>,
  asOf: string
): FinanceException {
  const canonicalKey = `${rule}:${[...new Set(sourceRefs)].sort().join('|')}`;
  const materialHash = sha256(material);
  const previous = prior.get(canonicalKey);
  let state: FinanceException['state'] = 'open';
  let reopened = false;
  let reviewer: string | null = null;
  let expiresAt: string | null = null;
  let resolutionNote: string | null = null;
  if (previous) {
    const sameMaterial = !previous.materialHash || previous.materialHash === materialHash;
    if (previous.state === 'resolved' || previous.state === 'dismissed') {
      if (sameMaterial) {
        state = previous.state;
        reviewer = previous.reviewer ?? null;
        expiresAt = previous.expiresAt ?? null;
        resolutionNote = previous.resolutionNote ?? null;
      } else {
        reopened = true;
      }
    } else if (previous.state === 'deferred' && sameMaterial && previous.expiresAt && previous.expiresAt >= asOf) {
      state = 'deferred';
      reviewer = previous.reviewer ?? null;
      expiresAt = previous.expiresAt;
      resolutionNote = previous.resolutionNote ?? null;
    }
  }
  return {
    id: sha256({ canonicalKey, materialHash, state }).slice(0, 32), rule, canonicalKey, materialHash,
    sourceRefs: [...new Set(sourceRefs)].sort(), variancePence, state, reviewer, expiresAt, resolutionNote, reopened, summary
  };
}

/**
 * F24 — Reconciliation and month-end exceptions.
 * Read-only checks over accepted quotes, invoices, payments, orders, expenses,
 * opening balance movements and promises. No posting or write-off is performed.
 */
export function reconcileMonth(
  period: string,
  cutoff: string | Date,
  context: ReconcileMonthContext = {}
): {
  ok: boolean;
  error?: string;
  period: string | null;
  cutoff: string | null;
  state: 'complete' | 'provisional' | 'invalid';
  incomplete: boolean;
  runId: string | null;
  exceptions: FinanceException[];
  totals: ReconciliationExport['totals'] | null;
  exportStatus: 'ready' | 'provisional' | 'unavailable';
  export: ReconciliationExport | null;
  sourceHealth: Record<string, boolean>;
  supersedesRunId: string | null;
} {
  const empty = {
    ok: false, period: null, cutoff: null, state: 'invalid' as const, incomplete: true, runId: null,
    exceptions: [], totals: null, exportStatus: 'unavailable' as const, export: null, sourceHealth: {}, supersedesRunId: null
  };
  if (context.owner === false || context.staff === true) return { ...empty, error: 'owner_required' };
  const bounds = monthBounds(period);
  if (!bounds) return { ...empty, error: 'invalid_period' };
  const asOf = cutoffDate(cutoff);
  if (!asOf) return { ...empty, error: 'invalid_cutoff' };

  const allowedVat = context.allowedVatBps ?? defaultVatBps;
  const sourceHealth: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(context.sourceHealth ?? {})) {
    sourceHealth[key] = typeof value === 'boolean' ? value : value?.available !== false;
  }
  const incomplete = Object.values(sourceHealth).some((available) => !available);
  const drawdown = asOf;
  const invoices = (context.invoices ?? []).filter((row) => !row.voided && String(row.status ?? '').toLowerCase() !== 'void');
  const allInvoices = context.invoices ?? [];
  const payments = (context.payments ?? []).filter((row) => !row.voided);
  const expenses = (context.expenses ?? []).filter((row) => !row.voided && String(row.status ?? '').toLowerCase() !== 'void');
  const orders = (context.supplierOrders ?? []).filter((row) => !row.voided);
  const prior = new Map<string, PriorFinanceException>();
  for (const row of context.priorExceptions ?? []) {
    const key = row.canonicalKey ?? row.rule;
    prior.set(row.canonicalKey ?? row.rule, row);
    if (key !== row.rule) prior.set(row.rule, row);
  }

  const exceptions: FinanceException[] = [];
  const seenKeys = new Set<string>();
  const push = (exception: FinanceException) => {
    if (seenKeys.has(exception.canonicalKey)) return;
    seenKeys.add(exception.canonicalKey);
    exceptions.push(exception);
  };

  // 1. Duplicate invoice references within the same project/customer.
  const invoiceGroups = new Map<string, ReconcileInvoice[]>();
  for (const invoice of invoices) {
    const reference = safeText(invoice.reference, 120);
    if (!reference) continue;
    const key = `${(invoice.projectId ?? invoice.customer ?? '').toLowerCase()}:${reference.toLowerCase()}`;
    const group = invoiceGroups.get(key) ?? [];
    group.push(invoice);
    invoiceGroups.set(key, group);
  }
  for (const group of invoiceGroups.values()) {
    if (group.length < 2) continue;
    const amount = group.reduce((sum, row) => sum + row.amountPence, 0);
    push(exceptionFor('duplicate_invoice', group.map((row) => `invoice:${row.id}`), amount - group[0].amountPence,
      `${group.length} invoices share the reference ${group[0].reference}.`, group.map((row) => ({ id: row.id, amountPence: row.amountPence, reference: row.reference })), prior, drawdown));
  }

  // Duplicate expense references from the same supplier/project.
  const expenseGroups = new Map<string, ReconcileExpense[]>();
  for (const expense of expenses) {
    const reference = safeText(expense.reference, 120);
    if (!reference) continue;
    const key = `${(expense.projectId ?? '').toLowerCase()}:${reference.toLowerCase()}`;
    const group = expenseGroups.get(key) ?? [];
    group.push(expense);
    expenseGroups.set(key, group);
  }
  for (const group of expenseGroups.values()) {
    if (group.length < 2) continue;
    const amount = group.reduce((sum, row) => sum + row.amountPence, 0);
    push(exceptionFor('duplicate_expense', group.map((row) => `expense:${row.id}`), amount - group[0].amountPence,
      `${group.length} expenses share the reference ${group[0].reference}.`, group.map((row) => ({ id: row.id, amountPence: row.amountPence, reference: row.reference })), prior, drawdown));
  }

  // 2. Accepted quote schedule vs invoices.
  for (const quote of context.acceptedQuotes ?? []) {
    const linked = invoices.filter((invoice) => invoice.quoteId === quote.id);
    const expected = quote.milestones?.length
      ? quote.milestones.reduce((sum, row) => sum + row.amountPence, 0)
      : (quote.acceptedValuePence ?? 0);
    const invoiced = linked.reduce((sum, row) => sum + row.amountPence, 0);
    if (linked.length === 0 && expected > 0) {
      push(exceptionFor('quote_missing_invoice', [`quote:${quote.id}`], expected,
        `Accepted quote ${quote.id} has no invoice for its accepted schedule.`, { quoteId: quote.id, expected, acceptedVersion: quote.acceptedVersion }, prior, drawdown));
    } else if (linked.length > 0 && invoiced !== expected) {
      push(exceptionFor('quote_invoice_mismatch', [`quote:${quote.id}`, ...linked.map((row) => `invoice:${row.id}`)], invoiced - expected,
        `Invoices total £${(invoiced / 100).toFixed(2)} against an accepted schedule of £${(expected / 100).toFixed(2)}.`,
        { quoteId: quote.id, expected, invoiced, invoiceIds: linked.map((row) => row.id).sort() }, prior, drawdown));
    }
    for (const milestone of quote.milestones ?? []) {
      if (milestone.invoiceId && linked.some((row) => row.id === milestone.invoiceId)) continue;
      if (milestone.dueOn && milestone.dueOn <= bounds.end && !linked.some((row) => row.amountPence === milestone.amountPence)) {
        // Missing milestone invoice detected once by sequence and quote.
        push(exceptionFor('milestone_missing_invoice', [`quote:${quote.id}`, `milestone:${milestone.sequence}`], milestone.amountPence,
          `Milestone ${milestone.sequence} for quote ${quote.id} has no matching invoice.`, { quoteId: quote.id, sequence: milestone.sequence, amountPence: milestone.amountPence }, prior, drawdown));
      }
    }
  }

  // 3. Payments and credits against invoices.
  const invoiceById = new Map(allInvoices.map((row) => [row.id, row]));
  const applied = new Map<string, { payments: number; credits: number }>();
  for (const payment of payments) {
    const amount = wholeNumber(payment.amountPence, 0, 2_000_000_000) ?? 0;
    if (amount <= 0) continue;
    const invoice = payment.invoiceId ? invoiceById.get(payment.invoiceId) : undefined;
    if (!payment.invoiceId || !invoice) {
      push(exceptionFor('unmatched_payment', [`payment:${payment.id}`], amount,
        `Payment ${payment.id} does not match an invoice.`, { paymentId: payment.id, amountPence: amount, invoiceId: payment.invoiceId ?? null }, prior, drawdown));
      continue;
    }
    if (invoice.voided || String(invoice.status ?? '').toLowerCase() === 'void') {
      push(exceptionFor('payment_on_void_invoice', [`payment:${payment.id}`, `invoice:${invoice.id}`], amount,
        `Payment ${payment.id} is applied to a void invoice.`, { paymentId: payment.id, invoiceId: invoice.id, amountPence: amount }, prior, drawdown));
      continue;
    }
    const entry = applied.get(invoice.id) ?? { payments: 0, credits: 0 };
    if (payment.kind === 'credit') entry.credits += amount;
    else if (payment.kind === 'refund') entry.payments -= amount;
    else entry.payments += amount;
    applied.set(invoice.id, entry);
    const effectiveMonth = isIsoDate(payment.effectiveOn) ? payment.effectiveOn.slice(0, 7) : null;
    const issuedMonth = invoice.issuedOn && isIsoDate(invoice.issuedOn) ? invoice.issuedOn.slice(0, 7) : null;
    if (payment.kind === 'credit' && effectiveMonth && effectiveMonth !== bounds.month && payment.effectiveOn <= drawdown
      && (issuedMonth === bounds.month || (payment.effectiveOn > bounds.end && issuedMonth && issuedMonth <= bounds.month))) {
      push(exceptionFor('credit_crosses_period', [`payment:${payment.id}`, `invoice:${invoice.id}`], amount,
        `Credit ${payment.id} crosses the ${bounds.month} period boundary.`, { paymentId: payment.id, invoiceId: invoice.id, effectiveOn: payment.effectiveOn, period: bounds.month, amountPence: amount }, prior, drawdown));
    }
  }
  for (const invoice of invoices) {
    const paid = applied.get(invoice.id) ?? { payments: 0, credits: 0 };
    const totalApplied = paid.payments + paid.credits;
    if (totalApplied > invoice.amountPence) {
      push(exceptionFor('payment_exceeds_invoice', [`invoice:${invoice.id}`], totalApplied - invoice.amountPence,
        `Payments and credits exceed invoice ${invoice.reference ?? invoice.id} by £${((totalApplied - invoice.amountPence) / 100).toFixed(2)}.`,
        { invoiceId: invoice.id, amountPence: invoice.amountPence, applied: totalApplied }, prior, drawdown));
    }
  }

  // 4. Supplier orders, substitution and receipts.
  const orderById = new Map(orders.map((row) => [row.id, row]));
  const orderExpenses = new Map<string, ReconcileExpense[]>();
  for (const expense of expenses) {
    if (!expense.supplierOrderId) continue;
    const list = orderExpenses.get(expense.supplierOrderId) ?? [];
    list.push(expense);
    orderExpenses.set(expense.supplierOrderId, list);
    if (!orderById.has(expense.supplierOrderId)) {
      push(exceptionFor('unmatched_expense', [`expense:${expense.id}`, `order:${expense.supplierOrderId}`], expense.amountPence,
        `Expense ${expense.id} links to a missing supplier order.`, { expenseId: expense.id, orderId: expense.supplierOrderId, amountPence: expense.amountPence }, prior, drawdown));
    }
  }
  for (const order of orders) {
    if (order.substitutedBy && !orderById.has(order.substitutedBy)) {
      push(exceptionFor('substitution_mismatch', [`order:${order.id}`, `order:${order.substitutedBy}`], order.amountPence,
        `Order ${order.reference ?? order.id} points to a missing substitute.`, { orderId: order.id, substitutedBy: order.substitutedBy, amountPence: order.amountPence }, prior, drawdown));
    }
    if (order.substituted || order.substitutedBy) continue;
    const linked = orderExpenses.get(order.id) ?? [];
    if (!linked.length) {
      const status = String(context.sourceHealth?.orders ?? '').toLowerCase();
      void status;
      if (order.orderOn && order.orderOn <= drawdown) {
        push(exceptionFor('missing_receipt', [`order:${order.id}`], order.amountPence,
          `Order ${order.reference ?? order.id} has no matching expense or receipt.`, { orderId: order.id, amountPence: order.amountPence, orderOn: order.orderOn }, prior, drawdown));
      }
    } else {
      for (const expense of linked) {
        if (!expense.receiptRef && !expense.receiptUrl) {
          push(exceptionFor('missing_receipt', [`order:${order.id}`, `expense:${expense.id}`], expense.amountPence,
            `Expense ${expense.id} for order ${order.reference ?? order.id} has no receipt evidence.`, { orderId: order.id, expenseId: expense.id, amountPence: expense.amountPence }, prior, drawdown));
        }
      }
      const total = linked.reduce((sum, row) => sum + row.amountPence, 0);
      if (total !== order.amountPence) {
        push(exceptionFor('order_expense_mismatch', [`order:${order.id}`, ...linked.map((row) => `expense:${row.id}`)], total - order.amountPence,
          `Expenses total £${(total / 100).toFixed(2)} against supplier order of £${(order.amountPence / 100).toFixed(2)}.`,
          { orderId: order.id, amountPence: order.amountPence, expenses: linked.map((row) => ({ id: row.id, amountPence: row.amountPence })).sort((a, b) => a.id.localeCompare(b.id)) }, prior, drawdown));
      }
      for (const expense of linked) {
        if (expense.vatBps !== undefined && expense.vatBps !== null && !allowedVat.includes(expense.vatBps)) {
          push(exceptionFor('unsupported_vat', [`expense:${expense.id}`], expense.vatPence ?? 0,
            `Expense ${expense.id} uses unsupported VAT rate ${expense.vatBps} bps.`, { expenseId: expense.id, vatBps: expense.vatBps }, prior, drawdown));
        }
        if (['unknown', 'unsupported', 'missing'].includes(String(expense.vatTreatment ?? '').toLowerCase())) {
          push(exceptionFor('unsupported_vat', [`expense:${expense.id}`], expense.vatPence ?? 0,
            `Expense ${expense.id} has an unsupported VAT treatment.`, { expenseId: expense.id, vatTreatment: expense.vatTreatment }, prior, drawdown));
        }
      }
    }
  }
  for (const invoice of invoices) {
    if (invoice.vatBps !== undefined && invoice.vatBps !== null && !allowedVat.includes(invoice.vatBps)) {
      push(exceptionFor('unsupported_vat', [`invoice:${invoice.id}`], 0,
        `Invoice ${invoice.reference ?? invoice.id} uses unsupported VAT rate ${invoice.vatBps} bps.`, { invoiceId: invoice.id, vatBps: invoice.vatBps }, prior, drawdown));
    }
    if (['unknown', 'unsupported', 'missing'].includes(String(invoice.vatTreatment ?? '').toLowerCase())) {
      push(exceptionFor('unsupported_vat', [`invoice:${invoice.id}`], 0,
        `Invoice ${invoice.reference ?? invoice.id} has an unsupported VAT treatment.`, { invoiceId: invoice.id, vatTreatment: invoice.vatTreatment }, prior, drawdown));
    }
  }

  // 5. Opening balance, movements and unexplained negative balance.
  if (!context.openingBalance || !isIsoDate(context.openingBalance.asOf) || wholeNumber(context.openingBalance.amountPence, -2_000_000_000, 2_000_000_000) === null) {
    push(exceptionFor('missing_opening_balance', ['opening_balance'], 0,
      'No reconciled opening balance is recorded for this close.', { period: bounds.month, cutoff: asOf }, prior, drawdown));
  } else if (context.ledgerMovements) {
    const opening = context.openingBalance.amountPence as number;
    const movementTotal = context.ledgerMovements.reduce((sum, row) => sum + row.amountPence, 0);
    if (context.closingBalancePence !== undefined && context.closingBalancePence !== null) {
      const expected = opening + movementTotal;
      if (expected !== context.closingBalancePence) {
        push(exceptionFor('opening_balance_mismatch', ['opening_balance', ...context.ledgerMovements.map((row) => `movement:${row.id}`)], context.closingBalancePence - expected,
          'Opening balance plus movements does not match the closing ledger balance.',
          { opening, movementTotal, closing: context.closingBalancePence }, prior, drawdown));
      }
      if (context.closingBalancePence < 0) {
        push(exceptionFor('negative_unexplained_balance', ['closing_balance'], Math.abs(context.closingBalancePence),
          'The ledger closes negative without an explained balance.', { opening, movementTotal, closing: context.closingBalancePence }, prior, drawdown));
      }
    }
  } else if (context.closingBalancePence === undefined && context.sourceHealth?.ledger === false) {
    push(exceptionFor('missing_ledger_movements', ['opening_balance', 'ledger_movements'], 0,
      'The ledger movements could not be read for this close.', { period: bounds.month, cutoff: asOf }, prior, drawdown));
  }

  // 6. Overdue promises.
  for (const promise of context.promises ?? []) {
    if (['kept', 'closed'].includes(String(promise.state ?? '').toLowerCase())) continue;
    const due = promise.dueOn && isIsoDate(promise.dueOn) ? promise.dueOn : null;
    if (!due || due >= asOf) continue;
    push(exceptionFor('overdue_promise', [`promise:${promise.id}`], 0,
      `Promise ${promise.title ?? promise.id} was due ${due} and is still open.`, { promiseId: promise.id, dueOn: due, state: promise.state ?? 'open' }, prior, drawdown));
  }

  const activeExceptions = exceptions.filter((row) => row.state === 'open' || row.state === 'deferred');
  const openExceptions = exceptions.filter((row) => row.state === 'open');
  const totals = {
    invoicedPence: invoices.reduce((sum, row) => sum + row.amountPence, 0),
    paidPence: payments.filter((row) => row.kind === 'payment' || row.kind === 'refund').reduce((sum, row) => sum + (row.kind === 'refund' ? -row.amountPence : row.amountPence), 0),
    creditedPence: payments.filter((row) => row.kind === 'credit').reduce((sum, row) => sum + row.amountPence, 0),
    expensePence: expenses.reduce((sum, row) => sum + row.amountPence, 0),
    netVariancePence: activeExceptions.reduce((sum, row) => sum + row.variancePence, 0),
    openExceptions: openExceptions.length,
    allExceptions: exceptions.length
  };
  const state = incomplete ? 'provisional' : 'complete';
  const exportState: 'ready' | 'provisional' = incomplete || openExceptions.length > 0 ? 'provisional' : 'ready';
  const sourceHash = sha256({
    period: bounds.month, cutoff: asOf, invoices: allInvoices, payments: context.payments ?? [],
    expenses: context.expenses ?? [], orders: context.supplierOrders ?? [], quotes: context.acceptedQuotes ?? [],
    opening: context.openingBalance ?? null, closing: context.closingBalancePence ?? null,
    exceptions: exceptions.map((row) => ({ rule: row.rule, key: row.canonicalKey, hash: row.materialHash, state: row.state }))
  });
  const runId = sourceHash.slice(0, 32);
  const evidenceRefs = [...new Set(exceptions.flatMap((row) => row.sourceRefs))].sort();
  const supersedesRunId = context.previousRun && context.previousRun.sourceHash !== sourceHash ? context.previousRun.runId : null;
  const exportData: ReconciliationExport = {
    version: sourceHash,
    state: exportState,
    period: bounds.month,
    cutoff: asOf,
    totals,
    exceptions,
    evidenceRefs,
    csv: safeFinanceCsv(exceptions),
    supersedesRunId
  };
  return {
    ok: true, period: bounds.month, cutoff: asOf, state, incomplete, runId, exceptions, totals,
    exportStatus: exportState, export: exportData, sourceHealth, supersedesRunId
  };
}
