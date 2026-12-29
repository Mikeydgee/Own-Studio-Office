'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import {
  expensePence, isExpenseCategory, isExpenseDialogPanel, isFinanceDate, isReceiptUrl,
  type ExpenseDialogPanel
} from '../../lib/finance';
import { londonToday } from '../../lib/growth';
import { isEnquiryId } from '../../lib/studio';
import { expenseFormValues, type ExpenseFormState } from './form-state';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

interface ReturnContext {
  from?: string;
  to?: string;
  project?: string;
  evidence: boolean;
}

/** The selected range and filters the member was looking at before an action. */
function returnContext(form: FormData): ReturnContext {
  const from = value(form, 'from');
  const to = value(form, 'to');
  const project = value(form, 'filter_project');
  return {
    from: isFinanceDate(from) ? from : undefined,
    to: isFinanceDate(to) ? to : undefined,
    project: isEnquiryId(project) ? project : undefined,
    evidence: form.get('evidence') === '1'
  };
}

function financeUrl(
  notice: string, context: ReturnContext,
  extra: { expense?: string; panel?: ExpenseDialogPanel } = {}
) {
  const params = new URLSearchParams({ notice });
  if (context.from) params.set('from', context.from);
  if (context.to) params.set('to', context.to);
  if (context.project) params.set('project', context.project);
  if (context.evidence) params.set('evidence', '1');
  if (extra.expense) {
    params.set('expense', extra.expense);
    params.set('panel', extra.panel && isExpenseDialogPanel(extra.panel) ? extra.panel : 'details');
  }
  const hash = extra.expense ? `#expense-${extra.expense}` : '#ledger';
  return `/finance?${params.toString()}${hash}`;
}

function submitError(values: ReturnType<typeof expenseFormValues>) {
  if (!values.supplier || values.supplier.length > 160 || !values.reference || values.reference.length > 120) {
    return 'Add a supplier (up to 160 characters) and a reference (up to 120 characters).';
  }
  if (!isExpenseCategory(values.category)) return 'Choose an expense category.';
  if (!isFinanceDate(values.document_date) || values.document_date > londonToday()) {
    return 'Choose a valid document date that is not in the future.';
  }
  const amount = expensePence(values.amount);
  const vat = values.vat ? expensePence(values.vat) : 0;
  if (amount === null || amount === undefined || amount < 1 || vat === null || vat === undefined || vat > amount) {
    return 'Enter an amount in pounds and pence from £0.01 up to £1,000,000, with VAT no more than the amount.';
  }
  if (!['committed', 'invoiced'].includes(values.status)) return 'Choose Committed or Invoice received.';
  if (values.receipt_url !== '' && !isReceiptUrl(values.receipt_url)) {
    return 'Enter a full receipt link that starts with https://, or leave it empty.';
  }
  if (values.notes.length > 1000) return 'Keep notes under 1,000 characters.';
  if (values.project !== '' && !isEnquiryId(values.project)) return 'Choose a valid project.';
  if (values.sourcing_item !== '' && !isEnquiryId(values.sourcing_item)) return 'Choose a valid purchase.';
  if (values.decision !== '' && !isEnquiryId(values.decision)) return 'Choose a valid approved change.';
  if (values.project === '' && (values.sourcing_item !== '' || values.decision !== '')) {
    return 'Studio overhead expenses cannot link a purchase or approved change.';
  }
  return null;
}

/** Staff and owners submit an expense. A validation or save error returns the
 * typed values so the form keeps what was entered. */
export async function submitExpense(_previous: ExpenseFormState, form: FormData): Promise<ExpenseFormState> {
  const { db } = await requireMember();
  const values = expenseFormValues(form);
  const problem = submitError(values);
  if (problem) return { error: problem, values };
  const amount = expensePence(values.amount) as number;
  const vat = values.vat ? (expensePence(values.vat) as number) : 0;
  const receipt = values.receipt_url || null;
  const notes = values.notes || null;

  const { data, error } = await db.rpc('studio_submit_expense', {
    p_project: values.project || null,
    p_sourcing: values.sourcing_item || null,
    p_decision: values.decision || null,
    p_supplier: values.supplier,
    p_reference: values.reference,
    p_category: values.category,
    p_document_date: values.document_date,
    p_amount: amount,
    p_vat: vat,
    p_status: values.status,
    p_receipt_url: receipt,
    p_notes: notes
  });
  if (error || !data) {
    return {
      error: 'The expense could not be saved. Check that the linked purchase or approved change belongs to the selected project, then try again.',
      values
    };
  }
  revalidatePath('/finance');
  redirect(financeUrl('saved', returnContext(form)));
}

export async function markExpenseInvoiced(form: FormData) {
  const { db, owner } = await requireMember();
  const context = returnContext(form);
  if (!owner) redirect(financeUrl('denied', context));
  const expense = value(form, 'expense');
  const version = Number(value(form, 'version'));
  const invoice = value(form, 'invoice_date');
  const panelTarget = isEnquiryId(expense) ? { expense, panel: 'invoice' as const } : {};
  if (!isEnquiryId(expense) || !Number.isSafeInteger(version) || version < 1) {
    redirect(financeUrl('invalid-invoice', context));
  }
  if (!isFinanceDate(invoice) || invoice > londonToday()) {
    redirect(financeUrl('invalid-invoice', context, panelTarget));
  }
  const { data, error } = await db.rpc('studio_expense_mark_invoiced', {
    expense, prior_version: version, invoice_date: invoice
  });
  if (error || !data) redirect(financeUrl('changed', context, { expense, panel: 'details' }));
  revalidatePath('/finance');
  redirect(financeUrl('invoiced', context, { expense, panel: 'details' }));
}

export async function markExpensePaid(form: FormData) {
  const { db, owner } = await requireMember();
  const context = returnContext(form);
  if (!owner) redirect(financeUrl('denied', context));
  const expense = value(form, 'expense');
  const version = Number(value(form, 'version'));
  const paid = value(form, 'paid_on');
  if (!isEnquiryId(expense) || !Number.isSafeInteger(version) || version < 1) {
    redirect(financeUrl('invalid-paid', context));
  }
  const panelTarget = { expense, panel: 'paid' as const };
  if (!isFinanceDate(paid) || paid > londonToday()) {
    redirect(financeUrl('invalid-paid', context, panelTarget));
  }
  const { data, error } = await db.rpc('studio_expense_mark_paid', {
    expense, prior_version: version, paid
  });
  if (error || !data) redirect(financeUrl('changed', context, { expense, panel: 'details' }));
  revalidatePath('/finance');
  redirect(financeUrl('paid', context, { expense, panel: 'details' }));
}

/** Owners can edit any non-voided receipt link; a member can fix the receipt
 * link on the expense they submitted. The database function enforces both. */
export async function setExpenseReceipt(form: FormData) {
  const { db } = await requireMember();
  const context = returnContext(form);
  const expense = value(form, 'expense');
  const version = Number(value(form, 'version'));
  const receipt = value(form, 'receipt_url');
  if (!isEnquiryId(expense) || !Number.isSafeInteger(version) || version < 1) {
    redirect(financeUrl('invalid-receipt', context));
  }
  const panelTarget = { expense, panel: 'receipt' as const };
  if (!isReceiptUrl(receipt)) redirect(financeUrl('invalid-receipt', context, panelTarget));
  const { data, error } = await db.rpc('studio_expense_set_receipt', {
    p_expense: expense, p_prior_version: version, p_receipt_url: receipt
  });
  if (error || !data) redirect(financeUrl('changed', context, { expense, panel: 'details' }));
  revalidatePath('/finance');
  redirect(financeUrl('receipt-saved', context, { expense, panel: 'details' }));
}

export async function voidExpense(form: FormData) {
  const { db, owner } = await requireMember();
  const context = returnContext(form);
  if (!owner) redirect(financeUrl('denied', context));
  const expense = value(form, 'expense');
  const version = Number(value(form, 'version'));
  const reason = value(form, 'reason');
  if (!isEnquiryId(expense) || !Number.isSafeInteger(version) || version < 1) {
    redirect(financeUrl('invalid-void', context));
  }
  const panelTarget = { expense, panel: 'void' as const };
  if (!reason || reason.length > 500) redirect(financeUrl('invalid-void', context, panelTarget));
  const { data, error } = await db.rpc('studio_expense_void', {
    expense, prior_version: version, reason
  });
  if (error || !data) redirect(financeUrl('changed', context, { expense, panel: 'details' }));
  revalidatePath('/finance');
  redirect(financeUrl('voided', context, { expense, panel: 'details' }));
}
