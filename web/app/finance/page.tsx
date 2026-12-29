import { requireMember } from '../../lib/access';
import {
  duplicatePeers, expenseSummary, expenseTotalBuckets, filterExpenses, isExpenseDialogPanel, isExpenseTotalKey,
  isFinanceDate, possibleDuplicateIds, type Expense, type ExpenseDialogPanel, type ExpenseTotalBuckets, type ExpenseTotalKey
} from '../../lib/finance';
import { londonToday } from '../../lib/growth';
import { isEnquiryId } from '../../lib/studio';
import { Shell } from '../shell';
import { FinanceView } from './view';

export const dynamic = 'force-dynamic';

export default async function Finance({ searchParams }: {
  searchParams: Promise<{
    notice?: string; from?: string; to?: string; project?: string; evidence?: string; add?: string;
    expense?: string; panel?: string; total?: string;
  }>;
}) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  const today = londonToday();
  const monthStart = `${today.slice(0, 8)}01`;
  const from = isFinanceDate(params.from ?? '') ? params.from! : monthStart;
  const to = isFinanceDate(params.to ?? '') ? params.to! : today;
  const start = from <= to ? from : to;
  const end = from <= to ? to : from;
  const project = isEnquiryId(params.project) ? params.project : undefined;
  const evidence = params.evidence === '1';
  const expenseId = isEnquiryId(params.expense) ? params.expense : null;
  const missingExpense = Boolean(params.expense && !expenseId);
  const requestedPanel = isExpenseDialogPanel(params.panel) ? params.panel : null;
  const rangeOpen = params.panel === 'range';
  const add = params.add === '1' || params.panel === 'add';

  const [expenses, projects, sourcing, decisions] = await Promise.all([
    db.from('studio_expenses')
      .select('id,project_id,sourcing_item_id,decision_id,supplier,reference,category,document_date,amount_pence,vat_pence,status,paid_on,receipt_url,notes,submitted_by,created_at,updated_at,version,voided_at,voided_by,void_reason')
      .order('document_date', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
    db.from('studio_projects').select('id,title').order('title').limit(500),
    db.from('studio_sourcing_items').select('id,project_id,title,status')
      .in('status', ['approved', 'ordered']).is('voided_at', null).order('title').limit(500),
    db.from('studio_project_decisions').select('id,project_id,title,status,cost_impact_pence')
      .eq('status', 'approved').order('title').limit(500)
  ]);

  const unavailable = Boolean(expenses.error);
  const linksUnavailable = Boolean(projects.error || sourcing.error || decisions.error);
  const allRows = (expenses.data ?? []) as Expense[];
  const periodRows = allRows.filter((row) => row.document_date >= start && row.document_date <= end
    && (!project || row.project_id === project));
  const rows = filterExpenses(periodRows, { evidence });
  const duplicateIds = [...possibleDuplicateIds(allRows)];
  const summaryRows = project ? allRows.filter((row) => row.project_id === project) : allRows;
  const summary = owner && !unavailable ? {
    ...expenseSummary(summaryRows, start, end),
    evidenceCount: periodRows.filter((row) => !row.voided_at && row.status !== 'committed' && !row.receipt_url).length
  } : null;
  const totals: ExpenseTotalBuckets | null = owner && !unavailable ? expenseTotalBuckets(summaryRows, start, end) : null;
  const totalKey: ExpenseTotalKey | null = owner && totals && isExpenseTotalKey(params.total) ? params.total : null;
  const openExpense = expenseId && !unavailable ? allRows.find((row) => row.id === expenseId) ?? null : null;
  const notFound = missingExpense || Boolean(expenseId && !openExpense && !unavailable);
  const panel: ExpenseDialogPanel | 'range' | null = openExpense
    ? (requestedPanel ?? 'details') : rangeOpen ? 'range' : null;
  const peers = openExpense ? duplicatePeers(allRows, openExpense.id) : [];

  return <Shell active="finance" owner={owner}>
    <FinanceView
      expenses={rows}
      projects={(projects.data ?? []) as { id: string; title: string }[]}
      sourcing={(sourcing.data ?? []) as { id: string; project_id: string; title: string; status: string }[]}
      decisions={(decisions.data ?? []) as { id: string; project_id: string; title: string; status: string; cost_impact_pence: number | null }[]}
      owner={owner}
      today={today}
      from={start}
      to={end}
      project={project}
      evidence={evidence}
      duplicateIds={duplicateIds}
      summary={summary}
      totals={totals}
      totalKey={totalKey}
      openExpense={openExpense}
      peers={peers}
      panel={panel}
      add={add}
      notFound={notFound}
      notice={params.notice}
      unavailable={unavailable}
      linksUnavailable={linksUnavailable}
    />
  </Shell>;
}
