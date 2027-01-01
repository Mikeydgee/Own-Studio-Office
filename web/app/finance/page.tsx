import { requireMember } from '../../lib/access';
import {
  duplicatePeers, expenseSummary, expenseTotalBuckets, filterExpenses, isExpenseDialogPanel, isExpenseTotalKey,
  isFinanceDate, possibleDuplicateIds, type Expense, type ExpenseDialogPanel, type ExpenseTotalBuckets, type ExpenseTotalKey
} from '../../lib/finance';
import { londonToday } from '../../lib/growth';
import { incomeMovementDelta, incomeSummary, projectMargin, type Income } from '../../lib/income';
import { isEnquiryId } from '../../lib/studio';
import { Shell } from '../shell';
import { FinanceView } from './view';
import { CommercialTrace } from './commercial-trace';
import { Milestones } from './milestones';
import { FinanceRolloutPage, isFinanceRolloutView } from './rollout-page';

export const dynamic = 'force-dynamic';

export default async function Finance({ searchParams }: {
  searchParams: Promise<{
    notice?: string; from?: string; to?: string; project?: string; evidence?: string; add?: string;
    expense?: string; panel?: string; total?: string; view?: string; period?: string; cutoff?: string;
  }>;
}) {
  const params = await searchParams;
  if (isFinanceRolloutView(params.view)) {
    return <FinanceRolloutPage view={params.view} params={params} />;
  }
  const { db, owner } = await requireMember();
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

  // PERF-06: bound the expense read by the selected dates and cap the pages.
  // An over-cap read is marked unavailable rather than showing a partial total.
  const pageSize = 250;
  const maxExpensePages = 4;
  const readExpenses = async () => {
    const rows: Expense[] = [];
    for (let page = 0; page < maxExpensePages; page += 1) {
      const offset = page * pageSize;
      let query = db.from('studio_expenses')
        .select('id,project_id,sourcing_item_id,decision_id,supplier,reference,category,document_date,amount_pence,vat_pence,status,paid_on,receipt_url,notes,submitted_by,created_at,updated_at,version,voided_at,voided_by,void_reason')
        .gte('document_date', start).lte('document_date', end)
        .order('document_date', { ascending: false }).order('created_at', { ascending: false }).order('id')
        .range(offset, offset + pageSize - 1);
      if (project) query = query.eq('project_id', project);
      const { data, error } = await query;
      if (error || !data) return { rows: [], unavailable: true };
      rows.push(...data as Expense[]);
      if (data.length < pageSize) return { rows, unavailable: false };
    }
    return { rows, unavailable: true };
  };
  // Margin uses all-time paid spend, so it reads a narrow column set in stable
  // pages. An over-cap read is marked unavailable rather than showing a
  // partial all-time total.
  const readPaidSpend = async () => {
    const rows: Expense[] = [];
    const maxPaidPages = 20;
    for (let page = 0; page < maxPaidPages; page += 1) {
      const offset = page * pageSize;
      let query = db.from('studio_expenses')
        .select('id,project_id,amount_pence,status,voided_at')
        .eq('status', 'paid').is('voided_at', null)
        .order('id').range(offset, offset + pageSize - 1);
      if (project) query = query.eq('project_id', project);
      const { data, error } = await query;
      if (error || !data) return { rows: [], unavailable: true };
      rows.push(...data as Expense[]);
      if (data.length < pageSize) return { rows, unavailable: false };
    }
    return { rows, unavailable: true };
  };

  const [expenses, paidSpend, projects, sourcing, decisions] = await Promise.all([
    readExpenses(),
    owner ? readPaidSpend() : Promise.resolve({ rows: [] as Expense[], unavailable: false }),
    db.from('studio_projects').select('id,title').order('title').limit(500),
    db.from('studio_sourcing_items').select('id,project_id,title,status')
      .in('status', ['approved', 'ordered']).is('voided_at', null).order('title').limit(500),
    db.from('studio_project_decisions').select('id,project_id,title,status,cost_impact_pence')
      .eq('status', 'approved').order('title').limit(500)
  ]);

  const selectedProject = owner && project
    ? await db.from('studio_projects').select('source_enquiry_id').eq('id', project).maybeSingle() : null;
  const quoteOptions = selectedProject?.data?.source_enquiry_id
    ? await db.from('studio_quote_documents').select('id,version,total_pence,sent_on,valid_until')
      .eq('enquiry_id', selectedProject.data.source_enquiry_id).eq('status', 'sent').order('version', { ascending: false }).limit(50)
    : null;
  const incomeRows: Income[] = [];
  let incomeUnavailable = false;
  if (owner) {
    // PostgREST may cap a single response. Fetch stable pages before calculating
    // totals, and filter by project at the database rather than after the cap.
    for (let offset = 0; ; offset += pageSize) {
      let query = db.from('studio_income')
        .select(`id,project_id,customer,reference,kind,status,amount_pence,paid_pence,credit_pence,undated_pence,
          issued_on,due_on,paid_on,notes,created_by,created_at,updated_at,version,voided_at,voided_by,void_reason,accepted_quote_id,accepted_quote_version,accepted_milestone_sequence,accepted_on,
          movements:studio_income_movements!studio_income_movements_income_id_fkey(id,kind,amount_pence,effective_on,evidence,reverses_id)`)
        .order('issued_on', { ascending: false }).order('created_at', { ascending: false }).order('id')
        .range(offset, offset + pageSize - 1);
      if (project) query = query.eq('project_id', project);
      const { data, error } = await query;
      if (error || !data) {
        incomeUnavailable = true;
        break;
      }
      const page = data as Income[];
      // Never show a plausible period number if nested results were truncated
      // or a settlement changed while reading the ledger.
      if (page.some((row) => row.kind !== 'credit_note' &&
        row.movements.reduce((sum, event) => sum + incomeMovementDelta(event), 0) !== row.paid_pence - row.undated_pence)) {
        incomeUnavailable = true;
        break;
      }
      incomeRows.push(...page);
      if (data.length < pageSize) break;
    }
  }

  const unavailable = expenses.unavailable;
  const linksUnavailable = Boolean(projects.error || sourcing.error || decisions.error);
  const allRows = expenses.rows;
  const incomeFigures = owner && !incomeUnavailable ? incomeSummary(incomeRows, start, end, today) : null;
  const margins = owner && !incomeUnavailable && !expenses.unavailable && !paidSpend.unavailable
    ? projectMargin(incomeRows, paidSpend.rows, project) : [];
  const periodRows = allRows.filter((row) => row.document_date >= start && row.document_date <= end
    && (!project || row.project_id === project));
  const rows = filterExpenses(periodRows, { evidence });
  const duplicateIds = [...possibleDuplicateIds(allRows)];
  const summaryRows = project ? allRows.filter((row) => row.project_id === project) : allRows;
  const summary = owner && !expenses.unavailable ? {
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
      income={incomeUnavailable ? [] : incomeRows}
      incomeFigures={incomeFigures}
      margins={margins}
      quotes={quoteOptions?.data ?? []}
      quotesUnavailable={Boolean(quoteOptions?.error || selectedProject?.error)}
      incomeUnavailable={incomeUnavailable}
      notice={params.notice}
      unavailable={unavailable}
      linksUnavailable={linksUnavailable}
      marginUnavailable={owner && (Boolean(expenses.unavailable) || incomeUnavailable || Boolean(paidSpend.unavailable))}
    />
    {owner && project && !incomeUnavailable && <Milestones project={project} today={today}
      quotes={quoteOptions?.data ?? []} invoices={incomeRows.map((row) => ({ ...row, accepted_quote_id: row.accepted_quote_id ?? null }))} />}
    {owner && project && <CommercialTrace project={project} cashMargin={margins.find((row) => row.projectId === project)?.marginPence ?? null} />}
  </Shell>;
}
