export const expenseCategories = {
  materials: 'Materials and finishes',
  delivery: 'Delivery and install',
  subcontractor: 'Subcontractor',
  travel: 'Travel',
  software: 'Software and subscriptions',
  office: 'Studio overhead',
  other: 'Other'
} as const;

export type ExpenseCategory = keyof typeof expenseCategories;
export const isExpenseCategory = (value: string): value is ExpenseCategory => Object.hasOwn(expenseCategories, value);

export const expenseStatuses = {
  committed: 'Committed',
  invoiced: 'Invoice received',
  paid: 'Paid'
} as const;

export type ExpenseStatus = keyof typeof expenseStatuses;

export interface Expense {
  id: string;
  project_id: string | null;
  sourcing_item_id: string | null;
  decision_id: string | null;
  supplier: string;
  reference: string;
  category: ExpenseCategory;
  document_date: string;
  amount_pence: number;
  vat_pence: number;
  status: ExpenseStatus;
  paid_on: string | null;
  receipt_url: string | null;
  notes: string | null;
  submitted_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
}

const gbp = new Intl.NumberFormat('en-GB', {
  style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2
});

export function formatExpensePounds(pence: number | null | undefined) {
  return pence === null || pence === undefined ? '—' : gbp.format(pence / 100);
}

/** Parse a pounds input to pence. Zero is valid for VAT; the caller sets the
 * minimum for the amount. Empty input is null, malformed input is undefined. */
export function expensePence(value: string): number | null | undefined {
  const text = value.trim().replace(/^£/, '').replaceAll(',', '');
  if (!text) return null;
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(text)) return undefined;
  const [whole, fraction = ''] = text.split('.');
  const pence = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(pence) && pence <= 100_000_000 ? pence : undefined;
}

export function isFinanceDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

export function financeDate(value: string | null) {
  if (!value || !isFinanceDate(value.slice(0, 10))) return '—';
  return shortDate.format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
}

export interface ExpenseSummary {
  committedPence: number;
  invoicedPence: number;
  paidPence: number;
  vatPence: number;
  evidenceCount: number;
  count: number;
}

/** Totals exclude voided rows. Open commitments and unpaid invoices are
 * current, so they are not limited by the ledger dates. Paid rows can be
 * limited to the paid-date window, which is not the same as the document date. */
export function expenseSummary(rows: Expense[], paidFrom?: string, paidTo?: string): ExpenseSummary {
  const active = rows.filter((row) => !row.voided_at);
  const paid = active.filter((row) => row.status === 'paid'
    && (paidFrom === undefined || (row.paid_on !== null && row.paid_on >= paidFrom
      && row.paid_on <= (paidTo ?? paidFrom))));
  const total = (status: ExpenseStatus) => active
    .filter((row) => row.status === status)
    .reduce((sum, row) => sum + row.amount_pence, 0);
  return {
    committedPence: total('committed'),
    invoicedPence: total('invoiced'),
    paidPence: paid.reduce((sum, row) => sum + row.amount_pence, 0),
    vatPence: paid.reduce((sum, row) => sum + row.vat_pence, 0),
    evidenceCount: active.filter((row) => row.status !== 'committed' && !row.receipt_url).length,
    count: active.length
  };
}

export interface ExpenseFilter {
  project?: string;
  evidence?: boolean;
}

export const expenseDialogPanels = ['details', 'invoice', 'paid', 'receipt', 'duplicate', 'void'] as const;
export type ExpenseDialogPanel = (typeof expenseDialogPanels)[number];
export function isExpenseDialogPanel(value: unknown): value is ExpenseDialogPanel {
  return typeof value === 'string' && (expenseDialogPanels as readonly string[]).includes(value);
}

export const expenseTotalKeys = ['committed', 'invoiced', 'paid'] as const;
export type ExpenseTotalKey = (typeof expenseTotalKeys)[number];
export function isExpenseTotalKey(value: unknown): value is ExpenseTotalKey {
  return typeof value === 'string' && (expenseTotalKeys as readonly string[]).includes(value);
}

/** Only secure https links to the studio document store are valid receipts. */
export function isReceiptUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length <= 2048 && /^https:\/\/\S+$/.test(value);
}

export type ExpenseFlagKey = 'possible_duplicate' | 'not_invoiced' | 'not_paid' | 'no_receipt';
export interface ExpenseFlag { key: ExpenseFlagKey; label: string }

export const expenseFlagLabels: Record<ExpenseFlagKey, string> = {
  possible_duplicate: 'Possible duplicate',
  not_invoiced: 'Committed, not invoiced',
  not_paid: 'Invoiced, not paid',
  no_receipt: 'No receipt link'
};

/** What is missing on one row. A committed row does not need a receipt yet. */
export function expenseFlags(
  expense: Pick<Expense, 'status' | 'receipt_url' | 'voided_at'>,
  duplicate = false
): ExpenseFlag[] {
  if (expense.voided_at) return [];
  const flags: ExpenseFlag[] = [];
  if (duplicate) flags.push({ key: 'possible_duplicate', label: expenseFlagLabels.possible_duplicate });
  if (expense.status === 'committed') flags.push({ key: 'not_invoiced', label: expenseFlagLabels.not_invoiced });
  if (expense.status === 'invoiced') flags.push({ key: 'not_paid', label: expenseFlagLabels.not_paid });
  if (expense.status !== 'committed' && !expense.receipt_url) {
    flags.push({ key: 'no_receipt', label: expenseFlagLabels.no_receipt });
  }
  return flags;
}

export type ExpenseNextStepKey = 'none' | 'review_duplicate' | 'record_invoice' | 'add_receipt' | 'mark_paid';
export interface ExpenseNextStep {
  key: ExpenseNextStepKey;
  text: string;
  actionLabel: string | null;
  panel: ExpenseDialogPanel | null;
  ownerOnly: boolean;
  waitsOn: 'nobody' | 'owner' | 'you';
  flags: ExpenseFlag[];
}

/** One plain next step per row, with the single action that fits the state. */
export function expenseNextStep(
  expense: Expense,
  options: { owner: boolean; duplicate?: boolean }
): ExpenseNextStep {
  const flags = expenseFlags(expense, Boolean(options.duplicate));
  if (expense.voided_at) {
    return {
      key: 'none', text: 'Voided. The row and its reason stay in the ledger for the audit trail. No action is needed.',
      actionLabel: null, panel: null, ownerOnly: false, waitsOn: 'nobody', flags
    };
  }
  if (options.duplicate) {
    return {
      key: 'review_duplicate',
      text: options.owner
        ? 'Check this possible duplicate. Compare the rows, then void the wrong one with a reason if needed.'
        : 'Possible duplicate. The studio owner will review this before payment.',
      actionLabel: options.owner ? 'Review duplicate' : 'View duplicate',
      panel: 'duplicate', ownerOnly: true, waitsOn: options.owner ? 'you' : 'owner', flags
    };
  }
  if (expense.status === 'committed') {
    return {
      key: 'record_invoice',
      text: options.owner
        ? 'Record the invoice date when the invoice arrives.'
        : 'Waiting for the invoice. The studio owner records the invoice date.',
      actionLabel: options.owner ? 'Record invoice date' : null,
      panel: options.owner ? 'invoice' : null, ownerOnly: true, waitsOn: options.owner ? 'you' : 'owner', flags
    };
  }
  if (!expense.receipt_url) {
    return {
      key: 'add_receipt',
      text: expense.status === 'paid'
        ? 'Add the receipt link so this payment has its evidence on file.'
        : 'Add the receipt link, then mark the invoice paid.',
      actionLabel: 'Add receipt link', panel: 'receipt', ownerOnly: false, waitsOn: 'you', flags
    };
  }
  if (expense.status === 'invoiced') {
    return {
      key: 'mark_paid',
      text: options.owner
        ? 'Invoice received. Mark it paid when the payment clears.'
        : 'Invoice received. The studio owner records the payment.',
      actionLabel: options.owner ? 'Mark paid' : null,
      panel: options.owner ? 'paid' : null, ownerOnly: true, waitsOn: options.owner ? 'you' : 'owner', flags
    };
  }
  return {
    key: 'none', text: 'Paid. Nothing is waiting on this row.',
    actionLabel: null, panel: null, ownerOnly: false, waitsOn: 'nobody', flags
  };
}

export interface ExpenseTotalBucket {
  key: ExpenseTotalKey;
  label: string;
  shortLabel: string;
  pence: number;
  count: number;
  rows: Expense[];
  detail: string;
}
export type ExpenseTotalBuckets = Record<ExpenseTotalKey, ExpenseTotalBucket>;

/** The exact rows behind each total. Committed and invoiced totals count all
 * open rows for the project, while paid rows use the paid date in the range. */
export function expenseTotalBuckets(rows: Expense[], paidFrom?: string, paidTo?: string): ExpenseTotalBuckets {
  const active = rows.filter((row) => !row.voided_at);
  const committed = active.filter((row) => row.status === 'committed');
  const invoiced = active.filter((row) => row.status === 'invoiced');
  const paid = active.filter((row) => row.status === 'paid'
    && (paidFrom === undefined || (row.paid_on !== null && row.paid_on >= paidFrom
      && row.paid_on <= (paidTo ?? paidFrom))));
  const sum = (list: Expense[]) => list.reduce((total, row) => total + row.amount_pence, 0);
  const paidRange = paidFrom === undefined
    ? 'any paid date'
    : `a paid date from ${financeDate(paidFrom)} to ${financeDate(paidTo ?? paidFrom)}`;
  return {
    committed: {
      key: 'committed', label: 'Open commitments', shortLabel: 'Not yet invoiced, all dates',
      pence: sum(committed), count: committed.length, rows: committed,
      detail: 'Every committed row that is not voided, across all dates. These rows are not invoiced yet.'
    },
    invoiced: {
      key: 'invoiced', label: 'Invoices to pay', shortLabel: 'Invoice received, not paid, all dates',
      pence: sum(invoiced), count: invoiced.length, rows: invoiced,
      detail: 'Every row with an invoice received that is not paid or voided, across all dates.'
    },
    paid: {
      key: 'paid', label: 'Paid in this period',
      shortLabel: paidFrom === undefined
        ? 'Paid rows, all dates'
        : `Payment date ${financeDate(paidFrom)} – ${financeDate(paidTo ?? paidFrom)}`,
      pence: sum(paid), count: paid.length, rows: paid,
      detail: `Every paid row that is not voided with ${paidRange}. Amounts include VAT.`
    }
  };
}

export interface FinanceRangePreset { key: 'this_month' | 'last_month' | 'last_30' | 'this_year'; label: string; from: string; to: string }

function shiftFinanceDate(date: string, days: number) {
  const start = new Date(`${date}T12:00:00Z`);
  return new Date(start.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Quick date ranges for the range dialog, based on the Europe/London today. */
export function financeRangePresets(today: string): FinanceRangePreset[] {
  if (!isFinanceDate(today)) return [];
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = shiftFinanceDate(monthStart, -1);
  return [
    { key: 'this_month', label: 'This month', from: monthStart, to: today },
    { key: 'last_month', label: 'Last month', from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    { key: 'last_30', label: 'Last 30 days', from: shiftFinanceDate(today, -29), to: today },
    { key: 'this_year', label: 'This year', from: `${today.slice(0, 4)}-01-01`, to: today }
  ];
}

export function filterExpenses(rows: Expense[], filter: ExpenseFilter) {
  return rows.filter((row) => {
    if (filter.project && row.project_id !== filter.project) return false;
    if (filter.evidence && (row.voided_at || row.status === 'committed' || row.receipt_url)) return false;
    return true;
  });
}

type DuplicateCandidate = Pick<Expense, 'id' | 'supplier' | 'reference' | 'amount_pence' | 'document_date' | 'voided_at'>;

const normalExpenseText = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

/** Two active rows may repeat: the same supplier and reference, or the same
 * supplier and amount within a week. The owner still decides whether to void. */
export function likelyDuplicateExpense(a: DuplicateCandidate, b: DuplicateCandidate) {
  if (a.id === b.id || a.voided_at || b.voided_at) return false;
  if (normalExpenseText(a.supplier) !== normalExpenseText(b.supplier)) return false;
  const sameReference = normalExpenseText(a.reference) !== ''
    && normalExpenseText(a.reference) === normalExpenseText(b.reference);
  const sameAmountSoon = a.amount_pence === b.amount_pence
    && Math.abs(Date.parse(`${a.document_date}T12:00:00Z`) - Date.parse(`${b.document_date}T12:00:00Z`))
      <= 7 * 86_400_000;
  return sameReference || sameAmountSoon;
}

/** Flag rows that may repeat. */
export function possibleDuplicateIds(rows: DuplicateCandidate[]) {
  const groups = new Map<string, DuplicateCandidate[]>();
  for (const row of rows) {
    if (row.voided_at) continue;
    const key = normalExpenseText(row.supplier);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  const flagged = new Set<string>();
  for (const group of groups.values()) {
    for (let left = 0; left < group.length; left += 1) {
      for (let right = left + 1; right < group.length; right += 1) {
        if (likelyDuplicateExpense(group[left], group[right])) {
          flagged.add(group[left].id);
          flagged.add(group[right].id);
        }
      }
    }
  }
  return flagged;
}

/** The other active rows that may repeat one row. */
export function duplicatePeers(rows: Expense[], id: string) {
  const target = rows.find((row) => row.id === id);
  if (!target || target.voided_at) return [];
  return rows.filter((row) => likelyDuplicateExpense(target, row));
}

export const financeCsvColumns = ['Date', 'Supplier', 'Reference', 'Project', 'Category', 'Status', 'Net', 'VAT', 'Gross', 'Paid on', 'Receipt link', 'Notes', 'Voided'] as const;
export const financeCsvHeader = financeCsvColumns.map((column) => `"${column}"`).join(',');

export type ExpenseCsvFields = Pick<Expense, 'id' | 'project_id' | 'supplier' | 'reference' | 'category'
  | 'document_date' | 'amount_pence' | 'vat_pence' | 'status' | 'paid_on' | 'receipt_url' | 'notes' | 'voided_at'>;

export function financeCsvRows(rows: ExpenseCsvFields[], projects: Map<string, string>) {
  return rows.map((row) => ({
    Date: row.document_date,
    Supplier: row.supplier,
    Reference: row.reference,
    Project: row.project_id ? projects.get(row.project_id) ?? 'Unknown project' : 'Studio overhead',
    Category: expenseCategories[row.category],
    Status: row.voided_at ? 'Voided' : expenseStatuses[row.status],
    Net: ((row.amount_pence - row.vat_pence) / 100).toFixed(2),
    VAT: (row.vat_pence / 100).toFixed(2),
    Gross: (row.amount_pence / 100).toFixed(2),
    'Paid on': row.paid_on ?? '',
    'Receipt link': row.receipt_url ?? '',
    Notes: row.notes ?? '',
    Voided: row.voided_at ? 'Yes' : ''
  }));
}
