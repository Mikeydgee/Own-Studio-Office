'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { featureVisible } from '../../../lib/rollout/flags';
import {
  assessChange, lockBaseline,
  type ScopeBaseline, type ScopeDisposition, type ScopeRequest, type ScopeSignal
} from '../../../lib/rollout/f14-scope';
import { isUuid, safeText, wholeNumber } from '../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const list = (raw: string) => raw.split(',').map((item) => item.trim()).filter(Boolean);
const dispositions: string[] = ['in_scope', 'possible_extra', 'unclear', 'dismissed', 'scope_change', 'non_chargeable'];

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

function mapSignal(row: Record<string, unknown>): ScopeSignal {
  const delta = row.proposed_delta && typeof row.proposed_delta === 'object' && !Array.isArray(row.proposed_delta)
    ? row.proposed_delta as Record<string, unknown> : {};
  return {
    id: String(row.id), sourceRef: String(row.source_ref), baselineVersion: Number(row.baseline_version),
    groupKey: String(delta.groupKey ?? row.source_ref),
    clauseRefs: Array.isArray(row.clause_refs) ? row.clause_refs as string[] : [],
    proposedDelta: {
      newRooms: Array.isArray(delta.newRooms) ? delta.newRooms as string[] : [],
      extraDeliverables: Array.isArray(delta.extraDeliverables) ? delta.extraDeliverables as string[] : [],
      revisionRoundsConsumed: Number(delta.revisionRoundsConsumed ?? 0),
      revisionRoundsRequested: Number(delta.revisionRoundsRequested ?? 0),
      revisionAllowance: Number(delta.revisionAllowance ?? 0),
      affectedWork: Array.isArray(delta.affectedWork) ? delta.affectedWork as string[] : []
    },
    disposition: String(row.disposition ?? 'unclear') as ScopeDisposition,
    evidenceRefs: Array.isArray(delta.evidenceRefs) ? delta.evidenceRefs as string[] : [String(row.source_ref)],
    estimatedImpactPence: row.estimated_impact_pence === null || row.estimated_impact_pence === undefined ? null : Number(row.estimated_impact_pence),
    requiresOwnerConfirmation: ['possible_extra', 'non_chargeable'].includes(String(row.disposition)),
    proposedHold: String(row.disposition) === 'possible_extra',
    holdWork: row.hold_work === true,
    revision: Number(row.revision ?? 1),
    createdAt: row.created_at ? String(row.created_at) : undefined
  };
}

export async function lockScopeBaseline(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const projectId = value(form, 'project');
  if (!featureVisible('F14', actorOf(member), process.env)) redirect(`/projects/${projectId}?notice=disabled#scope`);
  if (!owner) redirect(`/projects/${projectId}?notice=denied#scope`);
  const version = wholeNumber(Number(value(form, 'version')), 1, 100000);
  const quoteRef = safeText(value(form, 'quote_ref'), 200);
  const rooms = list(value(form, 'rooms'));
  const deliverables = list(value(form, 'deliverables'));
  const exclusions = list(value(form, 'exclusions'));
  const revisionAllowance = wholeNumber(Number(value(form, 'revision_allowance') || '0'), 0, 1000);
  if (!isUuid(projectId) || version === null || !quoteRef || revisionAllowance === null) {
    redirect(`/projects/${projectId}?notice=invalid#scope`);
  }
  const locked = lockBaseline({ projectId, version, quoteRef, rooms, deliverables, exclusions, revisionAllowance });
  if (!locked.ok) redirect(`/projects/${projectId}?notice=${locked.code}#scope`);
  const { error } = await db.from('studio_scope_baseline').insert({
    project_id: projectId, version, quote_ref: quoteRef, terms: {}, allowances: { revisionAllowance },
    rooms, deliverables, exclusions, addenda: [], locked_at: new Date().toISOString(), locked_by: uid, created_by: uid
  });
  if (error) redirect(`/projects/${projectId}?notice=${error.code === '23505' ? 'baseline-conflict' : 'failed'}#scope`);
  redirect(`/projects/${projectId}?notice=baseline-saved#scope`);
}

export async function assessScopeChange(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const projectId = value(form, 'project');
  if (!featureVisible('F14', actorOf(member), process.env)) redirect(`/projects/${projectId}?notice=disabled#scope`);
  const baselineVersion = wholeNumber(Number(value(form, 'baseline_version')), 1, 100000);
  if (!isUuid(projectId) || baselineVersion === null) redirect(`/projects/${projectId}?notice=invalid#scope`);
  const { data: baselineRow, error: baselineError } = await db.from('studio_scope_baseline').select('*')
    .eq('project_id', projectId).eq('version', baselineVersion).maybeSingle();
  if (baselineError || !baselineRow) redirect(`/projects/${projectId}?notice=baseline-required#scope`);
  const allowances = baselineRow.allowances && typeof baselineRow.allowances === 'object'
    ? baselineRow.allowances as Record<string, unknown> : {};
  const baseline: ScopeBaseline = {
    id: String(baselineRow.id), projectId, version: Number(baselineRow.version),
    locked: Boolean(baselineRow.locked_at), quoteRef: baselineRow.quote_ref ? String(baselineRow.quote_ref) : null,
    rooms: Array.isArray(baselineRow.rooms) ? baselineRow.rooms as string[] : [],
    deliverables: Array.isArray(baselineRow.deliverables) ? baselineRow.deliverables as string[] : [],
    revisionAllowance: Number(allowances.revisionAllowance ?? 0),
    exclusions: Array.isArray(baselineRow.exclusions) ? baselineRow.exclusions as string[] : [],
    addenda: Array.isArray(baselineRow.addenda) ? baselineRow.addenda as ScopeBaseline['addenda'] : []
  };
  const { data: existingRows } = await db.from('studio_scope_signal').select('*')
    .eq('project_id', projectId).eq('baseline_version', baselineVersion).limit(100);
  const existing = ((existingRows ?? []) as Record<string, unknown>[]).map(mapSignal);
  const requestRef = safeText(value(form, 'request_ref'), 300) ?? `request:${randomUUID()}`;
  const amountRaw = value(form, 'amount_pence');
  const amountPence = amountRaw ? wholeNumber(Number(amountRaw), 0, 1_000_000_000) : null;
  const request: ScopeRequest = {
    text: safeText(value(form, 'text'), 2000) ?? undefined,
    rooms: list(value(form, 'rooms')),
    deliverables: list(value(form, 'deliverables')),
    isRevision: form.get('is_revision') === 'yes',
    isStudioError: form.get('is_studio_error') === 'yes',
    amountPence,
    sourceRef: requestRef
  };
  const now = new Date().toISOString();
  const result = assessChange(requestRef, baselineVersion, {
    baseline, request, existing, actor: actorOf(member), now,
    confirmHold: owner && form.get('confirm_hold') === 'yes'
  });
  if (!result.ok || !result.signal) redirect(`/projects/${projectId}?notice=${result.code ?? 'failed'}#scope`);
  const signal = result.signal;
  const { error } = await db.from('studio_scope_signal').upsert({
    project_id: projectId, source_ref: signal.sourceRef, baseline_version: baselineVersion,
    clause_refs: signal.clauseRefs,
    proposed_delta: { ...signal.proposedDelta, groupKey: signal.groupKey, evidenceRefs: signal.evidenceRefs },
    disposition: signal.disposition, estimated_impact_pence: signal.estimatedImpactPence,
    hold_work: signal.holdWork,
    confirmed_by: signal.holdWork && owner ? uid : null,
    confirmed_at: signal.holdWork && owner ? now : null,
    revision: signal.revision, created_by: uid
  }, { onConflict: 'source_ref,baseline_version' });
  if (error) redirect(`/projects/${projectId}?notice=failed#scope`);
  redirect(`/projects/${projectId}?notice=scope-assessed#scope`);
}

export async function confirmScopeSignal(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const projectId = value(form, 'project');
  if (!featureVisible('F14', actorOf(member), process.env)) redirect(`/projects/${projectId}?notice=disabled#scope`);
  if (!owner) redirect(`/projects/${projectId}?notice=denied#scope`);
  const signalId = value(form, 'signal');
  const disposition = value(form, 'disposition') as ScopeDisposition;
  const holdWork = form.get('hold_work') === 'yes';
  if (!isUuid(projectId) || !isUuid(signalId) || !dispositions.includes(disposition)) {
    redirect(`/projects/${projectId}?notice=invalid#scope`);
  }
  const { data: row, error } = await db.from('studio_scope_signal').select('id,revision,project_id')
    .eq('id', signalId).maybeSingle();
  if (error || !row || String(row.project_id) !== projectId) redirect(`/projects/${projectId}?notice=failed#scope`);
  const { error: updateError } = await db.from('studio_scope_signal').update({
    disposition, hold_work: holdWork, confirmed_by: uid, confirmed_at: new Date().toISOString(),
    revision: Number(row.revision ?? 1) + 1
  }).eq('id', signalId);
  if (updateError) redirect(`/projects/${projectId}?notice=failed#scope`);
  redirect(`/projects/${projectId}?notice=scope-confirmed#scope`);
}
