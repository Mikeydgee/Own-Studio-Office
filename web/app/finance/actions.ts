'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { expensePence, isExpenseCategory, isFinanceDate } from '../../lib/finance';
import { londonToday } from '../../lib/growth';
import { isEnquiryId } from '../../lib/studio';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function financeUrl(notice: string, project?: string) {
  const params = new URLSearchParams({ notice });
  if (project) params.set('project', project);
  return `/finance?${params}#ledger`;
}

export async function submitExpense(form: FormData) {
  const { db } = await requireMember();
  const project = value(form, 'project') || null;
  const sourcing = value(form, 'sourcing_item') || null;
  const decision = value(form, 'decision') || null;
  const supplier = value(form, 'supplier');
  const reference = value(form, 'reference');
  const category = value(form, 'category');
  const document = value(form, 'document_date');
  const status = value(form, 'status');
  const receipt = value(form, 'receipt_url') || null;
  const notes = value(form, 'notes') || null;
  const amount = expensePence(value(form, 'amount'));
  const vatInput = value(form, 'vat');
  const vat = vatInput ? expensePence(vatInput) : 0;
  const today = londonToday();

  if (!supplier || supplier.length > 160 || !reference || reference.length > 120
    || !isExpenseCategory(category) || !isFinanceDate(document) || document > today
    || amount === null || amount === undefined || amount < 1
    || vat === null || vat === undefined || vat > amount
    || !['committed', 'invoiced'].includes(status)
    || (receipt !== null && (receipt.length > 2048 || !/^https:\/\/\S+$/.test(receipt)))
    || (notes !== null && notes.length > 1000)
    || (project !== null && !isEnquiryId(project))
    || (sourcing !== null && !isEnquiryId(sourcing))
    || (decision !== null && !isEnquiryId(decision))) {
    redirect(`/finance?notice=invalid&add=1${project ? `&project=${project}` : ''}#add`);
  }

  const { data, error } = await db.rpc('studio_submit_expense', {
    p_project: project,
    p_sourcing: sourcing,
    p_decision: decision,
    p_supplier: supplier,
    p_reference: reference,
    p_category: category,
    p_document_date: document,
    p_amount: amount,
    p_vat: vat,
    p_status: status,
    p_receipt_url: receipt,
    p_notes: notes
  });
  if (error || !data) {
    redirect(`/finance?notice=invalid&add=1${project ? `&project=${project}` : ''}#add`);
  }
  redirect(financeUrl('saved', project ?? undefined));
}

export async function markExpenseInvoiced(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const expense = value(form, 'expense');
  const version = Number(value(form, 'version'));
  const invoice = value(form, 'invoice_date');
  const project = value(form, 'project') || undefined;
  if (!isEnquiryId(expense) || !Number.isSafeInteger(version) || version < 1
    || !isFinanceDate(invoice) || invoice > londonToday()) {
    redirect(financeUrl('invalid', project));
  }
  const { data, error } = await db.rpc('studio_expense_mark_invoiced', {
    expense, prior_version: version, invoice_date: invoice
  });
  redirect(financeUrl(error || !data ? 'changed' : 'invoiced', project));
}

export async function markExpensePaid(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const expense = value(form, 'expense');
  const version = Number(value(form, 'version'));
  const paid = value(form, 'paid_on');
  const project = value(form, 'project') || undefined;
  if (!isEnquiryId(expense) || !Number.isSafeInteger(version) || version < 1
    || !isFinanceDate(paid) || paid > londonToday()) {
    redirect(financeUrl('invalid', project));
  }
  const { data, error } = await db.rpc('studio_expense_mark_paid', {
    expense, prior_version: version, paid
  });
  redirect(financeUrl(error || !data ? 'changed' : 'paid', project));
}

export async function voidExpense(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const expense = value(form, 'expense');
  const version = Number(value(form, 'version'));
  const reason = value(form, 'reason');
  const project = value(form, 'project') || undefined;
  if (!isEnquiryId(expense) || !Number.isSafeInteger(version) || version < 1
    || !reason || reason.length > 500) {
    redirect(financeUrl('invalid', project));
  }
  const { data, error } = await db.rpc('studio_expense_void', {
    expense, prior_version: version, reason
  });
  redirect(financeUrl(error || !data ? 'changed' : 'voided', project));
}
