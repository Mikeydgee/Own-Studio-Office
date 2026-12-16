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

export function filterExpenses(rows: Expense[], filter: ExpenseFilter) {
  return rows.filter((row) => {
    if (filter.project && row.project_id !== filter.project) return false;
    if (filter.evidence && (row.voided_at || row.status === 'committed' || row.receipt_url)) return false;
    return true;
  });
}

/** Flag rows that may repeat: the same supplier and reference, or the same
 * supplier and amount within a week. The owner still decides whether to void. */
export function possibleDuplicateIds(rows: Pick<Expense, 'id' | 'supplier' | 'reference' | 'amount_pence' | 'document_date' | 'voided_at'>[]) {
  const normal = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    if (row.voided_at) continue;
    const key = normal(row.supplier);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  const flagged = new Set<string>();
  for (const group of groups.values()) {
    for (let left = 0; left < group.length; left += 1) {
      for (let right = left + 1; right < group.length; right += 1) {
        const a = group[left];
        const b = group[right];
        const sameReference = normal(a.reference) !== '' && normal(a.reference) === normal(b.reference);
        const sameAmountSoon = a.amount_pence === b.amount_pence
          && Math.abs(Date.parse(`${a.document_date}T12:00:00Z`) - Date.parse(`${b.document_date}T12:00:00Z`))
            <= 7 * 86_400_000;
        if (sameReference || sameAmountSoon) {
          flagged.add(a.id);
          flagged.add(b.id);
        }
      }
    }
  }
  return flagged;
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
