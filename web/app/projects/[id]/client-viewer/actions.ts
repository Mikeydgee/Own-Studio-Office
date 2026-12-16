'use server';

import { redirect } from 'next/navigation';
import { clientViewerEnabled } from '../../../../lib/client-viewer';
import { isUuid } from '../../../../lib/client-portal';
import { requireMember } from '../../../../lib/access';
import { incomePence } from '../../../../lib/income';
import { formRevision } from '../../../../lib/record-revision';
import { isFinanceDate } from '../../../../lib/finance';

const value = (form: FormData, field: string) => String(form.get(field) ?? '').trim();
const adminPath = (id: string, status: string) => `/projects/${id}/client-viewer?status=${status}`;

async function ownerOfViewer(form: FormData) {
  const { db, owner } = await requireMember();
  const project = value(form, 'project');
  if (!clientViewerEnabled() || !owner || !isUuid(project)) redirect('/projects');
  return { db, project };
}

export async function saveClientSummary(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const { data, error } = await db.rpc('studio_client_viewer_publish', {
    p_project: project, p_title: value(form, 'title'), p_summary: value(form, 'summary'),
    p_next_step: value(form, 'next_step'), p_actor: value(form, 'actor'),
    p_published: value(form, 'intent') === 'publish'
  });
  redirect(adminPath(project, error || !data ? 'invalid' : 'saved'));
}

export async function grantClientMembership(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const date = value(form, 'expires');
  if (!isFinanceDate(date)) redirect(adminPath(project, 'grant-invalid'));
  const { data, error } = await db.rpc('studio_client_viewer_grant', {
    p_project: project, p_name: value(form, 'name'), p_email: value(form, 'email'),
    p_expires: `${date}T23:59:59Z`
  });
  redirect(adminPath(project, error || !data ? 'grant-invalid' : 'granted'));
}

export async function revokeClientMembership(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const user = value(form, 'user');
  if (!isUuid(user)) redirect(adminPath(project, 'invalid'));
  const { data, error } = await db.rpc('studio_client_viewer_revoke', { p_project: project, p_user: user });
  redirect(adminPath(project, error || !data ? 'invalid' : 'revoked'));
}

export async function saveClientMilestone(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const item = value(form, 'milestone');
  const start = value(form, 'start');
  const end = value(form, 'end');
  if ((item && !isUuid(item)) || !isFinanceDate(start) || (end && !isFinanceDate(end))) redirect(adminPath(project, 'invalid'));
  const { error, data } = await db.rpc('studio_client_viewer_milestone', {
    p_project: project, p_milestone: item || null, p_title: value(form, 'title'),
    p_start: start, p_end: end || null, p_certainty: value(form, 'certainty'),
    p_actor: value(form, 'actor'), p_note: value(form, 'note')
  });
  redirect(adminPath(project, error || !data ? 'invalid' : 'saved'));
}

export async function issueReview(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const review = value(form, 'review');
  const request = value(form, 'request');
  const prior = formRevision(form.get('prior'));
  const rawAmount = value(form, 'amount');
  const amount = rawAmount ? incomePence(rawAmount) : null;
  const response = value(form, 'by');
  if ((review && (!isUuid(review) || prior === null)) || (request && !isUuid(request))
    || amount === undefined || (response && !isFinanceDate(response))) redirect(adminPath(project,'invalid'));
  const { data, error } = await db.rpc('studio_client_issue_review', {
    p_project: project, p_review: review || null, p_prior: prior, p_request: request || null,
    p_title: value(form,'title'), p_scope: value(form,'scope'), p_drawing: value(form,'drawing'),
    p_schedule: value(form,'schedule'), p_amount: amount, p_vat: value(form,'vat') || null,
    p_response_by: response || null, p_evidence: value(form,'evidence')
  });
  redirect(adminPath(project,error || !data ? 'invalid' : 'review-issued'));
}

export async function recordVariationEstimate(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const request = value(form, 'request');
  const amount = incomePence(value(form,'amount'));
  if (!isUuid(request) || amount == null) redirect(adminPath(project,'invalid'));
  const { data, error } = await db.rpc('studio_client_record_estimate', {
    p_project: project,p_request: request,p_amount: amount,p_evidence: value(form,'evidence')
  });
  redirect(adminPath(project,error || data !== true ? 'invalid' : 'estimate-saved'));
}

export async function confirmVariation(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const request = value(form,'request');
  const revision = formRevision(form.get('revision'));
  if (!isUuid(request) || revision === null) redirect(adminPath(project,'invalid'));
  const { data,error } = await db.rpc('studio_client_confirm_variation', {
    p_project: project,p_request: request,p_revision: revision
  });
  redirect(adminPath(project,error || data !== true ? 'invalid' : 'variation-confirmed'));
}

export async function recordClientSnag(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const due = value(form,'due');
  if (due && !isFinanceDate(due)) redirect(adminPath(project,'invalid'));
  const { data,error } = await db.rpc('studio_client_record_snag', {
    p_project:project,p_area:value(form,'area'),p_description:value(form,'description'),
    p_actor:value(form,'actor'),p_due:due || null
  });
  redirect(adminPath(project,error || !data ? 'invalid' : 'saved'));
}

export async function closeClientSnag(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const snag = value(form,'snag');
  if (!isUuid(snag)) redirect(adminPath(project,'invalid'));
  const { data,error } = await db.rpc('studio_client_close_snag', {
    p_project:project,p_snag:snag,p_closure:value(form,'closure')
  });
  redirect(adminPath(project,error || data !== true ? 'invalid' : 'saved'));
}

export async function publishClientHandover(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const contact = value(form,'contact');
  const prior = formRevision(form.get('prior'));
  if (!isUuid(contact) || value(form,'snags_checked') !== 'yes') redirect(adminPath(project,'handover-invalid'));
  const { data,error } = await db.rpc('studio_client_publish_handover', {
    p_project:project,p_prior:prior,p_schedule:value(form,'schedule'),p_care:value(form,'care'),
    p_guarantees:value(form,'guarantees'),p_contact:contact,p_snags_checked:true
  });
  redirect(adminPath(project,error || !data ? 'handover-invalid' : 'handover-published'));
}

export async function linkVariationQuote(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const request = value(form,'request');
  const quote = value(form,'quote');
  const revision = formRevision(form.get('revision'));
  if (!isUuid(quote) || !isUuid(request) || revision === null) redirect(adminPath(project,'trace-invalid'));
  const { data,error } = await db.rpc('studio_client_link_variation_quote', {
    p_project:project,p_request:request,p_revision:revision,p_quote:quote
  });
  redirect(adminPath(project,error || data !== true ? 'trace-invalid' : 'trace-linked'));
}
