import Link from 'next/link';
import { AlertTriangle, Download, ExternalLink, Plus, ReceiptText } from 'lucide-react';
import {
  expenseCategories, expenseStatuses, financeDate, formatExpensePounds, type Expense, type ExpenseSummary
} from '../../lib/finance';
import {
  canApplyCredit, formatIncomePounds, incomeCash, incomeDate, incomeKinds, incomeStatuses, type Income, type IncomeSummary, type ProjectMargin
} from '../../lib/income';
import { markExpenseInvoiced, markExpensePaid, submitExpense, voidExpense } from './actions';
import { applyIncomeCredit, invoiceAcceptedQuote, reconcileIncomePayment, recordIncomePayment, recordIncomeRefund, submitIncome, voidIncome } from './income-actions';
import styles from './finance.module.css';

const notices: Record<string, string> = {
  saved: 'Expense saved. The owner can see it in the ledger.',
  invoiced: 'The invoice date is saved.',
  paid: 'The payment is recorded.',
  voided: 'The expense is voided. The row stays in the ledger for the audit trail.',
  invalid: 'Check the supplier, reference, date, amount and VAT.',
  denied: 'Only an owner can settle or void an expense.',
  changed: 'That expense changed. Refresh and try again.',
  'income-saved': 'Income saved. It now appears in the income list.',
  'income-paid': 'Payment recorded against the ledger.',
  'income-refunded': 'Refund recorded against the original receipt. This did not send money.',
  'income-invoiced': 'Invoice recorded from the accepted quote version. Nothing was sent.',
  'variation-order-linked': 'Accepted variation and existing supplier order linked. No new order was placed.',
  'variation-order-invalid': 'Could not link the evidence. Check the accepted revision, owner permission and recorded order.',
  'milestone-plan-saved': 'Agreed milestone schedule recorded. No invoice was created.',
  'milestone-invoice-saved': 'Milestone invoice recorded. Nothing was sent and no money moved.',
  'milestone-invalid': 'Milestone evidence could not be recorded. Check dates, exact quote total, existing schedule and unique invoice reference.',
  'supplier-substitution-recorded': 'Substitution linked. Existing approval and invoice evidence is unchanged.',
  'supplier-substitution-invalid': 'Substitution could not be linked. Check the approved replacement and original order.',
  'income-quote-invalid': 'Could not record the invoice. Check the accepted version, dates, unique invoice reference and evidence.',
  'income-voided': 'Income voided. The row stays in the ledger for the audit trail.',
  'income-invalid': 'Check the customer, dates, amount and reference.',
  'income-changed': 'That income could not be updated. Check the remaining balance and dates, then try again.',
  'income-reconciled': 'Historical payment dated from evidence. The overall balance is unchanged.',
  'income-credited': 'Credit applied to the invoice. No cash receipt was recorded.',
  'income-credit-invalid': 'Credit could not be applied. Check the invoice, dates and available balances.'
};

const goodNotice = (notice?: string) => notice === 'saved' || notice === 'invoiced' || notice === 'paid'
  || notice === 'voided' || notice === 'income-saved' || notice === 'income-paid' || notice === 'income-voided'
  || notice === 'income-reconciled' || notice === 'income-credited' || notice === 'income-refunded' || notice === 'income-invoiced' || notice === 'supplier-substitution-recorded' || notice === 'milestone-plan-saved' || notice === 'milestone-invoice-saved' || notice === 'variation-order-linked';

interface ProjectOption { id: string; title: string }
interface SourcingOption { id: string; project_id: string; title: string; status: string }
interface DecisionOption { id: string; project_id: string; title: string; status: string; cost_impact_pence: number | null }

function tone(expense: Expense) {
  if (expense.voided_at) return 'failed';
  if (expense.status === 'paid') return 'done';
  if (expense.status === 'invoiced') return 'review';
  return undefined;
}

function ExpenseRow({ expense, projects, sourcing, decisions, owner, today, duplicates }: {
  expense: Expense;
  projects: Map<string, string>;
  sourcing: Map<string, string>;
  decisions: Map<string, string>;
  owner: boolean;
  today: string;
  duplicates: Set<string>;
}) {
  const projectName = expense.project_id ? projects.get(expense.project_id) : null;
  const purchaseName = expense.sourcing_item_id ? sourcing.get(expense.sourcing_item_id) : null;
  const changeName = expense.decision_id ? decisions.get(expense.decision_id) : null;
  const voided = Boolean(expense.voided_at);

  return <li className={styles.row} data-voided={voided} id={`expense-${expense.id}`}>
    <div className={styles.rowMain}>
      <div className={styles.rowTop}>
        <span className="status" data-status={tone(expense)}>{voided ? 'Voided' : expenseStatuses[expense.status]}</span>
        <span className={styles.category}>{expenseCategories[expense.category]}</span>
        {duplicates.has(expense.id) && <span className="status" data-status="review">Possible duplicate</span>}
        {!voided && expense.status !== 'committed' && !expense.receipt_url &&
          <span className="status" data-status="review">Receipt missing</span>}
      </div>
      <div className={styles.headline}>
        <h3>{expense.supplier}</h3>
        <strong>{formatExpensePounds(expense.amount_pence)}</strong>
      </div>
      <p className={styles.reference}>{expense.reference} · {financeDate(expense.document_date)}</p>
      <p className={styles.meta}>
        {expense.project_id
          ? <Link href={`/projects/${expense.project_id}`}>{projectName ?? 'Project'}</Link>
          : 'Studio overhead'}
        {' · '}Net {formatExpensePounds(expense.amount_pence - expense.vat_pence)}
        {' · '}VAT {formatExpensePounds(expense.vat_pence)}
        {expense.paid_on && <> · Paid {financeDate(expense.paid_on)}</>}
      </p>
      {(purchaseName || changeName) && <p className={styles.linkNote}>
        {purchaseName && <>Purchase: {purchaseName}</>}
        {purchaseName && changeName && ' · '}
        {changeName && <>Approved change: {changeName}</>}
      </p>}
      {expense.notes && <p className={styles.notes}>{expense.notes}</p>}
      <div className={styles.links}>
        {expense.receipt_url && <a href={expense.receipt_url} target="_blank" rel="noreferrer">
          Receipt <ExternalLink size={12} aria-hidden />
        </a>}
        {voided && <span>Voided {financeDate(expense.voided_at?.slice(0, 10) ?? null)}: {expense.void_reason}</span>}
      </div>
    </div>

    {owner && !voided && <div className={styles.actions}>
      {expense.status === 'committed' && <form className={styles.actionForm} action={markExpenseInvoiced}>
        <input type="hidden" name="expense" value={expense.id} />
        <input type="hidden" name="version" value={expense.version} />
        <input type="hidden" name="project" value={expense.project_id ?? ''} />
        <label>Invoice date<input name="invoice_date" type="date" required defaultValue={today}
          min={expense.document_date} max={today} /></label>
        <button className="button secondary">Invoice received</button>
      </form>}

      {expense.status !== 'paid' && <form className={styles.actionForm} action={markExpensePaid}>
        <input type="hidden" name="expense" value={expense.id} />
        <input type="hidden" name="version" value={expense.version} />
        <input type="hidden" name="project" value={expense.project_id ?? ''} />
        <label>Paid on<input name="paid_on" type="date" required defaultValue={today}
          min={expense.document_date} max={today} /></label>
        <button className="button">Mark paid</button>
      </form>}

      <details className={styles.void}>
        <summary>Void this record</summary>
        <form className={styles.actionForm} action={voidExpense}>
          <input type="hidden" name="expense" value={expense.id} />
          <input type="hidden" name="version" value={expense.version} />
          <input type="hidden" name="project" value={expense.project_id ?? ''} />
          <label>Reason<input name="reason" required maxLength={500} placeholder="Duplicate invoice" /></label>
          <button className="button secondary">Void expense</button>
        </form>
      </details>
    </div>}
  </li>;
}

function ExpenseForm({ projects, sourcing, decisions, today, project, startOpen }: {
  projects: ProjectOption[];
  sourcing: SourcingOption[];
  decisions: DecisionOption[];
  today: string;
  project?: string;
  startOpen: boolean;
}) {
  const purchaseGroups = projects
    .map((option) => ({ ...option, items: sourcing.filter((item) => item.project_id === option.id) }))
    .filter((group) => group.items.length > 0);
  const changeGroups = projects
    .map((option) => ({ ...option, items: decisions.filter((item) => item.project_id === option.id) }))
    .filter((group) => group.items.length > 0);

  return <details className={styles.add} id="add" open={startOpen}>
    <summary className={styles.addSummary}><Plus size={16} aria-hidden /> Add an expense</summary>
    <form className={`stack ${styles.addForm}`} action={submitExpense}>
      <div className="form-grid">
        <label>Project<select name="project" defaultValue={project ?? ''}>
          <option value="">Studio overhead</option>
          {projects.map((option) => <option value={option.id} key={option.id}>{option.title}</option>)}
        </select></label>
        <label>Category<select name="category" defaultValue="materials">
          {Object.entries(expenseCategories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
      </div>

      <div className="form-grid">
        <label>Supplier<input name="supplier" required maxLength={160} placeholder="Supplier or shop" /></label>
        <label>Invoice or receipt reference<input name="reference" required maxLength={120} placeholder="INV-1042" /></label>
      </div>

      <div className="form-grid">
        <label>Document date<input name="document_date" type="date" required defaultValue={today}
          max={today} /></label>
        <label>Status<select name="status" defaultValue="committed">
          <option value="committed">Committed · not invoiced yet</option>
          <option value="invoiced">Invoice received · not paid</option>
        </select></label>
      </div>

      <div className="form-grid">
        <label>Amount in pounds, including VAT<input name="amount" inputMode="decimal" required
          maxLength={20} placeholder="1250.00" /></label>
        <label>VAT included in that amount<input name="vat" inputMode="decimal" maxLength={20}
          defaultValue="0" placeholder="0.00" /></label>
      </div>

      <details className={styles.linkFields}>
        <summary>Link a purchase or an approved change</summary>
        <p className={styles.hint}>The selected row must belong to the project above. Studio overhead rows cannot link another project.</p>
        <div className="form-grid">
          <label>Purchase<select name="sourcing_item" defaultValue="">
            <option value="">No linked purchase</option>
            {purchaseGroups.map((group) => <optgroup label={group.title} key={group.id}>
              {group.items.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
            </optgroup>)}
          </select></label>
          <label>Approved change<select name="decision" defaultValue="">
            <option value="">No linked change</option>
            {changeGroups.map((group) => <optgroup label={group.title} key={group.id}>
              {group.items.map((item) => <option value={item.id} key={item.id}>
                {item.title}{item.cost_impact_pence !== null ? ` · ${formatExpensePounds(item.cost_impact_pence)}` : ''}
              </option>)}
            </optgroup>)}
          </select></label>
        </div>
      </details>

      <label>Receipt link<input name="receipt_url" type="url" maxLength={2048}
        placeholder="https://drive.example.com/receipt.pdf" /></label>
      <label>Notes<textarea name="notes" rows={3} maxLength={1000}
        placeholder="What the payment covers, or what the owner still needs to check." /></label>
      <p className={styles.hint}>Amounts are stored in pounds and pence. VAT is part of the gross amount. A receipt link is optional; the file stays in your document store.</p>
      <button className="button"><ReceiptText size={15} aria-hidden /> Save expense</button>
    </form>
  </details>;
}

function IncomeRow({ row, projects, creditTargets, today }: {
  row: Income; projects: Map<string, string>; creditTargets: Income[]; today: string;
}) {
  const projectName = row.project_id ? projects.get(row.project_id) : null;
  const voided = Boolean(row.voided_at) || row.status === 'void';
  const remaining = row.amount_pence - row.paid_pence;
  const isCredit = row.kind === 'credit_note';
  const creditNeedsReview = isCredit && row.paid_pence > row.credit_pence;
  const overdue = !voided && !isCredit && remaining > 0 && row.due_on !== null && row.due_on < today;
  const creditStatus = creditNeedsReview ? 'Review legacy entry' : remaining <= 0 ? 'Applied' : 'Available';
  const movements = [...row.movements].sort((a, b) => a.effective_on.localeCompare(b.effective_on) || a.id.localeCompare(b.id));
  const refundable = movements.filter((entry) => (entry.kind === 'payment' || entry.kind === 'reconciled_payment')
    && entry.amount_pence > movements.reduce((total, candidate) =>
      total + (candidate.reverses_id === entry.id ? candidate.amount_pence : 0), 0));
  const tone = voided ? 'failed' : row.status === 'paid' ? 'done' : 'review';

  return <li className={styles.row} data-voided={voided} id={`income-${row.id}`}>
    <div className={styles.rowMain}>
      <div className={styles.rowTop}>
        <span className="status" data-status={tone}>{voided ? 'Void' : isCredit ? creditStatus : row.status === 'paid' && row.credit_pence > 0 ? 'Settled' : incomeStatuses[row.status]}</span>
        <span className={styles.category}>{incomeKinds[row.kind]}</span>
        {overdue && <span className="status" data-status="attention">Overdue</span>}
      </div>
      <div className={styles.headline}>
        <h3>{row.customer}</h3>
        <strong>{formatIncomePounds(row.amount_pence)}</strong>
      </div>
      <p className={styles.reference}>
        {row.reference ?? 'No reference'} · issued {incomeDate(row.issued_on)}
        {row.due_on ? ` · due ${incomeDate(row.due_on)}` : ''}
      </p>
      <p className={styles.meta}>
        {row.project_id ? <Link href={`/projects/${row.project_id}`}>{projectName ?? 'Project'}</Link> : 'No project'}
        {' · '}{isCredit ? 'Applied ' : 'Received '}{formatIncomePounds(isCredit ? row.credit_pence : incomeCash(row))}
        {!isCredit && row.credit_pence > 0 && <> · Credit applied {formatIncomePounds(row.credit_pence)}</>}
        {!voided && remaining > 0 && !creditNeedsReview && <> · {isCredit ? 'Available ' : 'Outstanding '}{formatIncomePounds(remaining)}</>}
      </p>
      {row.accepted_quote_version && <p className={styles.meta}>From quote v{row.accepted_quote_version}{row.accepted_milestone_sequence ? ` · milestone ${row.accepted_milestone_sequence}` : ''} · acceptance recorded for {incomeDate(row.accepted_on ?? null)}</p>}
      {creditNeedsReview && !voided && <p className={styles.notes}>
        This credit note has a historical settlement that needs review against the original paperwork.
      </p>}
      {movements.length > 0 && <details>
        <summary>Payment, refund and credit history ({movements.length})</summary>
        <ul>{movements.map((entry) => <li key={entry.id}>
          {incomeDate(entry.effective_on)} · {entry.kind === 'credit' ? 'Credit applied' : entry.kind === 'refund' ? 'Refund' : 'Payment'} {formatIncomePounds(entry.amount_pence)}
          {entry.evidence && <> · Evidence: {entry.evidence}</>}
        </li>)}</ul>
      </details>}
      {row.notes && <p className={styles.notes}>{row.notes}</p>}
      {voided && <p className={styles.links}>Voided {incomeDate(row.voided_at?.slice(0, 10) ?? null)}: {row.void_reason}</p>}
    </div>

    {!voided && <div className={styles.actions}>
      {!isCredit && remaining > 0 && <form className={styles.actionForm} action={recordIncomePayment}>
        <input type="hidden" name="income" value={row.id} />
        <input type="hidden" name="version" value={row.version} />
        <input type="hidden" name="project" value={row.project_id ?? ''} />
        <label>Payment amount<input name="amount" inputMode="decimal" required maxLength={20}
          defaultValue={(remaining / 100).toFixed(2)} /></label>
        <label>Paid on<input name="paid_on" type="date" required defaultValue={today}
          min={row.issued_on} max={today} /></label>
        <label>Receipt reference<input name="evidence" required maxLength={160} placeholder="Provider or statement reference, not bank details" /></label>
        <button className="button">Record payment</button>
      </form>}

      {refundable.length > 0 && <details className={styles.void}>
        <summary>Record an actual refund</summary>
        <form className={styles.actionForm} action={recordIncomeRefund}>
          <input type="hidden" name="income" value={row.id} />
          <input type="hidden" name="version" value={row.version} />
          <input type="hidden" name="project" value={row.project_id ?? ''} />
          <p>This records a refund already made elsewhere. It does not send money.</p>
          <label>Original payment<select name="original" required defaultValue="">
            <option value="" disabled>Choose the original payment</option>
            {refundable.map((entry) => <option key={entry.id} value={entry.id}>
              {incomeDate(entry.effective_on)} · {formatIncomePounds(entry.amount_pence)} {entry.evidence ?? ''}
            </option>)}
          </select></label>
          <label>Refund amount<input name="amount" inputMode="decimal" required maxLength={20} /></label>
          <label>Refund date<input name="paid_on" type="date" min={row.issued_on} max={today} required /></label>
          <label>Refund reference<input name="evidence" required maxLength={160} /></label>
          <button className="button secondary">Record refund</button>
        </form>
      </details>}

      {row.undated_pence > 0 && <details className={styles.void}>
        <summary>Reconcile {formatIncomePounds(row.undated_pence)} in undated payments</summary>
        <form className={styles.actionForm} action={reconcileIncomePayment}>
          <input type="hidden" name="income" value={row.id} />
          <input type="hidden" name="version" value={row.version} />
          <input type="hidden" name="project" value={row.project_id ?? ''} />
          <p>Date one payment only when you have evidence. This does not record new money.</p>
          <label>Amount<input name="amount" inputMode="decimal" required maxLength={20} /></label>
          <label>Payment date<input name="paid_on" type="date" min={row.issued_on} max={today} required /></label>
          <label>Evidence reference<input name="evidence" required maxLength={160} placeholder="Bank statement or receipt reference" /></label>
          <button className="button secondary">Save evidence and date</button>
        </form>
      </details>}

      {creditTargets.length > 0 && <form className={styles.actionForm} action={applyIncomeCredit}>
        <input type="hidden" name="income" value={row.id} />
        <input type="hidden" name="version" value={row.version} />
        <input type="hidden" name="project" value={row.project_id ?? ''} />
        <label>Invoice<select name="invoice" defaultValue="" required>
          <option value="" disabled>Choose the invoice</option>
          {creditTargets.map((invoice) => <option key={invoice.id} value={invoice.id}>
            {invoice.reference ?? invoice.customer} · {incomeDate(invoice.issued_on)} · {formatIncomePounds(invoice.amount_pence - invoice.paid_pence)} outstanding
          </option>)}
        </select></label>
        <label>Credit amount<input name="amount" inputMode="decimal" required maxLength={20} /></label>
        <label>Applied on<input name="applied_on" type="date" min={row.issued_on} max={today} defaultValue={today} required /></label>
        <button className="button secondary">Apply credit</button>
      </form>}

      {row.paid_pence === 0 && movements.length === 0 && <details className={styles.void}>
        <summary>Void this row</summary>
        <form className={styles.actionForm} action={voidIncome}>
          <input type="hidden" name="income" value={row.id} />
          <input type="hidden" name="version" value={row.version} />
          <input type="hidden" name="project" value={row.project_id ?? ''} />
          <label>Reason<input name="reason" required maxLength={500} placeholder="Raised in error" /></label>
          <button className="button secondary">Void income</button>
        </form>
      </details>}
    </div>}
  </li>;
}

function IncomeForm({ projects, today, project }: {
  projects: ProjectOption[]; today: string; project?: string;
}) {
  return <details className={styles.add} id="income-add">
    <summary className={styles.addSummary}><Plus size={16} aria-hidden /> Add invoice, receipt or credit note</summary>
    <form className={`stack ${styles.addForm}`} action={submitIncome}>
      <div className="form-grid">
        <label>Customer<input name="customer" required maxLength={160} placeholder="Customer or company" /></label>
        <label>Project<select name="project" defaultValue={project ?? ''}>
          <option value="">No project</option>
          {projects.map((option) => <option value={option.id} key={option.id}>{option.title}</option>)}
        </select></label>
      </div>
      <div className="form-grid">
        <label>Kind<select name="kind" defaultValue="invoice">
          {Object.entries(incomeKinds).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        <label>Reference<input name="reference" maxLength={40} placeholder="INV-1042" /></label>
      </div>
      <div className="form-grid">
        <label>Amount in pounds<input name="amount" inputMode="decimal" required maxLength={20}
          placeholder="2400.00" /></label>
        <label>Issued on<input name="issued_on" type="date" required defaultValue={today} max={today} /></label>
      </div>
      <div className="form-grid">
        <label>Due on<input name="due_on" type="date" /></label>
        <label>Notes<input name="notes" maxLength={500} placeholder="What the invoice covers" /></label>
      </div>
      <p className={styles.hint}>Record instalments against the invoice rather than adding a second receipt. Apply credit notes to their invoice; credits are not cash.</p>
      <button className="button"><ReceiptText size={15} aria-hidden /> Save income</button>
    </form>
  </details>;
}

export function FinanceView({ expenses, projects, sourcing, decisions, owner, today, from, to, project, evidence, duplicateIds, summary, income, incomeFigures, margins, quotes = [], quotesUnavailable, add, notice, unavailable, marginUnavailable = false }: {
  expenses: Expense[];
  income: Income[];
  incomeFigures: IncomeSummary | null;
  margins: ProjectMargin[];
  quotes?: { id: string; version: number; total_pence: number; sent_on: string; valid_until: string }[];
  quotesUnavailable?: boolean;
  projects: ProjectOption[];
  sourcing: SourcingOption[];
  decisions: DecisionOption[];
  owner: boolean;
  today: string;
  from: string;
  to: string;
  project?: string;
  evidence: boolean;
  duplicateIds: string[];
  summary: ExpenseSummary | null;
  add: boolean;
  notice?: string;
  unavailable?: boolean;
  marginUnavailable?: boolean;
}) {
  const projectNames = new Map(projects.map((option) => [option.id, option.title]));
  const purchaseNames = new Map(sourcing.map((option) => [option.id, option.title]));
  const changeNames = new Map(decisions.map((option) => [option.id, option.title]));
  const duplicates = new Set(duplicateIds);
  const csvParams = new URLSearchParams({ from, to });
  if (project) csvParams.set('project', project);
  const csvHref = `/finance/export?${csvParams.toString()}`;
  const evidenceParams = new URLSearchParams({ from, to });
  if (project) evidenceParams.set('project', project);
  evidenceParams.set('evidence', '1');

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Finance</p>
        <h1>{owner ? 'Studio ledger' : 'Expenses'}<span className="period">.</span></h1>
        <p>{owner
          ? 'See what is committed, invoiced and paid across every project.'
          : 'Submit a receipt or a commitment. The owner sees the full ledger.'}</p>
      </div>
      {owner && <div className={styles.headerActions}>
        <a className="button secondary" href={csvHref}><Download size={15} aria-hidden /> Export expenses CSV</a>
      </div>}
    </header>

    {unavailable && <p className="notice" role="alert">The ledger could not be loaded. Refresh to try again.</p>}
    {notice && notices[notice] && <p className="notice" role={goodNotice(notice) ? 'status' : 'alert'}>{notices[notice]}</p>}

    {owner && summary && <section className={styles.summary} aria-label="Finance totals">
      <div className={styles.metric}>
        <span>Open commitments</span>
        <strong>{formatExpensePounds(summary.committedPence)}</strong>
        <small>Not yet invoiced</small>
      </div>
      <div className={styles.metric} data-tone="review">
        <span>Invoices to pay</span>
        <strong>{formatExpensePounds(summary.invoicedPence)}</strong>
        <small>Invoice received, not paid</small>
      </div>
      <div className={styles.metric} data-tone="done">
        <span>Paid in this period</span>
        <strong>{formatExpensePounds(summary.paidPence)}</strong>
        <small>{formatExpensePounds(summary.vatPence)} VAT on paid rows</small>
      </div>
    </section>}

    {owner && summary && <p className={styles.summaryNote}>
      Commitments and invoices to pay are all open rows. Paid uses the payment date in the selected range.
      {' '}{summary.count} active {summary.count === 1 ? 'entry' : 'entries'}.
    </p>}

    {owner && summary && summary.evidenceCount > 0 && <p className={styles.evidence}>
      <AlertTriangle size={16} aria-hidden />
      <span>{summary.evidenceCount} {summary.evidenceCount === 1 ? 'invoice needs' : 'invoices need'} a receipt link.</span>
      <Link href={`/finance?${evidenceParams.toString()}#ledger`}>Show them</Link>
    </p>}

    <section className="panel">
      <ExpenseForm projects={projects} sourcing={sourcing} decisions={decisions} today={today}
        project={project} startOpen={!expenses.length || add} />
    </section>

    <section className="panel" id="ledger">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">{owner ? 'Ledger' : 'Your submissions'}</p>
          <h2>{financeDate(from)} – {financeDate(to)}</h2>
        </div>
        <span className="status">{expenses.length} {expenses.length === 1 ? 'entry' : 'entries'}</span>
      </div>

      <form className={styles.filters} method="get">
        <label>From<input name="from" type="date" defaultValue={from} max={to} /></label>
        <label>To<input name="to" type="date" defaultValue={to} min={from} /></label>
        <label>Project<select name="project" defaultValue={project ?? ''}>
          <option value="">All projects</option>
          {projects.map((option) => <option value={option.id} key={option.id}>{option.title}</option>)}
        </select></label>
        <label className={styles.check}><input name="evidence" type="checkbox" value="1" defaultChecked={evidence} />
          Receipt missing</label>
        <button className="button secondary">Show</button>
        <Link className={styles.reset} href="/finance">Reset</Link>
      </form>

      {expenses.length === 0
        ? <div className="empty">
          <h2>No expenses in this view.</h2>
          <p>{owner ? 'Add the first receipt or commitment above.' : 'Submit a receipt or commitment above. The owner will see it in Finance.'}</p>
        </div>
        : <ul className={styles.ledger}>
          {expenses.map((expense) => <ExpenseRow key={expense.id} expense={expense} projects={projectNames}
            sourcing={purchaseNames} decisions={changeNames} owner={owner} today={today} duplicates={duplicates} />)}
        </ul>}
    </section>

    {owner && incomeFigures && <section className={styles.summary} aria-label="Income totals">
      <div className={styles.metric}>
        <span>Invoiced</span>
        <strong>{formatIncomePounds(incomeFigures.invoicedPence)}</strong>
        <small>{formatIncomePounds(incomeFigures.creditsIssuedPence)} in credit notes issued separately</small>
      </div>
      <div className={styles.metric} data-tone="done">
        <span>Net cash received</span>
        <strong>{formatIncomePounds(incomeFigures.receivedPence)}</strong>
        <small>Recorded cash receipts less refunds in this period</small>
      </div>
      <div className={styles.metric} data-tone="review">
        <span>Outstanding</span>
        <strong>{formatIncomePounds(incomeFigures.outstandingPence)}</strong>
        <small>{incomeFigures.openCount} open {incomeFigures.openCount === 1 ? 'row' : 'rows'} · {formatIncomePounds(incomeFigures.creditsAppliedPence)} credit applied this period</small>
      </div>
      <div className={styles.metric} data-tone={incomeFigures.overdueCount ? 'review' : 'done'}>
        <span>Overdue</span>
        <strong>{incomeFigures.overdueCount}</strong>
        <small>Past the due date</small>
      </div>
    </section>}

    {owner && <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Income</p><h2>What customers owe</h2></div>
        <ReceiptText size={18} aria-hidden />
      </div>
      <IncomeForm projects={projects} today={today} project={project} />
      {project && quotesUnavailable && <p role="alert">Quote versions could not be loaded.</p>}
      {project && quotes.length > 0 && <details className={styles.add}>
        <summary>Record invoice from an accepted quote</summary>
        <form className={styles.actionForm} action={invoiceAcceptedQuote}>
          <input type="hidden" name="project" value={project} />
          <p>Check the accepted terms and version. This records an invoice today, visible to authorised contacts for this project. It does not send it or charge the client.</p>
          <label>Accepted quote<select name="quote" required defaultValue="">
            <option value="" disabled>Select the exact version</option>
            {quotes.map((q) => <option key={q.id} value={q.id}>v{q.version} · {formatIncomePounds(q.total_pence)} · valid to {incomeDate(q.valid_until)}</option>)}
          </select></label>
          <label>Client acceptance date<input type="date" name="accepted_on" max={today} required /></label>
          <label>Acceptance evidence<input name="evidence" maxLength={160} required placeholder="For example, signed document reference" /></label>
          <label>Invoice reference<input name="reference" maxLength={40} required /></label>
          <label>Payment due<input type="date" name="due_on" min={today} /></label>
          <button className="button secondary">Record invoice</button>
        </form>
      </details>}
      <p className={styles.summaryNote}>
        Invoiced and received follow the selected period. Outstanding includes charges from any date and deducts applied credits.
        {incomeFigures && incomeFigures.undatedPence > 0 && <> {formatIncomePounds(incomeFigures.undatedPence)} in historical receipts still need dates.
          They count towards all-time cash but not any period until reconciled.</>}
      </p>
    </section>}

    {owner && <section className="panel" id="income">
      <div className="panel-heading">
        <div><p className="eyebrow">Income</p><h2>Invoices, receipts and credits</h2></div>
        <span className="status">{income.length} {income.length === 1 ? 'row' : 'rows'}</span>
      </div>
      {income.length === 0
        ? <div className="empty">
          <h2>No income in this view.</h2>
          <p>Add the first invoice above, or clear the project filter.</p>
        </div>
        : <ul className={styles.ledger}>
          {income.map((row) => <IncomeRow key={row.id} row={row} projects={projectNames} today={today}
            creditTargets={row.kind === 'credit_note' ? income.filter((invoice) => canApplyCredit(row, invoice)) : []} />)}
        </ul>}
    </section>}

    {owner && project && marginUnavailable && <section className="panel" aria-label="Project margin">
      <p className="notice" role="alert">Project margin could not be loaded because income or paid spend records are unavailable. Refresh to try again.</p>
    </section>}
    {owner && project && margins.length > 0 && <section className="panel" aria-label="Project margin">
      <div className="panel-heading">
        <div><p className="eyebrow">Project margin</p><h2>{projectNames.get(project) ?? 'Project'}</h2></div>
      </div>
      <ul className={styles.ledger}>
        {margins.map((row) => <li className={styles.row} key={row.projectId}>
          <div className={styles.rowMain}>
            <div className={styles.headline}>
              <h3>All-time cash received minus paid spend</h3>
              <strong>{formatIncomePounds(row.marginPence)}</strong>
            </div>
            <p className={styles.meta}>
              Received {formatIncomePounds(row.receivedPence)} · Paid spend {formatIncomePounds(row.spentPence)}
            </p>
          </div>
        </li>)}
      </ul>
    </section>}
  </>;
}
