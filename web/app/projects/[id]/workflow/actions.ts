'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { incomePence } from '../../../../lib/income';
import { assessClientTaskScope, workflowTemplate } from '../../../../lib/project-workflow';
import { ensureProjectWorkflow, loadProjectScope, syncProjectWorkflow } from '../../../../lib/project-workflow-server';
import { isUuid } from '../../../../lib/client-portal';
import { OUT_OF_SCOPE_BODY_MAX, OUT_OF_SCOPE_ITEM_MAX, OUT_OF_SCOPE_LIST_MAX, OUT_OF_SCOPE_REASON_MAX, OUT_OF_SCOPE_REQUEST_MAX, OUT_OF_SCOPE_TITLE_MAX, outOfScopeBillLines } from '../../../../lib/out-of-scope';
import { planOutOfScopeForProject } from '../../../../lib/out-of-scope-intake';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const list = (raw: string) => raw.split(/[\n,]+/).map((entry) => entry.trim()).filter(Boolean);
const page = (id: string, notice: string) => `/projects/${id}/workflow?notice=${notice}`;

async function staffProject(form: FormData) {
  const member = await requireMember();
  const project = value(form, 'project');
  if (!isUuid(project)) redirect('/projects');
  return { ...member, project };
}

export async function syncWorkflow(form: FormData) {
  const { db, project } = await staffProject(form);
  await syncProjectWorkflow(db, project);
  redirect(page(project, 'synced'));
}

export async function toggleStageItem(form: FormData) {
  const { db, project } = await staffProject(form);
  const item = value(form, 'item');
  const done = value(form, 'done') === 'yes';
  if (!isUuid(item)) redirect(page(project, 'invalid'));
  const { data, error } = await db.rpc('studio_project_stage_item_toggle', {
    p_project: project, p_item: item, p_done: done
  });
  redirect(page(project, error || data !== true ? 'invalid' : 'milestone-saved'));
}

export async function addProjectManagement(form: FormData) {
  const { db, project } = await staffProject(form);
  const result = await db.from('studio_projects').select('id,project_type,workflow_key').eq('id', project).maybeSingle();
  if (result.error || !result.data) redirect(page(project, 'invalid'));
  const ok = await ensureProjectWorkflow(db, result.data as { id: string; project_type: string | null; workflow_key: string | null }, { pmAddon: true });
  await syncProjectWorkflow(db, project);
  redirect(page(project, ok ? 'pm-added' : 'invalid'));
}

export async function saveContract(form: FormData) {
  const { db, owner, project } = await staffProject(form);
  const status = value(form, 'status');
  if (status === 'agreed' && !owner) redirect(page(project, 'contract-owner'));
  const title = value(form, 'title');
  const body = value(form, 'body');
  const email = value(form, 'client_email').toLowerCase();
  const rooms = list(value(form, 'scope_rooms'));
  const deliverables = list(value(form, 'scope_deliverables'));
  const exclusions = list(value(form, 'scope_exclusions'));
  const revisionsRaw = value(form, 'revision_allowance') || '0';
  const revisions = /^\d{1,3}$/.test(revisionsRaw) ? Number(revisionsRaw) : NaN;
  if (!title || title.length > 160 || !body || body.length > 20000
    || (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) || email.length > 254
    || !['draft', 'agreed'].includes(status)
    || rooms.length > 24 || deliverables.length > 24 || exclusions.length > 24
    || [...rooms, ...deliverables, ...exclusions].some((entry) => entry.length > 120)
    || !Number.isInteger(revisions) || revisions < 0 || revisions > 100) {
    redirect(page(project, 'contract-invalid'));
  }

  // Fee rows are keyed by the billing groups of the installed templates.
  const [tracks, primary] = await Promise.all([
    db.from('studio_project_tracks').select('template_key').eq('project_id', project),
    db.from('studio_projects').select('project_type,workflow_key').eq('id', project).maybeSingle()
  ]);
  const keys = new Set<string>();
  for (const row of (tracks.data ?? []) as { template_key: string }[]) {
    if (['interior_design', 'architecture', 'edesign', 'project_management'].includes(row.template_key)) {
      keys.add(row.template_key);
    }
  }
  if (!keys.size && primary.data) {
    const wf = primary.data.workflow_key === 'interior_design' && primary.data.project_type === 'eDesign'
      ? 'edesign' : (primary.data.workflow_key ?? 'interior_design');
    if (['interior_design', 'architecture', 'edesign', 'project_management'].includes(wf)) keys.add(wf);
  }
  const seen = new Set<string>();
  const feeSchedule: { group_key: string; label: string; amount_pence: number; due_days: number }[] = [];
  for (const key of keys) {
    for (const group of workflowTemplate(key).billingGroups) {
      if (seen.has(group.key)) continue;
      seen.add(group.key);
      const rawAmount = value(form, `amount-${group.key}`);
      if (!rawAmount) continue;
      const amount = incomePence(rawAmount);
      const rawDue = value(form, `due-${group.key}`) || '14';
      const due = /^\d{1,3}$/.test(rawDue) ? Number(rawDue) : NaN;
      if (amount == null || amount < 1 || amount > 100000000 || !Number.isInteger(due) || due < 0 || due > 365) {
        redirect(page(project, 'contract-invalid'));
      }
      feeSchedule.push({ group_key: group.key, label: group.label, amount_pence: amount, due_days: due });
    }
  }
  const { data, error } = await db.rpc('studio_project_contract_save', {
    p_project: project, p_title: title, p_body: body, p_client_email: email || null, p_status: status,
    p_scope_rooms: rooms, p_scope_deliverables: deliverables, p_scope_exclusions: exclusions,
    p_revision_allowance: revisions,
    p_fee_schedule: feeSchedule
  });
  redirect(page(project, error || !data ? 'contract-invalid' : 'contract-saved'));
}

export async function saveBriefSummary(form: FormData) {
  const { db, project } = await staffProject(form);
  const summary = value(form, 'summary');
  const { data, error } = await db.rpc('studio_project_brief_summary_save', {
    p_project: project, p_summary: summary || null
  });
  redirect(page(project, error || data !== true ? 'invalid' : 'brief-saved'));
}

export async function saveSiteProfile(form: FormData) {
  const { db, project } = await staffProject(form);
  const rawArea = value(form, 'floor_area');
  const area = rawArea ? Number(rawArea) : null;
  const considerations = list(value(form, 'considerations'));
  const planning = value(form, 'planning') || 'not_assessed';
  const building = value(form, 'building_regs') || 'not_assessed';
  if ((area !== null && (!Number.isFinite(area) || area <= 0 || area > 10000000))
    || considerations.length > 16 || considerations.some((entry) => entry.length > 160)
    || !['not_assessed', 'not_required', 'required', 'submitted', 'approved'].includes(planning)
    || !['not_assessed', 'not_required', 'required', 'submitted', 'approved'].includes(building)) {
    redirect(page(project, 'site-invalid'));
  }
  const { data, error } = await db.rpc('studio_project_site_profile_save', {
    p_project: project, p_area: area, p_considerations: considerations, p_planning: planning, p_building: building
  });
  redirect(page(project, error || data !== true ? 'site-invalid' : 'site-saved'));
}

export async function checkClientTask(form: FormData) {
  const { db, project } = await staffProject(form);
  const requestText = value(form, 'request_text');
  const requestedRooms = list(value(form, 'rooms'));
  const requestedDeliverables = list(value(form, 'deliverables'));
  const rawFee = value(form, 'fee');
  const fee = rawFee ? incomePence(rawFee) : null;
  const revisionsRaw = value(form, 'revisions_used') || '0';
  const revisionsUsed = /^\d{1,3}$/.test(revisionsRaw) ? Number(revisionsRaw) : NaN;
  if (!requestText || requestText.length > 1200 || requestedRooms.length > 12 || requestedDeliverables.length > 12
    || (rawFee && (fee == null || fee < 1)) || !Number.isInteger(revisionsUsed) || revisionsUsed < 0 || revisionsUsed > 100) {
    redirect(page(project, 'scope-invalid'));
  }
  const scope = await loadProjectScope(db, project);
  const result = assessClientTaskScope({
    requestText, rooms: requestedRooms, deliverables: requestedDeliverables, revisionsUsed
  }, scope);
  if (result.disposition === 'out_of_scope' && (fee == null || fee < 1)) redirect(page(project, 'scope-fee-required'));
  const { data, error } = await db.rpc('studio_project_scope_request', {
    p_project: project, p_text: requestText, p_disposition: result.disposition, p_reason: result.reason,
    p_fee_pence: result.disposition === 'out_of_scope' ? fee : null
  });
  if (error || !data) redirect(page(project, 'scope-invalid'));
  const data2 = data as { disposition: string; status: string };
  redirect(page(project, data2.disposition === 'out_of_scope' ? 'scope-billed' : data2.disposition === 'in_scope' ? 'scope-in' : 'scope-review'));
}

// One-click payment request for a real client change request. The server
// re-reads the request and re-runs the scope check; the form only supplies the fee.
export async function billClientVariation(form: FormData) {
  const { db, project } = await staffProject(form);
  const variation = value(form, 'variation');
  const rawFee = value(form, 'fee');
  const fee = rawFee ? incomePence(rawFee) : null;
  if (!isUuid(variation) || fee == null || fee < 1 || fee > 100000000) redirect(page(project, 'scope-invalid'));
  const requestsResult = await db.rpc('studio_project_client_requests', { p_project: project });
  const request = ((requestsResult.data ?? []) as { request_id: string; request_text: string }[])
    .find((row) => row.request_id === variation);
  if (!request) redirect(page(project, 'scope-invalid'));
  const scope = await loadProjectScope(db, project);
  const result = assessClientTaskScope({ requestText: request.request_text }, scope);
  if (result.disposition !== 'out_of_scope') {
    redirect(page(project, result.disposition === 'in_scope' ? 'scope-in' : 'scope-review'));
  }
  const { data, error } = await db.rpc('studio_project_scope_request', {
    p_project: project, p_text: request.request_text, p_disposition: 'out_of_scope',
    p_reason: result.reason, p_fee_pence: fee
  });
  redirect(page(project, error || !data ? 'scope-invalid' : 'scope-billed'));
}

// One-click draft: turn an out-of-scope client change request into a separate
// additional-works agreement and bill with a suggested fee.
export async function draftOutOfScopeFromClientRequest(form: FormData) {
  const { db, project } = await staffProject(form);
  const variation = value(form, 'variation');
  if (!isUuid(variation)) redirect(page(project, 'out-of-scope-invalid'));
  const requestsResult = await db.rpc('studio_project_client_requests', { p_project: project });
  const request = ((requestsResult.data ?? []) as { request_id: string; request_text: string }[])
    .find((row) => row.request_id === variation);
  if (!request) redirect(page(project, 'out-of-scope-invalid'));
  const planned = await planOutOfScopeForProject(db, { projectId: project, requestText: request.request_text });
  if (!planned || planned.plan.disposition !== 'out_of_scope' || planned.plan.feePence == null) {
    redirect(page(project, 'out-of-scope-not-out'));
  }
  const { data, error } = await db.rpc('studio_project_out_of_scope_save', {
    p_project: project, p_id: null, p_request_text: request.request_text, p_reason: planned.plan.reason,
    p_covers: planned.plan.covers, p_exclusions: planned.plan.exclusions,
    p_contract_title: planned.plan.contractTitle, p_contract_body: planned.plan.contractBody,
    p_bill_lines: planned.plan.billLines, p_fee_pence: planned.plan.feePence,
    p_suggested_fee_pence: planned.plan.suggestedFeePence, p_fee_basis: planned.plan.feeBasis,
    p_source: 'client', p_source_ref: variation, p_sender_email: null
  });
  redirect(page(project, error || !data ? 'out-of-scope-invalid' : 'out-of-scope-drafted'));
}

export async function draftOutOfScopeManual(form: FormData) {
  const { db, project } = await staffProject(form);
  const requestText = value(form, 'request_text');
  const rooms = list(value(form, 'rooms'));
  const deliverables = list(value(form, 'deliverables'));
  const revisionsRaw = value(form, 'revisions_used') || '0';
  const revisionsUsed = /^\d{1,3}$/.test(revisionsRaw) ? Number(revisionsRaw) : NaN;
  if (!requestText || requestText.length > OUT_OF_SCOPE_REQUEST_MAX || rooms.length > 12 || deliverables.length > 12
    || [...rooms, ...deliverables].some((entry) => entry.length > 120)
    || !Number.isInteger(revisionsUsed) || revisionsUsed < 0 || revisionsUsed > 100) {
    redirect(page(project, 'out-of-scope-invalid'));
  }
  const planned = await planOutOfScopeForProject(db, {
    projectId: project, requestText, requestedRooms: rooms, requestedDeliverables: deliverables, revisionsUsed
  });
  if (!planned || planned.plan.disposition !== 'out_of_scope' || planned.plan.feePence == null) {
    redirect(page(project, 'out-of-scope-not-out'));
  }
  const { data, error } = await db.rpc('studio_project_out_of_scope_save', {
    p_project: project, p_id: null, p_request_text: requestText, p_reason: planned.plan.reason,
    p_covers: planned.plan.covers, p_exclusions: planned.plan.exclusions,
    p_contract_title: planned.plan.contractTitle, p_contract_body: planned.plan.contractBody,
    p_bill_lines: planned.plan.billLines, p_fee_pence: planned.plan.feePence,
    p_suggested_fee_pence: planned.plan.suggestedFeePence, p_fee_basis: planned.plan.feeBasis,
    p_source: 'manual', p_source_ref: null, p_sender_email: null
  });
  redirect(page(project, error || !data ? 'out-of-scope-invalid' : 'out-of-scope-drafted'));
}

// Save the owner's edits to a draft. The bill line always equals the fee.
export async function saveOutOfScope(form: FormData) {
  const { db, project } = await staffProject(form);
  const proposal = value(form, 'proposal');
  const fee = incomePence(value(form, 'fee'));
  const billDescription = value(form, 'bill_description');
  const title = value(form, 'contract_title');
  const body = value(form, 'contract_body');
  const reason = value(form, 'reason');
  const requestText = value(form, 'request_text');
  const covers = list(value(form, 'covers'));
  const exclusions = list(value(form, 'exclusions'));
  if (!isUuid(proposal) || fee == null || fee < 1 || fee > 100000000
    || !billDescription || billDescription.length > 200
    || !title || title.length > OUT_OF_SCOPE_TITLE_MAX
    || !body || body.length > OUT_OF_SCOPE_BODY_MAX
    || !reason || reason.length > OUT_OF_SCOPE_REASON_MAX
    || !requestText || requestText.length > OUT_OF_SCOPE_REQUEST_MAX
    || covers.length > OUT_OF_SCOPE_LIST_MAX || exclusions.length > OUT_OF_SCOPE_LIST_MAX
    || [...covers, ...exclusions].some((entry) => entry.length > OUT_OF_SCOPE_ITEM_MAX)) {
    redirect(page(project, 'out-of-scope-invalid'));
  }
  const { data, error } = await db.rpc('studio_project_out_of_scope_save', {
    p_project: project, p_id: proposal, p_request_text: requestText, p_reason: reason,
    p_covers: covers, p_exclusions: exclusions, p_contract_title: title, p_contract_body: body,
    p_bill_lines: outOfScopeBillLines(billDescription, fee), p_fee_pence: fee,
    p_suggested_fee_pence: null, p_fee_basis: null,
    p_source: 'manual', p_source_ref: null, p_sender_email: null
  });
  redirect(page(project, error || !data ? 'out-of-scope-invalid' : 'out-of-scope-saved'));
}

// One-click owner approval: raises the invoice, records the scope decision,
// queues the agreement email and publishes it to the client project page.
export async function approveOutOfScope(form: FormData) {
  const { db, owner, project } = await staffProject(form);
  if (!owner) redirect(page(project, 'out-of-scope-owner'));
  const proposal = value(form, 'proposal');
  if (!isUuid(proposal)) redirect(page(project, 'out-of-scope-invalid'));
  const { data, error } = await db.rpc('studio_project_out_of_scope_approve', { p_proposal: proposal });
  if (error || !data) redirect(page(project, 'out-of-scope-invalid'));
  const emailStatus = (data as { email_status?: string }).email_status;
  redirect(page(project, emailStatus === 'queued' ? 'out-of-scope-approved'
    : emailStatus === 'no_owner' ? 'out-of-scope-no-owner' : 'out-of-scope-no-email'));
}
