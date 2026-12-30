'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { featureVisible } from '../../../../lib/rollout/flags';
import {
  prepareUpdate, type ChannelDelivery, type PrepareUpdateContext, type UpdateAudienceMember,
  type UpdateChange, type UpdateProject
} from '../../../../lib/rollout/f20-updates';
import { isIsoDate, isUuid, safeText } from '../../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

function mapDelivery(row: Record<string, unknown> | undefined): ChannelDelivery | null {
  if (!row) return null;
  return {
    status: row.status ? String(row.status) : undefined,
    receiptRef: row.receipt_ref ? String(row.receipt_ref) : null,
    audienceHash: row.audience_hash ? String(row.audience_hash) : null,
    deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
    attemptedAt: row.attempted_at ? String(row.attempted_at) : null,
    failureReason: row.failure_reason ? String(row.failure_reason) : null
  };
}

function deliveryStatus(status: string): string {
  if (status === 'ready') return 'queued';
  if (status === 'already_delivered') return 'delivered';
  if (status === 'failed') return 'failed';
  if (status === 'queued') return 'queued';
  if (status.startsWith('skipped')) return 'skipped';
  return 'queued';
}

async function loadContext(db: Awaited<ReturnType<typeof requireMember>>['db'], projectId: string) {
  const [projectResult, membershipsResult, packsResult] = await Promise.all([
    db.from('studio_projects').select('id,title,client_name,current_stage,status,intake_client_id').eq('id', projectId).maybeSingle(),
    db.from('studio_client_memberships').select('project_id,user_id,email,display_name,revoked_at,expires_at')
      .eq('project_id', projectId).limit(100),
    db.from('studio_update_pack').select('*').eq('project_id', projectId)
      .order('period_end', { ascending: false }).order('version', { ascending: false }).limit(30)
  ]);
  if (projectResult.error || !projectResult.data) return null;
  const projectRow = projectResult.data as Record<string, unknown>;
  const project: UpdateProject = {
    id: String(projectRow.id), title: projectRow.title ? String(projectRow.title) : null,
    clientId: projectRow.intake_client_id ? String(projectRow.intake_client_id) : null,
    clientName: projectRow.client_name ? String(projectRow.client_name) : null,
    currentStage: projectRow.current_stage ? String(projectRow.current_stage) : null,
    status: projectRow.status ? String(projectRow.status) : null
  };
  const now = Date.now();
  const audience: UpdateAudienceMember[] = ((membershipsResult.data ?? []) as Record<string, unknown>[]).map((row) => {
    const expires = row.expires_at ? Date.parse(String(row.expires_at)) : null;
    const active = !row.revoked_at && (expires === null || expires > now);
    return {
      id: String(row.user_id), userId: String(row.user_id), name: row.display_name ? String(row.display_name) : null,
      email: row.email ? String(row.email) : null, projectId: String(row.project_id),
      active, portalAccess: active, contactValid: Boolean(row.email),
      revokedAt: row.revoked_at ? String(row.revoked_at) : null
    };
  });
  const packs = (packsResult.data ?? []) as Record<string, unknown>[];
  const lastPack = packs.find((pack) => ['published', 'approved'].includes(String(pack.state))) ?? null;
  let lastSuccessful: PrepareUpdateContext['lastSuccessful'] = null;
  if (lastPack) {
    const { data: deliveryRows } = await db.from('studio_update_delivery').select('*').eq('pack_id', String(lastPack.id)).limit(10);
    const rows = (deliveryRows ?? []) as Record<string, unknown>[];
    lastSuccessful = {
      periodEnd: lastPack.period_end ? String(lastPack.period_end) : null,
      publishedAt: lastPack.approved_at ? String(lastPack.approved_at) : null,
      watermark: lastPack.period_end ? String(lastPack.period_end) : null,
      evidenceHash: lastPack.evidence_hash ? String(lastPack.evidence_hash) : null,
      audienceHash: lastPack.audience_hash ? String(lastPack.audience_hash) : null,
      channels: {
        email: mapDelivery(rows.find((row) => row.channel === 'email')),
        portal: mapDelivery(rows.find((row) => row.channel === 'portal'))
      }
    };
  }
  return { project, audience, packs, lastSuccessful };
}

export async function prepareUpdateAction(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const projectId = value(form, 'project');
  if (!featureVisible('F20', actorOf(member), process.env)) redirect(`/projects/${projectId}/updates?notice=disabled`);
  const periodEnd = value(form, 'period_end');
  const audienceRef = safeText(value(form, 'audience_ref'), 160);
  if (!isUuid(projectId) || !isIsoDate(periodEnd) || !audienceRef) redirect(`/projects/${projectId}/updates?notice=invalid`);
  const loaded = await loadContext(db, projectId);
  if (!loaded) redirect(`/projects/${projectId}/updates?notice=failed`);
  const title = safeText(value(form, 'change_title'), 140);
  const text = safeText(value(form, 'change_text'), 600);
  const occurredOn = value(form, 'occurred_on');
  const changes: UpdateChange[] = [];
  if (title || text) {
    changes.push({
      kind: value(form, 'change_kind'), title, text, occurredOn: isIsoDate(occurredOn) ? occurredOn : periodEnd,
      verified: form.get('verified') === 'yes', clientSafe: true,
      approved: form.get('approved') === 'yes', confirmed: form.get('confirmed') === 'yes',
      urgent: form.get('urgent') === 'yes', projectId
    });
  }
  const result = prepareUpdate(projectId, periodEnd, audienceRef, {
    project: loaded.project, changes, audience: loaded.audience,
    lastSuccessful: loaded.lastSuccessful, now: new Date().toISOString(),
    urgent: form.get('urgent') === 'yes'
  });
  if (!result.ok || !result.pack || !result.channels) redirect(`/projects/${projectId}/updates?notice=${result.code ?? 'failed'}`);
  const version = loaded.packs.filter((pack) => String(pack.period_end) === periodEnd)
    .reduce((max, pack) => Math.max(max, Number(pack.version ?? 0)), 0) + 1;
  const state = result.pack.state === 'urgent_review' ? 'review'
    : result.pack.state === 'optional_check_in' ? 'draft' : 'review';
  const { data: inserted, error } = await db.from('studio_update_pack').insert({
    project_id: projectId, period_end: periodEnd, evidence_hash: result.pack.evidenceHash,
    version, state, audience_hash: result.pack.audienceHash,
    email_preview: result.channels.email.preview, portal_preview: result.channels.portal.preview,
    evidence: {
      projection: result.projection, deliveryChecks: result.deliveryChecks,
      sourceRefs: result.sourceRefs, urgent: result.pack.urgent,
      noMaterialChange: result.pack.noMaterialChange,
      channels: {
        email: { status: result.channels.email.status, audienceHash: result.channels.email.audienceHash, recipients: result.channels.email.recipients },
        portal: { status: result.channels.portal.status, audienceHash: result.channels.portal.audienceHash, recipients: result.channels.portal.recipients }
      }
    },
    created_by: uid
  }).select('id').single();
  if (error || !inserted) redirect(`/projects/${projectId}/updates?notice=${error?.code === '23505' ? 'invalid' : 'failed'}`);
  if (owner) {
    const packId = String(inserted.id);
    const deliveryRows = (['email', 'portal'] as const).map((channel) => {
      const plan = result.channels![channel];
      return {
        pack_id: packId, channel, audience_hash: plan.audienceHash,
        receipt_ref: plan.receiptRef ?? null, status: deliveryStatus(plan.status),
        failure_reason: plan.error ?? null
      };
    });
    const { error: deliveryError } = await db.from('studio_update_delivery')
      .upsert(deliveryRows, { onConflict: 'pack_id,channel' });
    if (deliveryError) redirect(`/projects/${projectId}/updates?notice=delivery-failed`);
  }
  redirect(`/projects/${projectId}/updates?notice=prepared`);
}

export async function approveUpdatePack(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const packId = value(form, 'pack');
  if (!featureVisible('F20', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  if (!owner) redirect('/projects?notice=denied');
  if (!isUuid(packId)) redirect('/projects?notice=invalid');
  const { data: pack, error } = await db.from('studio_update_pack').select('id,project_id').eq('id', packId).maybeSingle();
  if (error || !pack) redirect('/projects?notice=failed');
  const { error: updateError } = await db.from('studio_update_pack').update({
    state: 'approved', approved_by: uid, approved_at: new Date().toISOString()
  }).eq('id', packId);
  if (updateError) redirect(`/projects/${String(pack.project_id)}/updates?notice=failed`);
  redirect(`/projects/${String(pack.project_id)}/updates?notice=approved`);
}

export async function publishUpdatePack(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const packId = value(form, 'pack');
  if (!featureVisible('F20', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  if (!owner) redirect('/projects?notice=denied');
  if (!isUuid(packId)) redirect('/projects?notice=invalid');
  const { data: pack, error } = await db.from('studio_update_pack').select('id,project_id').eq('id', packId).maybeSingle();
  if (error || !pack) redirect('/projects?notice=failed');
  const { error: updateError } = await db.from('studio_update_pack').update({
    state: 'published', approved_by: uid, approved_at: new Date().toISOString()
  }).eq('id', packId);
  if (updateError) redirect(`/projects/${String(pack.project_id)}/updates?notice=failed`);
  await db.from('studio_update_delivery').update({ status: 'queued', attempted_at: new Date().toISOString() })
    .eq('pack_id', packId).in('status', ['queued', 'failed', 'skipped']);
  redirect(`/projects/${String(pack.project_id)}/updates?notice=published`);
}

export async function markUpdateDelivered(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  const packId = value(form, 'pack');
  const channel = value(form, 'channel');
  const receiptRef = safeText(value(form, 'receipt_ref'), 200);
  if (!featureVisible('F20', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  if (!owner) redirect('/projects?notice=denied');
  if (!isUuid(packId) || !['email', 'portal'].includes(channel) || !receiptRef) redirect('/projects?notice=invalid');
  const { data: pack, error } = await db.from('studio_update_pack').select('id,project_id').eq('id', packId).maybeSingle();
  if (error || !pack) redirect('/projects?notice=failed');
  const { error: updateError } = await db.from('studio_update_delivery').update({
    status: 'delivered', delivered_at: new Date().toISOString(), receipt_ref: receiptRef
  }).eq('pack_id', packId).eq('channel', channel);
  if (updateError) redirect(`/projects/${String(pack.project_id)}/updates?notice=failed`);
  redirect(`/projects/${String(pack.project_id)}/updates?notice=delivered`);
}
