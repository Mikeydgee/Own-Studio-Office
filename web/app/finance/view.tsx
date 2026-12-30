'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import { SectionTabs } from '../daybook/SectionTabs';
import {
  AlertTriangle, ArrowRight, CalendarDays, Check, CircleAlert, Download, ExternalLink, Plus, ReceiptText, RefreshCw, X
} from 'lucide-react';
import {
  expenseCategories, expenseNextStep, expenseStatuses, financeDate, financeRangePresets, formatExpensePounds,
  isExpenseDialogPanel, isReceiptUrl,
  type Expense, type ExpenseDialogPanel, type ExpenseFlag, type ExpenseSummary, type ExpenseTotalBuckets,
  type ExpenseTotalKey
} from '../../lib/finance';
import {
  canApplyCredit, formatIncomePounds, incomeCash, incomeDate, incomeKinds, incomeStatuses, type Income, type IncomeSummary, type ProjectMargin
} from '../../lib/income';
import { markExpenseInvoiced, markExpensePaid, setExpenseReceipt, submitExpense, voidExpense } from './actions';
import { applyIncomeCredit, invoiceAcceptedQuote, reconcileIncomePayment, recordIncomePayment, recordIncomeRefund, submitIncome, voidIncome } from './income-actions';
import { emptyExpenseFormValues, type ExpenseFormState } from './form-state';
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
interface FinanceFilters { from: string; to: string; project?: string; evidence: boolean }

type DialogKey = ExpenseDialogPanel | 'range' | 'add' | 'total' | 'missing';

function financeHref(filters: FinanceFilters, extra: {
  add?: boolean; panel?: string; expense?: string; total?: ExpenseTotalKey;
} = {}) {
  const params = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.project) params.set('project', filters.project);
  if (filters.evidence) params.set('evidence', '1');
  if (extra.expense) {
    params.set('expense', extra.expense);
    params.set('panel', isExpenseDialogPanel(extra.panel) ? extra.panel : 'details');
  } else if (extra.panel) {
    params.set('panel', extra.panel);
  }
  if (extra.add) params.set('add', '1');
  if (extra.total) params.set('total', extra.total);
  return `/finance?${params.toString()}`;
}

function noticeCopy(notice: string | undefined, owner: boolean) {
  if (!notice) return null;
  switch (notice) {
    case 'saved':
      return {
        text: owner
          ? 'Expense saved. The ledger, totals and warnings are updated.'
          : 'Expense saved. The studio owner can see it in Finance.',
        alert: false
      };
    case 'invoiced':
      return { text: 'Invoice date saved. The row is now an invoice to pay.', alert: false };
    case 'paid':
      return { text: 'Payment recorded. The row is now paid.', alert: false };
    case 'receipt-saved':
      return { text: 'Receipt link saved.', alert: false };
    case 'voided':
      return { text: 'Expense voided. The row stays in the ledger with its reason.', alert: false };
    case 'invalid':
      return { text: 'Check the fields and try again.', alert: true };
    case 'invalid-invoice':
      return { text: 'Choose an invoice date on or after the document date and not in the future.', alert: true };
    case 'invalid-paid':
      return { text: 'Choose a payment date on or after the document date and not in the future.', alert: true };
    case 'invalid-receipt':
      return { text: 'Enter a full receipt link that starts with https:// and is up to 2,048 characters.', alert: true };
    case 'invalid-void':
      return { text: 'Add a reason for voiding this expense (up to 500 characters).', alert: true };
    case 'denied':
      return { text: 'Only the studio owner can settle or void an expense.', alert: true };
    case 'changed':
      return { text: 'That expense changed, or the date is before the document date. Refresh, check the row and try again.', alert: true };
    default:
      return null;
  }
}

function tone(expense: Expense) {
  if (expense.voided_at) return 'failed';
  if (expense.status === 'paid') return 'done';
  if (expense.status === 'invoiced') return 'review';
  return undefined;
}

function statusText(expense: Expense) {
  return expense.voided_at ? 'Voided' : expenseStatuses[expense.status];
}

function purchaseHref(expense: Expense, purchase: SourcingOption | null) {
  const projectId = purchase?.project_id ?? expense.project_id;
  return projectId ? `/sourcing?project=${projectId}#project-${projectId}` : '/sourcing';
}

function changeHref(expense: Expense, decision: DecisionOption | null) {
  const projectId = decision?.project_id ?? expense.project_id;
  return projectId ? `/projects/${projectId}#decisions` : '/projects';
}

function ContextFields({ filters }: { filters: FinanceFilters }) {
  return <>
    <input type="hidden" name="from" value={filters.from} />
    <input type="hidden" name="to" value={filters.to} />
    <input type="hidden" name="filter_project" value={filters.project ?? ''} />
    {filters.evidence && <input type="hidden" name="evidence" value="1" />}
  </>;
}

function Flags({ flags }: { flags: ExpenseFlag[] }) {
  if (!flags.length) return null;
  return <div className={styles.flags}>
    {flags.map((flag) => <span className={styles.flag} data-flag={flag.key} key={flag.key}>{flag.label}</span>)}
  </div>;
}

function FinanceDialog({ eyebrow, title, meta, onClose, children, wide }: {
  eyebrow: string; title: string; meta?: string | null; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        if (previous && document.contains(previous)) previous.focus();
      });
    };
  }, []);
  return <dialog ref={ref} className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`}
    aria-labelledby="finance-dialog-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialogBody}>
      <header className={styles.dialogHead}>
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id="finance-dialog-title">{title}</h2>
          {meta && <p className={styles.dialogMeta}>{meta}</p>}
        </div>
        <button type="button" className={`quiet ${styles.dialogClose}`} onClick={onClose} aria-label="Close dialog">
          <X size={19} aria-hidden />
        </button>
      </header>
      {children}
    </div>
  </dialog>;
}

function ExpenseLine({ expense }: { expense: Expense }) {
  return <div className={styles.expenseLine}>
    <div>
      <strong>{expense.supplier}</strong>
      <span>{expense.reference} · {expenseCategories[expense.category]} · Document {financeDate(expense.document_date)}</span>
    </div>
    <strong>{formatExpensePounds(expense.amount_pence)}</strong>
  </div>;
}

function ExpenseRow({ expense, projects, sourcing, decisions, owner, duplicates, filters }: {
  expense: Expense;
  projects: Map<string, string>;
  sourcing: SourcingOption[];
  decisions: DecisionOption[];
  owner: boolean;
  duplicates: Set<string>;
  filters: FinanceFilters;
}) {
  const voided = Boolean(expense.voided_at);
  const duplicate = duplicates.has(expense.id);
  const step = expenseNextStep(expense, { owner, duplicate });
  const projectName = expense.project_id ? projects.get(expense.project_id) : null;
  const purchase = expense.sourcing_item_id ? sourcing.find((item) => item.id === expense.sourcing_item_id) ?? null : null;
  const change = expense.decision_id ? decisions.find((item) => item.id === expense.decision_id) ?? null : null;

  return <li className={styles.row} id={`expense-${expense.id}`} data-voided={voided}>
    <div className={styles.rowMain}>
      <div className={styles.rowTop}>
        <span className="status" data-status={tone(expense)}>{statusText(expense)}</span>
        <span className={styles.category}>{expenseCategories[expense.category]}</span>
        <Flags flags={step.flags} />
      </div>
      <div className={styles.headline}>
        <h3>{expense.supplier}</h3>
        <strong>{formatExpensePounds(expense.amount_pence)}</strong>
      </div>
      <p className={styles.reference}>
        {expense.reference} · Document {financeDate(expense.document_date)}
        {expense.paid_on ? ` · Paid ${financeDate(expense.paid_on)}` : ''}
      </p>
      <div className={styles.rowLinks}>
        {expense.project_id
          ? <Link href={`/projects/${expense.project_id}`}>{projectName ?? 'Open project'}</Link>
          : <span>Studio overhead</span>}
        {expense.sourcing_item_id && <Link href={purchaseHref(expense, purchase)}>
          Purchase: {purchase?.title ?? 'Open in Procurement'}
        </Link>}
        {expense.decision_id && <Link href={changeHref(expense, change)}>
          Approved change: {change?.title ?? 'Open decisions'}
        </Link>}
        {isReceiptUrl(expense.receipt_url) && <a href={expense.receipt_url} target="_blank" rel="noopener noreferrer">
          Receipt <ExternalLink size={12} aria-hidden />
        </a>}
      </div>
      <p className={styles.nextStep}>
        <strong>Next step:</strong> {step.text}
        {step.ownerOnly && !owner && <span className={styles.ownerTag}>Owner only</span>}
      </p>
      {voided && <p className={styles.voidNote}>
        Voided {financeDate(expense.voided_at?.slice(0, 10) ?? null)}: {expense.void_reason}
      </p>}
    </div>
    <div className={styles.rowAside}>
      {!voided && step.actionLabel && step.panel && <Link
        className={`button secondary ${styles.rowPrimary}`}
        href={financeHref(filters, { expense: expense.id, panel: step.panel })}
        scroll={false} prefetch={false} aria-haspopup="dialog"
        aria-label={`${step.actionLabel} for ${expense.supplier}, reference ${expense.reference}`}>
        {step.actionLabel}
      </Link>}
      <Link className={styles.detailsLink}
        href={financeHref(filters, { expense: expense.id, panel: 'details' })}
        scroll={false} prefetch={false} aria-haspopup="dialog"
        aria-label={`View details for ${expense.supplier}, reference ${expense.reference}`}>
        Details <ArrowRight size={12} aria-hidden />
      </Link>
    </div>
  </li>;
}

function AddExpenseDialog({ projects, sourcing, decisions, today, projectFilter, filters, owner, onClose }: {
  projects: ProjectOption[];
  sourcing: SourcingOption[];
  decisions: DecisionOption[];
  today: string;
  projectFilter?: string;
  filters: FinanceFilters;
  owner: boolean;
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState(submitExpense, {} as ExpenseFormState);
  const defaults = {
    ...emptyExpenseFormValues(), document_date: today, project: projectFilter ?? ''
  };
  const entered = state.values ?? defaults;
  const [projectChoice, setProjectChoice] = useState(entered.project);
  useEffect(() => {
    if (state.values) setProjectChoice(state.values.project);
  }, [state.values]);
  const purchaseOptions = projectChoice ? sourcing.filter((item) => item.project_id === projectChoice) : [];
  const changeOptions = projectChoice ? decisions.filter((item) => item.project_id === projectChoice) : [];
  const selectedProjectName = projects.find((option) => option.id === projectChoice)?.title;

  return <FinanceDialog eyebrow={owner ? 'Studio ledger' : 'Your expenses'} title="Add an expense" wide onClose={onClose}>
    <p className={styles.dialogIntro}>
      Add a receipt or a commitment. Staff see only their own submissions; the studio owner sees the whole ledger.
      Amounts are stored in pounds and pence, and VAT is part of the gross amount.
    </p>
    <form key={state.values ? JSON.stringify(state.values) : 'initial'} action={action} className={`stack ${styles.addForm}`}>
      <ContextFields filters={filters} />
      <div className="form-grid">
        <label>Project<select name="project" value={projectChoice} onChange={(event) => setProjectChoice(event.target.value)}>
          <option value="">Studio overhead</option>
          {projects.map((option) => <option value={option.id} key={option.id}>{option.title}</option>)}
        </select></label>
        <label>Category<select name="category" defaultValue={entered.category || 'materials'}>
          {Object.entries(expenseCategories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
      </div>
      <div className="form-grid">
        <label>Supplier<input name="supplier" required maxLength={160} defaultValue={entered.supplier} placeholder="Supplier or shop" /></label>
        <label>Invoice or receipt reference<input name="reference" required maxLength={120} defaultValue={entered.reference} placeholder="INV-1042" /></label>
      </div>
      <div className="form-grid">
        <label>Document date<input name="document_date" type="date" required defaultValue={entered.document_date || today} max={today} /></label>
        <label>Status<select name="status" defaultValue={entered.status || 'committed'}>
          <option value="committed">Committed · not invoiced yet</option>
          <option value="invoiced">Invoice received · not paid</option>
        </select></label>
      </div>
      <div className="form-grid">
        <label>Amount in pounds, including VAT<input name="amount" inputMode="decimal" required maxLength={20}
          defaultValue={entered.amount} placeholder="1250.00" /></label>
        <label>VAT included in that amount<input name="vat" inputMode="decimal" maxLength={20}
          defaultValue={entered.vat || '0'} placeholder="0.00" /></label>
      </div>
      {projectChoice
        ? <div className={styles.linkFields}>
          <p className={styles.hint}>
            Optional links for {selectedProjectName ?? 'this project'}. The selected purchase or approved change must belong to this project.
          </p>
          <div className="form-grid">
            <label>Purchase<select name="sourcing_item" key={`purchase-${projectChoice}`} defaultValue={entered.sourcing_item}>
              <option value="">No linked purchase</option>
              {purchaseOptions.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
            </select></label>
            <label>Approved change<select name="decision" key={`decision-${projectChoice}`} defaultValue={entered.decision}>
              <option value="">No linked change</option>
              {changeOptions.map((item) => <option value={item.id} key={item.id}>
                {item.title}{item.cost_impact_pence !== null ? ` · ${formatExpensePounds(item.cost_impact_pence)}` : ''}
              </option>)}
            </select></label>
          </div>
        </div>
        : <p className={styles.hint}>Studio overhead expenses cannot link a purchase or approved change. Choose a project first to link one.</p>}
      <label>Receipt link<input name="receipt_url" type="url" maxLength={2048} pattern="https://.*"
        defaultValue={entered.receipt_url} placeholder="https://drive.example.com/receipt.pdf" /></label>
      <label>Notes<textarea name="notes" rows={3} maxLength={1000} defaultValue={entered.notes}
        placeholder="What the payment covers, or what the owner still needs to check." /></label>
      <p className={styles.hint}>A receipt link is optional. Paste an HTTPS link to the studio document store; the Desk never stores card data or receipt files.</p>
      {state.error && <p className="notice" role="alert">{state.error}</p>}
      <div className={styles.dialogActions}>
        <button className="button" disabled={pending}>
          <ReceiptText size={15} aria-hidden /> {pending ? 'Saving…' : 'Save expense'}
        </button>
        <button type="button" className="button secondary" onClick={onClose} disabled={pending}>Cancel</button>
      </div>
    </form>
  </FinanceDialog>;
}

function RangeDialog({ today, projects, filters, onClose }: {
  today: string;
  projects: ProjectOption[];
  filters: FinanceFilters;
  onClose: () => void;
}) {
  const presets = financeRangePresets(today);
  return <FinanceDialog eyebrow="Date range and filters" title="Choose the ledger range" onClose={onClose}>
    <p className={styles.dialogIntro}>
      Paid totals count rows whose payment date is in this range. Open commitments and invoices to pay always count
      every open row, whatever its document date. Download CSV exports the selected range and project.
    </p>
    {presets.length > 0 && <div className={styles.presets} aria-label="Quick ranges">
      {presets.map((preset) => <Link key={preset.key} className={styles.preset}
        href={financeHref({ ...filters, from: preset.from, to: preset.to }, {})} scroll={false} prefetch={false}>
        {preset.label}
        <small>{financeDate(preset.from)} – {financeDate(preset.to)}</small>
      </Link>)}
    </div>}
    <form method="get" action="/finance#ledger" className={`stack ${styles.rangeForm}`}>
      <div className="form-grid">
        <label>From<input name="from" type="date" required defaultValue={filters.from} max={filters.to} /></label>
        <label>To<input name="to" type="date" required defaultValue={filters.to} min={filters.from} /></label>
        <label>Project<select name="project" defaultValue={filters.project ?? ''}>
          <option value="">All projects</option>
          {projects.map((option) => <option value={option.id} key={option.id}>{option.title}</option>)}
        </select></label>
        <label className="checkbox"><input name="evidence" type="checkbox" value="1" defaultChecked={filters.evidence} />
          Only invoices or payments without a receipt link</label>
      </div>
      <div className={styles.dialogActions}>
        <button className="button" type="submit">Show this range</button>
        <Link className="button secondary" href="/finance" prefetch={false}>Reset to this month</Link>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </FinanceDialog>;
}

function TotalDialog({ bucket, filters, onClose }: {
  bucket: ExpenseTotalBuckets[ExpenseTotalKey];
  filters: FinanceFilters;
  onClose: () => void;
}) {
  return <FinanceDialog eyebrow="Total detail" title={bucket.label} wide onClose={onClose}
    meta={`${bucket.count} ${bucket.count === 1 ? 'row' : 'rows'} · ${formatExpensePounds(bucket.pence)}`}>
    <p className={styles.dialogIntro}>{bucket.detail}</p>
    {bucket.rows.length === 0
      ? <p className="empty">No rows count towards this total yet.</p>
      : <ul className={styles.totalRows}>
        {bucket.rows.map((row) => <li className={styles.totalRow} key={row.id}>
          <div>
            <strong>{row.supplier}</strong>
            <p className={styles.reference}>
              {row.reference} · {expenseStatuses[row.status]}
              {row.status === 'paid' ? ` on ${financeDate(row.paid_on)}` : ''} · Document {financeDate(row.document_date)}
            </p>
          </div>
          <strong>{formatExpensePounds(row.amount_pence)}</strong>
          <Link className="button secondary"
            href={financeHref(filters, { expense: row.id, panel: 'details' })}
            scroll={false} prefetch={false} aria-haspopup="dialog">Open row</Link>
        </li>)}
      </ul>}
    <div className={styles.dialogActions}>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </FinanceDialog>;
}

function DuplicateDialog({ expense, peers, owner, filters, onClose }: {
  expense: Expense;
  peers: Expense[];
  owner: boolean;
  filters: FinanceFilters;
  onClose: () => void;
}) {
  const rows = [expense, ...peers];
  return <FinanceDialog eyebrow="Possible duplicate" title="Review possible duplicate" wide onClose={onClose}
    meta={`${expense.supplier} · ${expense.reference} · ${formatExpensePounds(expense.amount_pence)}`}>
    <p className={styles.dialogIntro}>
      These rows may repeat because they share the same supplier and reference, or the same supplier and amount within
      a week. Check the paperwork. Void the wrong row with a reason, or close this dialog to keep both.
    </p>
    {peers.length === 0 && <p className={styles.warn}>
      No matching duplicate row is visible now. Another row may have changed or been voided since this page loaded.
    </p>}
    <ul className={styles.compareList}>
      {rows.map((row, index) => <li key={row.id} className={styles.compareCard} data-self={row.id === expense.id}>
        <div className={styles.compareHead}>
          <span className="status" data-status={tone(row)}>{statusText(row)}</span>
          <small>{row.id === expense.id ? 'This row' : `Possible match ${index}`}</small>
        </div>
        <ExpenseLine expense={row} />
        {row.notes && <p className={styles.notes}>{row.notes}</p>}
        {row.id !== expense.id && <div className={styles.compareActions}>
          <Link className="text-link" href={financeHref(filters, { expense: row.id, panel: 'details' })}
            scroll={false} prefetch={false} aria-haspopup="dialog">
            Open this row <ArrowRight size={12} aria-hidden />
          </Link>
          {owner && !row.voided_at && <Link className="text-link" href={financeHref(filters, { expense: row.id, panel: 'void' })}
            scroll={false} prefetch={false} aria-haspopup="dialog">
            Void this row
          </Link>}
        </div>}
      </li>)}
    </ul>
    {!owner && <p className={styles.ownerNote}>Only the studio owner can void a duplicate expense.</p>}
    <div className={styles.dialogActions}>
      {owner && !expense.voided_at && <Link className="button secondary"
        href={financeHref(filters, { expense: expense.id, panel: 'void' })} scroll={false} prefetch={false} aria-haspopup="dialog">
        Void this row…
      </Link>}
      <button type="button" className="button secondary" onClick={onClose}>Keep both and close</button>
    </div>
  </FinanceDialog>;
}

function ExpensePanelDialog({ expense, peers, panel, owner, today, filters, projects, sourcing, decisions, duplicates, notice, onClose }: {
  expense: Expense;
  peers: Expense[];
  panel: ExpenseDialogPanel;
  owner: boolean;
  today: string;
  filters: FinanceFilters;
  projects: ProjectOption[];
  sourcing: SourcingOption[];
  decisions: DecisionOption[];
  duplicates: Set<string>;
  notice?: string;
  onClose: () => void;
}) {
  const voided = Boolean(expense.voided_at);
  const duplicate = duplicates.has(expense.id);
  const banner = noticeCopy(notice, owner);
  const backToDetails = <Link className="button secondary" href={financeHref(filters, { expense: expense.id, panel: 'details' })}
    scroll={false} prefetch={false} aria-haspopup="dialog">Back to details</Link>;
  const closeButton = <button type="button" className="button secondary" onClick={onClose}>Close</button>;
  const hrefFor = (name: ExpenseDialogPanel) => financeHref(filters, { expense: expense.id, panel: name });

  if (!owner && (panel === 'invoice' || panel === 'paid' || panel === 'void')) {
    return <FinanceDialog eyebrow="Owner only" title="Owner only" onClose={onClose}>
      <p className={styles.dialogIntro}>
        Only the studio owner can record invoice dates, mark payments or void expenses. You can view this expense and
        keep its receipt link up to date.
      </p>
      <div className={styles.dialogActions}>{backToDetails}{closeButton}</div>
    </FinanceDialog>;
  }

  if (panel === 'invoice') {
    const ready = !voided && expense.status === 'committed';
    return <FinanceDialog eyebrow="Committed expense" title="Record invoice date" onClose={onClose}
      meta={`${expense.supplier} · ${expense.reference}`}>
      {banner && <p className="notice" role={banner.alert ? 'alert' : 'status'}>{banner.text}</p>}
      {!ready
        ? <>
          <p className={styles.dialogIntro}>
            This expense is not waiting for an invoice date. It is {voided ? 'voided' : expenseStatuses[expense.status].toLowerCase()}.
          </p>
          <div className={styles.dialogActions}>{backToDetails}{closeButton}</div>
        </>
        : <form action={markExpenseInvoiced} className="stack">
          <ContextFields filters={filters} />
          <input type="hidden" name="expense" value={expense.id} />
          <input type="hidden" name="version" value={expense.version} />
          <ExpenseLine expense={expense} />
          <label>Invoice date<input name="invoice_date" type="date" required defaultValue={today}
            min={expense.document_date} max={today} /></label>
          <p className={styles.hint}>
            Record when the invoice arrived. The row moves from Committed to Invoice received, becomes an invoice to
            pay, and the totals update straight away.
          </p>
          <div className={styles.dialogActions}>
            <button className="button"><Check size={15} aria-hidden /> Save invoice date</button>
            {backToDetails}
          </div>
        </form>}
    </FinanceDialog>;
  }

  if (panel === 'paid') {
    const ready = !voided && expense.status !== 'paid';
    return <FinanceDialog eyebrow="Payment" title="Mark this expense paid" onClose={onClose}
      meta={`${expense.supplier} · ${expense.reference}`}>
      {banner && <p className="notice" role={banner.alert ? 'alert' : 'status'}>{banner.text}</p>}
      {!ready
        ? <>
          <p className={styles.dialogIntro}>
            {voided ? 'This expense is voided and cannot be paid.' : 'This expense is already marked paid.'}
          </p>
          <div className={styles.dialogActions}>{backToDetails}{closeButton}</div>
        </>
        : <form action={markExpensePaid} className="stack">
          <ContextFields filters={filters} />
          <input type="hidden" name="expense" value={expense.id} />
          <input type="hidden" name="version" value={expense.version} />
          <ExpenseLine expense={expense} />
          <label>Paid on<input name="paid_on" type="date" required defaultValue={today}
            min={expense.document_date} max={today} /></label>
          {expense.status === 'committed' && <p className={styles.warn}>
            No invoice date has been recorded yet. Recording payment leaves the document date unchanged and moves the
            row straight to Paid.
          </p>}
          <p className={styles.hint}>Record the date the payment cleared. The row moves to Paid and the paid total for this range updates.</p>
          <div className={styles.dialogActions}>
            <button className="button"><Check size={15} aria-hidden /> Record payment</button>
            {backToDetails}
          </div>
        </form>}
    </FinanceDialog>;
  }

  if (panel === 'receipt') {
    const current = isReceiptUrl(expense.receipt_url) ? expense.receipt_url : '';
    return <FinanceDialog eyebrow="Receipt evidence" title={current ? 'Edit receipt link' : 'Add receipt link'} onClose={onClose}
      meta={`${expense.supplier} · ${expense.reference}`}>
      {banner && <p className="notice" role={banner.alert ? 'alert' : 'status'}>{banner.text}</p>}
      {voided
        ? <>
          <p className={styles.dialogIntro}>This expense is voided. Its receipt link can no longer change.</p>
          <div className={styles.dialogActions}>{backToDetails}{closeButton}</div>
        </>
        : <form action={setExpenseReceipt} className="stack">
          <ContextFields filters={filters} />
          <input type="hidden" name="expense" value={expense.id} />
          <input type="hidden" name="version" value={expense.version} />
          <ExpenseLine expense={expense} />
          <label>Receipt link<input name="receipt_url" type="url" required maxLength={2048} pattern="https://.*"
            defaultValue={current} placeholder="https://drive.example.com/receipt.pdf" /></label>
          <p className={styles.hint}>
            Paste an HTTPS link to the receipt in the studio document store. The Desk stores the link only, never card
            data or receipt files.{!owner ? ' You can edit receipts on the expenses you submitted.' : ''}
          </p>
          <div className={styles.dialogActions}>
            <button className="button"><Check size={15} aria-hidden /> Save receipt link</button>
            {backToDetails}
          </div>
        </form>}
    </FinanceDialog>;
  }

  if (panel === 'duplicate') {
    return <DuplicateDialog expense={expense} peers={peers} owner={owner} filters={filters} onClose={onClose} />;
  }

  if (panel === 'void') {
    return <FinanceDialog eyebrow="Audit trail" title="Void this expense" onClose={onClose}
      meta={`${expense.supplier} · ${expense.reference}`}>
      {banner && <p className="notice" role={banner.alert ? 'alert' : 'status'}>{banner.text}</p>}
      {voided
        ? <>
          <p className={styles.dialogIntro}>This expense is already voided. Its reason and history stay in the ledger.</p>
          <div className={styles.dialogActions}>{backToDetails}{closeButton}</div>
        </>
        : <form action={voidExpense} className="stack">
          <ContextFields filters={filters} />
          <input type="hidden" name="expense" value={expense.id} />
          <input type="hidden" name="version" value={expense.version} />
          <p className={styles.warn} role="alert">
            Voiding keeps this row, its reason and its history in the ledger. It is removed from totals and warnings
            and cannot be edited again.
          </p>
          <ExpenseLine expense={expense} />
          <label>Reason<input name="reason" required maxLength={500} placeholder="Duplicate invoice" /></label>
          <p className={styles.hint}>Say briefly why this row is voided, for example “Duplicate invoice” or “Entered twice”.</p>
          <div className={styles.dialogActions}>
            <button className={`button ${styles.dangerButton}`}>Void expense</button>
            {backToDetails}
          </div>
        </form>}
    </FinanceDialog>;
  }

  // Details panel.
  const step = expenseNextStep(expense, { owner, duplicate });
  const projectName = expense.project_id ? projects.find((option) => option.id === expense.project_id)?.title ?? 'Open project' : null;
  const purchase = expense.sourcing_item_id ? sourcing.find((item) => item.id === expense.sourcing_item_id) ?? null : null;
  const change = expense.decision_id ? decisions.find((item) => item.id === expense.decision_id) ?? null : null;
  const ownerActions: ReactNode[] = [];
  if (!voided) {
    if (duplicate) {
      ownerActions.push(<Link key="duplicate" className="button" href={hrefFor('duplicate')}
        scroll={false} prefetch={false} aria-haspopup="dialog">Review duplicate</Link>);
    }
    if (expense.status === 'committed') {
      ownerActions.push(<Link key="invoice" className={`button ${duplicate ? 'secondary' : ''}`} href={hrefFor('invoice')}
        scroll={false} prefetch={false} aria-haspopup="dialog">Record invoice date</Link>);
    }
    if (expense.status !== 'paid') {
      ownerActions.push(<Link key="paid" className="button secondary" href={hrefFor('paid')}
        scroll={false} prefetch={false} aria-haspopup="dialog">Mark paid</Link>);
    }
    ownerActions.push(<Link key="receipt" className="button secondary" href={hrefFor('receipt')}
      scroll={false} prefetch={false} aria-haspopup="dialog">{expense.receipt_url ? 'Edit receipt link' : 'Add receipt link'}</Link>);
    ownerActions.push(<Link key="void" className={`button secondary ${styles.dangerButton}`} href={hrefFor('void')}
      scroll={false} prefetch={false} aria-haspopup="dialog">Void this expense</Link>);
  }

  return <FinanceDialog
    eyebrow={`Expense · ${statusText(expense)}`}
    title={expense.supplier}
    meta={`${expense.reference} · ${formatExpensePounds(expense.amount_pence)} · Document ${financeDate(expense.document_date)}`}
    wide onClose={onClose}>
    {banner && <p className="notice" role={banner.alert ? 'alert' : 'status'}>{banner.text}</p>}
    <Flags flags={step.flags} />
    <div className={styles.nextStepBox}>
      <p><strong>Next step:</strong> {step.text}</p>
      {step.ownerOnly && !owner && <span className={styles.ownerTag}>Owner only</span>}
    </div>
    {duplicate && <p className={styles.warn}>
      This row looks like a possible duplicate{peers.length === 1 ? ' of one other row' : peers.length > 1 ? ` of ${peers.length} other rows` : ''}.
      {' '}{owner
        ? <Link className="text-link" href={hrefFor('duplicate')} scroll={false} prefetch={false} aria-haspopup="dialog">Compare the rows</Link>
        : 'The studio owner can compare and void the wrong row.'}
    </p>}
    <dl className={styles.detailGrid}>
      <div><dt>Status</dt><dd>{statusText(expense)}</dd></div>
      <div><dt>Category</dt><dd>{expenseCategories[expense.category]}</dd></div>
      <div><dt>Document date</dt><dd>{financeDate(expense.document_date)}</dd></div>
      <div><dt>Paid on</dt><dd>{expense.paid_on ? financeDate(expense.paid_on) : 'Not paid yet'}</dd></div>
      <div><dt>Amount</dt><dd>{formatExpensePounds(expense.amount_pence)}</dd></div>
      <div><dt>Net</dt><dd>{formatExpensePounds(expense.amount_pence - expense.vat_pence)}</dd></div>
      <div><dt>VAT</dt><dd>{formatExpensePounds(expense.vat_pence)}</dd></div>
      <div><dt>Project</dt><dd>{expense.project_id
        ? <Link href={`/projects/${expense.project_id}`}>{projectName}</Link>
        : 'Studio overhead'}</dd></div>
      <div><dt>Linked purchase</dt><dd>{expense.sourcing_item_id
        ? <Link href={purchaseHref(expense, purchase)}>{purchase ? `${purchase.title} in Procurement` : 'Open in Procurement'}</Link>
        : 'None'}</dd></div>
      <div><dt>Approved change</dt><dd>{expense.decision_id
        ? <Link href={changeHref(expense, change)}>{change ? `${change.title} in decisions` : 'Open project decisions'}</Link>
        : 'None'}</dd></div>
      <div><dt>Receipt link</dt><dd>{isReceiptUrl(expense.receipt_url)
        ? <a href={expense.receipt_url} target="_blank" rel="noopener noreferrer">Open receipt <ExternalLink size={12} aria-hidden /></a>
        : 'No receipt link'}</dd></div>
      {expense.notes && <div className={styles.detailWide}><dt>Notes</dt><dd className={styles.detailNotes}>{expense.notes}</dd></div>}
      {voided && <div className={styles.detailWide}><dt>Voided</dt>
        <dd>{financeDate(expense.voided_at?.slice(0, 10) ?? null)} · {expense.void_reason}</dd></div>}
    </dl>
    {owner
      ? <div className={styles.dialogActions}>
        {ownerActions}
        {closeButton}
      </div>
      : <div className={styles.staffActions}>
        {!voided && <div className={styles.dialogActions}>
          {duplicate && <Link className="button secondary" href={hrefFor('duplicate')}
            scroll={false} prefetch={false} aria-haspopup="dialog">View duplicate</Link>}
          <Link className="button secondary" href={hrefFor('receipt')}
            scroll={false} prefetch={false} aria-haspopup="dialog">{expense.receipt_url ? 'Edit receipt link' : 'Add receipt link'}</Link>
          {closeButton}
        </div>}
        {!voided && <p className={styles.ownerNote}>
          Only the studio owner can record invoice dates, mark payments and void expenses.
        </p>}
        {voided && <div className={styles.dialogActions}>{closeButton}</div>}
      </div>}
  </FinanceDialog>;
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

export interface FinanceViewProps {
  expenses: Expense[];
  income: Income[];
  incomeFigures: IncomeSummary | null;
  margins: ProjectMargin[];
  quotes?: { id: string; version: number; total_pence: number; sent_on: string; valid_until: string }[];
  quotesUnavailable?: boolean;
  incomeUnavailable?: boolean;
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
  summary: (ExpenseSummary & { evidenceCount: number }) | null;
  totals: ExpenseTotalBuckets | null;
  totalKey: ExpenseTotalKey | null;
  openExpense: Expense | null;
  peers: Expense[];
  panel: ExpenseDialogPanel | 'range' | null;
  add: boolean;
  notFound: boolean;
  notice?: string;
  unavailable?: boolean;
  linksUnavailable?: boolean;
  marginUnavailable?: boolean;
}

export function FinanceView({
  expenses, projects, sourcing, decisions, owner, today, from, to, project, evidence,
  duplicateIds, summary, totals, totalKey, openExpense, peers, panel, add, notFound, notice, unavailable, linksUnavailable,
  income, incomeFigures, margins, quotes = [], quotesUnavailable, incomeUnavailable, marginUnavailable = false
}: FinanceViewProps) {
  const router = useRouter();
  const filters: FinanceFilters = { from, to, project, evidence };
  const closeDialog = () => router.push(financeHref(filters, {}), { scroll: false });
  const duplicateSet = new Set(duplicateIds);
  const projectNames = new Map(projects.map((option) => [option.id, option.title]));
  const banner = noticeCopy(notice, owner) ?? (notice && notices[notice]
    ? { text: notices[notice], alert: !goodNotice(notice) } : null);
  const csvParams = new URLSearchParams({ from, to });
  if (project) csvParams.set('project', project);
  const csvHref = `/finance/export?${csvParams.toString()}`;
  const evidenceLink = `${financeHref({ ...filters, evidence: true }, {})}#ledger`;
  const activePanel: ExpenseDialogPanel | null = openExpense
    ? (panel && isExpenseDialogPanel(panel) ? panel : 'details') : null;

  let dialog: ReactNode = null;
  let dialogKey: string = '';
  if (notFound) {
    dialogKey = 'missing';
    dialog = <FinanceDialog eyebrow="Finance" title="Expense not found" onClose={closeDialog}>
      <p className={styles.dialogIntro}>
        This expense could not be found. It may belong to another person, or the ledger could not be read.
        Refresh and try again from the ledger.
      </p>
      <div className={styles.dialogActions}>
        <button type="button" className="button secondary" onClick={closeDialog}>Close</button>
      </div>
    </FinanceDialog>;
  } else if (openExpense && activePanel) {
    dialogKey = `${openExpense.id}:${activePanel}`;
    dialog = <ExpensePanelDialog
      expense={openExpense} peers={peers} panel={activePanel} owner={owner} today={today} filters={filters}
      projects={projects} sourcing={sourcing} decisions={decisions} duplicates={duplicateSet}
      notice={notice} onClose={closeDialog} />;
  } else if (panel === 'range') {
    dialogKey = 'range';
    dialog = <RangeDialog today={today} projects={projects} filters={filters} onClose={closeDialog} />;
  } else if (add) {
    dialogKey = 'add';
    dialog = <AddExpenseDialog projects={projects} sourcing={sourcing} decisions={decisions} today={today}
      projectFilter={project} filters={filters} owner={owner} onClose={closeDialog} />;
  } else if (owner && totals && totalKey) {
    dialogKey = `total:${totalKey}`;
    dialog = <TotalDialog bucket={totals[totalKey]} filters={filters} onClose={closeDialog} />;
  }

  const hasNarrowFilter = evidence || Boolean(project);
  const bucketTone: Record<ExpenseTotalKey, string | undefined> = { committed: undefined, invoiced: 'review', paid: 'done' };

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Finance</p>
        <h1>{owner ? 'Studio ledger' : 'Expenses'}<span className="period" aria-hidden="true" /></h1>
        <p>{owner
          ? 'See what is committed, invoiced and paid across every project.'
          : 'Submit a receipt or a commitment. You see only the expenses you submitted; the studio owner sees the full ledger.'}</p>
      </div>
      <div className={styles.headerActions}>
        {owner && summary && !unavailable && <a className="button secondary" href={csvHref}
          title="Exports every row in the selected date range and project filter. Voided rows stay in the CSV for the audit trail.">
          <Download size={15} aria-hidden /> Download CSV
        </a>}
        {!unavailable && <Link className="button" href={financeHref(filters, { add: true })}
          scroll={false} prefetch={false} aria-haspopup="dialog">
          <Plus size={15} aria-hidden /> Add expense
        </Link>}
      </div>
    </header>
    <SectionTabs section="money" active="finance" owner={owner} />

    {unavailable
      ? <p className="notice" role="alert">
        The ledger could not be loaded, so totals and warnings are hidden. Refresh to try again.{' '}
        <button type="button" className="text-link" onClick={() => router.refresh()}>
          <RefreshCw size={13} aria-hidden /> Refresh
        </button>
      </p>
      : <>
        {banner && !(openExpense || notFound) && <p className="notice" role={banner.alert ? 'alert' : 'status'}>{banner.text}</p>}
        {linksUnavailable && <p className="notice" role="status">
          Some project, purchase or decision options could not be loaded, so links and name labels may be missing.
        </p>}

        {owner && summary && totals && <section className={styles.summary} aria-label="Finance totals">
          {(['committed', 'invoiced', 'paid'] as const).map((key) => {
            const bucket = totals[key];
            return <Link key={key} className={styles.metric} data-tone={bucketTone[key]}
              href={financeHref(filters, { total: key })} scroll={false} prefetch={false} aria-haspopup="dialog">
              <span>{bucket.label}</span>
              <strong>{formatExpensePounds(bucket.pence)}</strong>
              <small>{bucket.count} {bucket.count === 1 ? 'row' : 'rows'} · {bucket.shortLabel}</small>
              <span className={styles.metricMore}>View the exact rows <ArrowRight size={12} aria-hidden /></span>
            </Link>;
          })}
        </section>}

        {owner && summary && <p className={styles.summaryNote}>
          Open commitments and invoices to pay count every open row for {project ? 'this project' : 'the studio'},
          whatever its document date. Paid counts rows whose payment date is in {financeDate(from)} – {financeDate(to)}.
          {' '}{summary.count} active {summary.count === 1 ? 'entry' : 'entries'} in {project ? 'this project' : 'the studio'} across all dates;
          voided rows are excluded.
          {summary.vatPence > 0 && <> Paid amounts include {formatExpensePounds(summary.vatPence)} VAT.</>}
        </p>}

        {owner && summary && summary.evidenceCount > 0 && <p className={styles.evidence}>
          <AlertTriangle size={16} aria-hidden />
          <span>{summary.evidenceCount} {summary.evidenceCount === 1 ? 'invoice or payment needs' : 'invoices or payments need'} a receipt link in this range.</span>
          {evidence
            ? <span>Showing only rows without one.</span>
            : <Link href={evidenceLink} scroll={false}>Show them</Link>}
        </p>}

        <section className="panel" id="ledger">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">{owner ? 'Ledger' : 'Your submissions'}</p>
              <h2>{financeDate(from)} – {financeDate(to)}</h2>
            </div>
            <span className="status">{expenses.length} {expenses.length === 1 ? 'entry' : 'entries'}</span>
          </div>
          <div className={styles.ledgerBar}>
            <p className={styles.rangeLine}>
              <CalendarDays size={14} aria-hidden />
              <span>{financeDate(from)} – {financeDate(to)}</span>
              {project && <span>· <Link href={`/projects/${project}`}>{projectNames.get(project) ?? 'Selected project'}</Link></span>}
              {evidence && <span>· Receipt missing</span>}
            </p>
            <div className={styles.rangeActions}>
              <Link className="button secondary" href={financeHref(filters, { panel: 'range' })}
                scroll={false} prefetch={false} aria-haspopup="dialog">Change date range</Link>
              {hasNarrowFilter && <Link className={styles.reset} href={financeHref({ from, to, evidence: false }, {})}
                prefetch={false}>Clear filters</Link>}
            </div>
          </div>

          {expenses.length === 0
            ? <div className={`empty ${styles.emptyState}`}>
              <h2>No expenses in this view.</h2>
              <p>{hasNarrowFilter
                ? 'No rows match this range and filter. Change the range or clear the filter.'
                : owner
                  ? 'No receipts or commitments are recorded yet. Add the first expense to start the ledger.'
                  : 'You have not submitted any expenses yet. Add a receipt or commitment; the studio owner will see it in Finance.'}</p>
              <div className={styles.emptyActions}>
                <Link className="button" href={financeHref(filters, { add: true })}
                  scroll={false} prefetch={false} aria-haspopup="dialog">
                  <Plus size={15} aria-hidden /> Add an expense
                </Link>
                <Link className="button secondary" href={financeHref(filters, { panel: 'range' })}
                  scroll={false} prefetch={false} aria-haspopup="dialog">Change date range</Link>
                {hasNarrowFilter && <Link className={styles.reset} href={financeHref({ from, to, evidence: false }, {})}
                  prefetch={false}>Clear filters</Link>}
              </div>
            </div>
            : <ul className={styles.ledger}>
              {expenses.map((expense) => <ExpenseRow key={expense.id} expense={expense}
                projects={projectNames} sourcing={sourcing} decisions={decisions}
                owner={owner} duplicates={duplicateSet} filters={filters} />)}
            </ul>}
        </section>

        {owner && summary && expenses.length > 0 && <p className={styles.summaryNote}>
          <CircleAlert size={13} aria-hidden /> Next step buttons open a dialog without leaving the ledger. Closing a
          dialog keeps this range and scroll position. Voided rows stay visible for the audit trail.
        </p>}
      </>}

    {owner && incomeUnavailable && <p className="notice" role="alert">
      Income could not be loaded, so income totals, invoices and margins are hidden. Refresh to try again.
    </p>}

    {owner && !incomeUnavailable && <>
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
    </>}
    {dialog}
  </>;
}
