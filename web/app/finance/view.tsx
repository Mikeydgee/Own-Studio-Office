'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, ArrowRight, CalendarDays, Check, CircleAlert, Download, ExternalLink, Plus, ReceiptText, RefreshCw, X
} from 'lucide-react';
import {
  expenseCategories, expenseNextStep, expenseStatuses, financeDate, financeRangePresets, formatExpensePounds,
  isExpenseDialogPanel, isReceiptUrl,
  type Expense, type ExpenseDialogPanel, type ExpenseFlag, type ExpenseSummary, type ExpenseTotalBuckets,
  type ExpenseTotalKey
} from '../../lib/finance';
import { markExpenseInvoiced, markExpensePaid, setExpenseReceipt, submitExpense, voidExpense } from './actions';
import { emptyExpenseFormValues, type ExpenseFormState } from './form-state';
import styles from './finance.module.css';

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

export interface FinanceViewProps {
  expenses: Expense[];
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
}

export function FinanceView({
  expenses, projects, sourcing, decisions, owner, today, from, to, project, evidence,
  duplicateIds, summary, totals, totalKey, openExpense, peers, panel, add, notFound, notice, unavailable, linksUnavailable
}: FinanceViewProps) {
  const router = useRouter();
  const filters: FinanceFilters = { from, to, project, evidence };
  const closeDialog = () => router.push(financeHref(filters, {}), { scroll: false });
  const duplicateSet = new Set(duplicateIds);
  const projectNames = new Map(projects.map((option) => [option.id, option.title]));
  const banner = noticeCopy(notice, owner);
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
        <p className="eyebrow">{owner ? 'Finance' : 'Expenses'}</p>
        <h1>{owner ? 'Studio ledger' : 'Expenses'}<span className="period">.</span></h1>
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
    {dialog}
  </>;
}
