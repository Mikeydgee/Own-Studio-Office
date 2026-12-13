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

export interface Income {
  id: string;
  project_id: string | null;
  customer: string;
  reference: string | null;
  kind: IncomeKind;
  status: IncomeStatus;
  amount_pence: number;
  paid_pence: number;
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
export const incomePence = expensePence;
export const isIncomeDate = isFinanceDate;
export const incomeDate = financeDate;

export interface IncomeSummary {
  invoicedPence: number;
  receivedPence: number;
  outstandingPence: number;
  overdueCount: number;
  openCount: number;
}

/** Invoiced and received use the selected dates. Outstanding is every open
 * row, because money owed today does not belong to one month. */
export function incomeSummary(rows: Income[], from: string, to: string, today: string): IncomeSummary {
  const active = rows.filter((row) => !row.voided_at && row.status !== 'void');
  const invoiced = active
    .filter((row) => row.issued_on >= from && row.issued_on <= to)
    .reduce((sum, row) => sum + row.amount_pence, 0);
  const received = active
    .filter((row) => row.paid_on !== null && row.paid_on >= from && row.paid_on <= to)
    .reduce((sum, row) => sum + row.paid_pence, 0);
  const open = active.filter((row) => row.status === 'due' || row.status === 'part_paid');
  return {
    invoicedPence: invoiced,
    receivedPence: received,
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
export function projectMargin(income: Income[], expenses: PaidExpense[]): ProjectMargin[] {
  const received = new Map<string, number>();
  for (const row of income) {
    if (!row.project_id || row.voided_at || row.status === 'void') continue;
    received.set(row.project_id, (received.get(row.project_id) ?? 0) + row.paid_pence);
  }
  const spent = new Map<string, number>();
  for (const row of expenses) {
    if (!row.project_id || row.voided_at || row.status !== 'paid') continue;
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
