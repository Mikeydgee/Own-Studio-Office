'use server';

import { redirect } from 'next/navigation';
import { toBasisPoints } from '../../../../lib/client-estimate';
import { clientViewerEnabled, ensureClientAccount } from '../../../../lib/client-viewer';
import { isUuid } from '../../../../lib/client-portal';
import { requireMember } from '../../../../lib/access';
import { incomePence } from '../../../../lib/income';
import { formRevision } from '../../../../lib/record-revision';
import { isFinanceDate } from '../../../../lib/finance';
import { isEmail } from '../../../../lib/studio';
import { systemClient } from '../../../../lib/supabase';
import { drawingGateForProject } from '../../../../lib/drawing-gate-server';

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
  if (value(form, 'intent') === 'publish') {
    const gate = await drawingGateForProject(db, project);
    if (!gate.ok) redirect(adminPath(project, 'gate-blocked'));
  }
  const { data, error } = await db.rpc('studio_client_viewer_publish', {
    p_project: project, p_title: value(form, 'title'), p_summary: value(form, 'summary'),
    p_next_step: value(form, 'next_step'), p_actor: value(form, 'actor'),
    p_published: value(form, 'intent') === 'publish'
  });
  redirect(adminPath(project, error || !data ? 'invalid' : 'saved'));
}

export async function grantClientMembership(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const name = value(form, 'name');
  const email = value(form, 'email').toLowerCase();
  const date = value(form, 'expires');
  const now = Date.now();
  const expires = new Date(`${date}T23:59:59Z`).getTime();
  if (!isFinanceDate(date) || !Number.isFinite(expires) || expires <= now || expires > now + 370 * 86400_000 ||
    !isEmail(email) || email.length < 3 || name.length < 1 || name.length > 120)
    redirect(adminPath(project, 'grant-invalid'));
  const view = await db.rpc('studio_client_viewer_admin', { p_project: project });
  if (view.error || !(view.data as { published?: boolean } | null)?.published)
    redirect(adminPath(project, 'grant-unpublished'));
  let account: 'created' | 'exists' | 'failed';
  try {
    account = await ensureClientAccount(systemClient().auth.admin, email);
  } catch {
    account = 'failed';
  }
  if (account === 'failed') redirect(adminPath(project, 'grant-invalid'));
  const { data, error } = await db.rpc('studio_client_viewer_grant', {
    p_project: project, p_name: name, p_email: email,
    p_expires: `${date}T23:59:59Z`
  });
  redirect(adminPath(project, error || !data ? 'grant-invalid' : account === 'created' ? 'granted-new' : 'granted'));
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
  if (value(form, 'drawing')) {
    const gate = await drawingGateForProject(db, project);
    if (!gate.ok) redirect(adminPath(project, 'gate-blocked'));
  }
  const { data, error } = await db.rpc('studio_client_issue_review', {
    p_project: project, p_review: review || null, p_prior: prior, p_request: request || null,
    p_title: value(form,'title'), p_scope: value(form,'scope'), p_drawing: value(form,'drawing'),
    p_schedule: value(form,'schedule'), p_amount: amount, p_vat: value(form,'vat') || null,
    p_response_by: response || null, p_evidence: value(form,'evidence')
  });
  redirect(adminPath(project,error || !data ? 'invalid' : 'review-issued'));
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

export async function approveEstimatePolicy(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const rawVersion = value(form,'version');
  const version = rawVersion === '0' ? 0 : formRevision(form.get('version'));
  const low = toBasisPoints(value(form,'low'));
  const high = toBasisPoints(value(form,'high'));
  const vat = toBasisPoints(value(form,'rate'));
  const starts = value(form,'starts');
  const expires = value(form,'expires');
  if (version === null || low === null || high === null || vat === null || !isFinanceDate(starts) || !isFinanceDate(expires))
    redirect(adminPath(project,'estimate-invalid'));
  const { data,error } = await db.rpc('studio_approve_variation_estimate_policy',{
    p_project:project,p_expected:version,p_low_bps:low,p_high_bps:high,p_vat_treatment:value(form,'vat'),
    p_vat_bps:vat,p_starts:starts,p_expires:expires,p_evidence:value(form,'evidence')
  });
  redirect(adminPath(project,error || !data ? 'estimate-invalid' : 'estimate-policy-saved'));
}

export async function verifyEstimateInputs(form: FormData) {
  const { db, project } = await ownerOfViewer(form);
  const split = value(form,'item').split(':');
  const [item, revision] = split;
  const sourcingRevision = formRevision(revision ?? null);
  const request = value(form,'request');
  const policy = formRevision(form.get('policy'));
  const netUnit = incomePence(value(form,'net_unit'));
  const checked = value(form,'checked_on');
  const expires = value(form,'expires');
  if (split.length !== 2 || !isUuid(item) || sourcingRevision === null || !isUuid(request) || policy === null
    || netUnit == null || netUnit < 1 || !isFinanceDate(checked) || !isFinanceDate(expires) || value(form,'attested') !== 'yes')
    redirect(adminPath(project,'estimate-invalid'));
  const { data,error } = await db.rpc('studio_verify_variation_estimate_inputs',{
    p_project:project,p_request:request,p_item:item,p_terms_revision:sourcingRevision,p_policy_version:policy,
    p_private_net_unit_pence:netUnit,p_checked_on:checked,p_expires:expires,p_evidence:value(form,'evidence')
  });
  redirect(adminPath(project,error || !data ? 'estimate-invalid' : 'estimate-inputs-verified'));
}
