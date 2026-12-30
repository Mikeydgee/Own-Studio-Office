'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { isFinanceDate } from '../../lib/finance';
import { londonToday } from '../../lib/growth';
import { incomePence, isIncomeKind } from '../../lib/income';
import { isEnquiryId } from '../../lib/studio';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function incomeUrl(notice: string, project?: string) {
  const params = new URLSearchParams({ notice });
  if (project && isEnquiryId(project)) params.set('project', project);
  return `/finance?${params}#income`;
}

export async function submitIncome(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const project = value(form, 'project') || null;
  const customer = value(form, 'customer');
  const reference = value(form, 'reference') || null;
  const kind = value(form, 'kind');
  const amount = incomePence(value(form, 'amount'));
  const issued = value(form, 'issued_on');
  const due = value(form, 'due_on') || null;
  const notes = value(form, 'notes') || null;
  const today = londonToday();

  if (!customer || customer.length > 160
    || (reference !== null && reference.length > 40)
    || !isIncomeKind(kind)
    || amount === null || amount === undefined || amount < 1
    || !isFinanceDate(issued) || issued > today
    || (due !== null && (!isFinanceDate(due) || due < issued))
    || (notes !== null && notes.length > 500)
    || (project !== null && !isEnquiryId(project))) {
    redirect(incomeUrl('income-invalid', project ?? undefined));
  }

  const { data, error } = await db.rpc('studio_submit_income', {
    p_project: project,
    p_customer: customer,
    p_reference: reference,
    p_kind: kind,
    p_amount: amount,
    p_issued: issued,
    p_due: due,
    p_notes: notes
  });
  redirect(incomeUrl(error || !data ? 'income-invalid' : 'income-saved', project ?? undefined));
}

async function recordCash(form: FormData, refund: boolean) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const income = value(form, 'income');
  const version = Number(value(form, 'version'));
  const amount = incomePence(value(form, 'amount'));
  const paid = value(form, 'paid_on');
  const project = value(form, 'project') || undefined;
  const evidence = value(form, 'evidence');
  const original = refund ? value(form, 'original') : null;
  if (!isEnquiryId(income) || !Number.isSafeInteger(version) || version < 1
    || amount == null || amount < 1 || !isFinanceDate(paid) || paid > londonToday()
    || !evidence || evidence.length > 160 || (refund && !isEnquiryId(original ?? ''))) {
    redirect(incomeUrl('income-invalid', project));
  }
  const { data, error } = await db.rpc('studio_record_invoice_cash', {
    p_invoice: income, p_version: version, p_amount: amount, p_effective: paid,
    p_evidence: evidence, p_original: original
  });
  redirect(incomeUrl(error || !data ? 'income-changed' : refund ? 'income-refunded' : 'income-paid', project));
}

export async function recordIncomePayment(form: FormData) { await recordCash(form, false); }
export async function recordIncomeRefund(form: FormData) { await recordCash(form, true); }

export async function invoiceAcceptedQuote(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const project = value(form, 'project');
  const quote = value(form, 'quote');
  const accepted = value(form, 'accepted_on');
  const evidence = value(form, 'evidence');
  const reference = value(form, 'reference');
  const due = value(form, 'due_on') || null;
  if (!isEnquiryId(project) || !isEnquiryId(quote) || !isFinanceDate(accepted) || accepted > londonToday()
    || !evidence || evidence.length > 160 || !reference || reference.length > 40 || (due !== null && !isFinanceDate(due))) {
    redirect(incomeUrl('income-invalid', project));
  }
  const { data, error } = await db.rpc('studio_invoice_accepted_quote', {
    p_project: project, p_quote: quote, p_accepted: accepted, p_evidence: evidence, p_reference: reference, p_due: due
  });
  redirect(incomeUrl(error || !data ? 'income-quote-invalid' : 'income-invoiced', project));
}

export async function reconcileIncomePayment(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const entry = value(form, 'income');
  const version = Number(value(form, 'version'));
  const amount = incomePence(value(form, 'amount'));
  const paid = value(form, 'paid_on');
  const evidence = value(form, 'evidence');
  const project = value(form, 'project');

  if (!isEnquiryId(entry) || !Number.isSafeInteger(version) || version < 1
    || amount == null || amount < 1 || !isFinanceDate(paid) || paid > londonToday()
    || !evidence || evidence.length > 160) {
    redirect(incomeUrl('income-invalid', project));
  }

  const { data, error } = await db.rpc('studio_income_reconcile_payment', {
    income: entry, prior_version: version, amount, paid, receipt_evidence: evidence
  });
  redirect(incomeUrl(error || !data ? 'income-changed' : 'income-reconciled', project));
}

export async function applyIncomeCredit(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const credit = value(form, 'income');
  const target = value(form, 'invoice');
  const version = Number(value(form, 'version'));
  const amount = incomePence(value(form, 'amount'));
  const applied = value(form, 'applied_on');
  const project = value(form, 'project');

  if (!isEnquiryId(credit) || !isEnquiryId(target) || !Number.isSafeInteger(version) || version < 1
    || amount == null || amount < 1 || !isFinanceDate(applied) || applied > londonToday()) {
    redirect(incomeUrl('income-invalid', project));
  }

  const { data, error } = await db.rpc('studio_income_apply_credit', {
    credit, prior_version: version, target, amount, applied
  });
  redirect(incomeUrl(error || !data ? 'income-credit-invalid' : 'income-credited', project));
}

export async function voidIncome(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const income = value(form, 'income');
  const version = Number(value(form, 'version'));
  const reason = value(form, 'reason');
  const project = value(form, 'project') || undefined;

  if (!isEnquiryId(income) || !Number.isSafeInteger(version) || version < 1
    || !reason || reason.length > 500) {
    redirect(incomeUrl('income-invalid', project ?? undefined));
  }

  const { data, error } = await db.rpc('studio_income_void', {
    income, prior_version: version, reason
  });
  redirect(incomeUrl(error || !data ? 'income-changed' : 'income-voided', project));
}

export async function recordSourcingSubstitution(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const project = value(form, 'project');
  const original = value(form, 'original');
  const replacement = value(form, 'replacement');
  const reason = value(form, 'reason');
  if (!isEnquiryId(project) || !isEnquiryId(original) || !isEnquiryId(replacement) || !reason || reason.length > 500) {
    redirect(incomeUrl('supplier-substitution-invalid', project));
  }
  const { data, error } = await db.rpc('studio_record_sourcing_substitution', {
    p_project: project, p_original: original, p_replacement: replacement, p_reason: reason
  });
  const destination = incomeUrl(error || !data ? 'supplier-substitution-invalid' : 'supplier-substitution-recorded', project);
  redirect(destination.replace('#income', '#commercial-trace'));
}

const commercialHref = (project: string, notice: string, fragment: string) =>
  incomeUrl(notice, project).replace('#income', fragment);

export async function recordMilestoneSchedule(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const project = value(form, 'project');
  const quote = value(form, 'quote');
  const accepted = value(form, 'accepted_on');
  const evidence = value(form, 'evidence');
  const go = (notice: string) => commercialHref(project, notice, '#milestone-schedule');
  if (!isEnquiryId(project) || !isEnquiryId(quote) || !isFinanceDate(accepted) || accepted > londonToday()
    || !evidence || evidence.length > 160) redirect(go('milestone-invalid'));
  const items = [];
  for (let index = 1; index <= 6; index += 1) {
    const label = value(form, `label-${index}`);
    const raw = value(form, `amount-${index}`);
    const due = value(form, `due-${index}`);
    if (!label && !raw && !due) continue;
    const amount = incomePence(raw);
    if (!label || label.length > 100 || amount == null || amount < 1 || !isFinanceDate(due)) redirect(go('milestone-invalid'));
    items.push({ label, amount_pence: amount, due_on: due });
  }
  if (items.length < 2) redirect(go('milestone-invalid'));
  const { data, error } = await db.rpc('studio_record_quote_milestones', {
    p_project: project, p_quote: quote, p_accepted: accepted, p_evidence: evidence, p_items: items
  });
  redirect(go(!error && data ? 'milestone-plan-saved' : 'milestone-invalid'));
}

export async function recordMilestoneInvoice(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const project = value(form, 'project');
  const quote = value(form, 'quote');
  const sequence = Number(value(form, 'sequence'));
  const reference = value(form, 'reference');
  const issued = value(form, 'issued_on');
  const go = (notice: string) => commercialHref(project, notice, '#milestone-schedule');
  if (!isEnquiryId(project) || !isEnquiryId(quote) || !Number.isInteger(sequence) || sequence < 1 || sequence > 6
    || !reference || reference.length > 40 || !isFinanceDate(issued) || issued > londonToday()) redirect(go('milestone-invalid'));
  const { data, error } = await db.rpc('studio_record_milestone_invoice', {
    p_project: project, p_quote: quote, p_sequence: sequence, p_reference: reference, p_issued: issued
  });
  redirect(go(!error && data ? 'milestone-invoice-saved' : 'milestone-invalid'));
}

export async function linkVariationSupplierOrder(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const project = value(form, 'project');
  const item = value(form, 'item');
  const [review, rawRevision, extra] = value(form, 'accepted_review').split(':');
  const revision = Number(rawRevision);
  const evidence = value(form, 'evidence');
  const go = (notice: string) => commercialHref(project, notice, '#commercial-trace');
  if (extra !== undefined || !isEnquiryId(project) || !isEnquiryId(item) || !isEnquiryId(review)
    || !Number.isSafeInteger(revision) || revision < 1 || !evidence || evidence.length > 160) redirect(go('variation-order-invalid'));
  const { data, error } = await db.rpc('studio_link_variation_supplier_order', {
    p_project: project, p_review: review, p_revision: revision, p_item: item, p_evidence: evidence
  });
  redirect(go(!error && data ? 'variation-order-linked' : 'variation-order-invalid'));
}
