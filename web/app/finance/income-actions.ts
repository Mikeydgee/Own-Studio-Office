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
  if (project) params.set('project', project);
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
    redirect(`/finance?notice=income-invalid${project ? `&project=${project}` : ''}#income`);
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

export async function recordIncomePayment(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/finance?notice=denied');
  const income = value(form, 'income');
  const version = Number(value(form, 'version'));
  const amount = incomePence(value(form, 'amount'));
  const paid = value(form, 'paid_on');
  const project = value(form, 'project') || undefined;

  if (!isEnquiryId(income) || !Number.isSafeInteger(version) || version < 1
    || amount === null || amount === undefined || amount < 1
    || !isFinanceDate(paid) || paid > londonToday()) {
    redirect(`/finance?notice=income-invalid${project ? `&project=${project}` : ''}#income`);
  }

  const { data, error } = await db.rpc('studio_income_record_payment', {
    income, prior_version: version, amount, paid
  });
  redirect(incomeUrl(error || !data ? 'income-changed' : 'income-paid', project));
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
    redirect(`/finance?notice=income-invalid${project ? `&project=${project}` : ''}#income`);
  }

  const { data, error } = await db.rpc('studio_income_void', {
    income, prior_version: version, reason
  });
  redirect(incomeUrl(error || !data ? 'income-changed' : 'income-voided', project));
}
