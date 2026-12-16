import { expensePence, financeDate, isFinanceDate } from './finance.ts';

export const incomeKinds = {
  invoice: 'Invoice',
  receipt: 'Receipt',
  credit_note: 'Credit note'
} as const;

export type IncomeKind = keyof typeof incomeKinds;
export const isIncomeKind = (value: string): value is IncomeKind => Object.hasOwn(incomeKinds, value);

export const incomeStatuses = {
  due: 'Due',
  part_paid: 'Part paid',
  paid: 'Paid',
  void: 'Void'
} as const;

export type IncomeStatus = keyof typeof incomeStatuses;

export interface IncomeMovement {
  id: string;
  kind: 'payment' | 'reconciled_payment' | 'credit' | 'refund';
  amount_pence: number;
  effective_on: string;
  evidence: string | null;
  reverses_id?: string | null;
}

export interface Income {
  id: string;
  project_id: string | null;
  customer: string;
  reference: string | null;
  kind: IncomeKind;
  status: IncomeStatus;
  amount_pence: number;
  paid_pence: number;
  credit_pence: number;
  undated_pence: number;
  movements: IncomeMovement[];
  accepted_quote_id?: string | null;
  accepted_quote_version?: number | null;
  accepted_milestone_sequence?: number | null;
  accepted_on?: string | null;
  issued_on: string;
  due_on: string | null;
  paid_on: string | null;
  notes: string | null;
  created_by: string | null;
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

export function formatIncomePounds(pence: number | null | undefined) {
  return pence === null || pence === undefined ? '—' : gbp.format(pence / 100);
}

// Income uses the same pounds parser as expenses, so both ledgers agree.
export function incomePence(input: string) {
  // A misplaced comma must never turn £12.50 into £1,250.
  const cleaned = input.trim().replace(/^£\s*/, '');
  if (cleaned.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) return undefined;
  return expensePence(input);
}
export const isIncomeDate = isFinanceDate;
export const incomeDate = financeDate;

export interface IncomeSummary {
  invoicedPence: number;
  receivedPence: number;
  creditsIssuedPence: number;
  creditsAppliedPence: number;
  undatedPence: number;
  outstandingPence: number;
  overdueCount: number;
  openCount: number;
}

export const activeIncome = (row: Income) => !row.voided_at && row.status !== 'void';
export const incomeMovementDelta = (event: IncomeMovement) => event.kind === 'refund' ? -event.amount_pence : event.amount_pence;
export const incomeCash = (row: Income) => row.kind === 'credit_note' ? 0 : row.paid_pence - row.credit_pence;

export function canApplyCredit(note: Income, invoice: Income) {
  return note.kind === 'credit_note' && activeIncome(note) && note.paid_pence === note.credit_pence
    && note.amount_pence > note.paid_pence
    && invoice.kind === 'invoice' && activeIncome(invoice) && invoice.amount_pence > invoice.paid_pence
    && note.project_id === invoice.project_id
    && note.customer.trim().toLowerCase() === invoice.customer.trim().toLowerCase();
}

/** Period receipts come only from evidence-backed dated movements. Legacy cash
 * is still in balances and lifetime margins; it never inherits one latest date. */
export function incomeSummary(rows: Income[], from: string, to: string, today: string): IncomeSummary {
  const active = rows.filter(activeIncome);
  const inPeriod = (date: string) => date >= from && date <= to;
  const issued = active.filter((row) => inPeriod(row.issued_on));
  const charges = active.filter((row) => row.kind !== 'credit_note');
  const events = charges.flatMap((row) => row.movements).filter((event) => inPeriod(event.effective_on));
  const open = charges.filter((row) => row.amount_pence > row.paid_pence);
  return {
    invoicedPence: issued.filter((row) => row.kind === 'invoice').reduce((sum, row) => sum + row.amount_pence, 0),
    creditsIssuedPence: issued.filter((row) => row.kind === 'credit_note').reduce((sum, row) => sum + row.amount_pence, 0),
    receivedPence: events.filter((event) => event.kind !== 'credit').reduce((sum, event) => sum + incomeMovementDelta(event), 0),
    creditsAppliedPence: events.filter((event) => event.kind === 'credit').reduce((sum, event) => sum + event.amount_pence, 0),
    undatedPence: charges.reduce((sum, row) => sum + row.undated_pence, 0),
    outstandingPence: open.reduce((sum, row) => sum + (row.amount_pence - row.paid_pence), 0),
    overdueCount: open.filter((row) => row.due_on !== null && row.due_on < today).length,
    openCount: open.length
  };
}

export interface ProjectMargin {
  projectId: string;
  receivedPence: number;
  spentPence: number;
  marginPence: number;
}

interface PaidExpense {
  project_id: string | null;
  amount_pence: number;
  status: string;
  voided_at: string | null;
}

/** Money received minus money paid out, per project. A project with no income
 * or no spend still appears, so a loss is never hidden. */
export function projectMargin(income: Income[], expenses: PaidExpense[], project?: string): ProjectMargin[] {
  const received = new Map<string, number>();
  for (const row of income) {
    if (!row.project_id || (project && row.project_id !== project) || !activeIncome(row) || row.kind === 'credit_note') continue;
    received.set(row.project_id, (received.get(row.project_id) ?? 0) + incomeCash(row));
  }
  const spent = new Map<string, number>();
  for (const row of expenses) {
    if (!row.project_id || (project && row.project_id !== project) || row.voided_at || row.status !== 'paid') continue;
    spent.set(row.project_id, (spent.get(row.project_id) ?? 0) + row.amount_pence);
  }
  return [...new Set([...received.keys(), ...spent.keys()])]
    .map((projectId) => {
      const receivedPence = received.get(projectId) ?? 0;
      const spentPence = spent.get(projectId) ?? 0;
      return { projectId, receivedPence, spentPence, marginPence: receivedPence - spentPence };
    })
    .sort((a, b) => a.marginPence - b.marginPence);
}
