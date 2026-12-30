'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { featureVisible } from '../../../../lib/rollout/flags';
import {
  prepareDerivative, withdrawPermission, type AssetRightRecord
} from '../../../../lib/rollout/f25-rights';
import { isIsoDate, isUuid, londonToday, safeText, wholeNumber } from '../../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

function mapRight(row: Record<string, unknown>): AssetRightRecord {
  return {
    id: String(row.id), assetId: row.asset_id ? String(row.asset_id) : null,
    assetHash: String(row.asset_hash), projectId: row.project_id ? String(row.project_id) : null,
    purpose: String(row.purpose), channel: String(row.channel),
    grantorRef: row.grantor_ref ? String(row.grantor_ref) : null,
    licenceRef: row.licence_ref ? String(row.licence_ref) : null,
    evidenceRef: row.evidence_ref ? String(row.evidence_ref) : null,
    allowedFrom: row.allowed_from ? String(row.allowed_from) : null,
    allowedUntil: row.allowed_until ? String(row.allowed_until) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    state: String(row.state ?? 'available'), version: Number(row.version ?? 1)
  };
}

export async function saveAssetRight(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const projectId = value(form, 'project');
  if (!featureVisible('F25', actorOf(member), process.env)) redirect(`/projects/${projectId}/permissions?notice=disabled`);
  if (!owner) redirect(`/projects/${projectId}/permissions?notice=denied`);
  const assetHash = safeText(value(form, 'asset_hash'), 128)?.toLowerCase();
  const purpose = safeText(value(form, 'purpose'), 80);
  const channel = safeText(value(form, 'channel'), 80);
  const grantorRef = safeText(value(form, 'grantor_ref'), 200);
  const licenceRef = safeText(value(form, 'licence_ref'), 200);
  const evidenceRef = safeText(value(form, 'evidence_ref'), 300);
  const allowedFrom = value(form, 'allowed_from');
  const allowedUntil = value(form, 'allowed_until');
  const version = wholeNumber(Number(value(form, 'version') || '1'), 1, 100000);
  if (!isUuid(projectId) || !assetHash || !purpose || !channel || !evidenceRef
    || (!grantorRef && !licenceRef) || !isIsoDate(allowedFrom) || !isIsoDate(allowedUntil)
    || allowedUntil < allowedFrom || version === null) {
    redirect(`/projects/${projectId}/permissions?notice=invalid`);
  }
  const { error } = await db.from('studio_asset_right').insert({
    asset_hash: assetHash, project_id: projectId, purpose, channel, grantor_ref: grantorRef,
    licence_ref: licenceRef, evidence_ref: evidenceRef, allowed_from: allowedFrom,
    allowed_until: allowedUntil, state: 'available', version, created_by: uid
  });
  if (error) redirect(`/projects/${projectId}/permissions?notice=${error.code === '23505' ? 'conflict' : 'failed'}`);
  redirect(`/projects/${projectId}/permissions?notice=saved`);
}

export async function withdrawRight(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const projectId = value(form, 'project');
  if (!featureVisible('F25', actorOf(member), process.env)) redirect(`/projects/${projectId}/permissions?notice=disabled`);
  if (!owner) redirect(`/projects/${projectId}/permissions?notice=denied`);
  const rightId = value(form, 'right');
  if (!isUuid(projectId) || !isUuid(rightId)) redirect(`/projects/${projectId}/permissions?notice=invalid`);
  const { data: row, error } = await db.from('studio_asset_right').select('*').eq('id', rightId).maybeSingle();
  if (error || !row || String(row.project_id) !== projectId) redirect(`/projects/${projectId}/permissions?notice=failed`);
  const right = mapRight(row);
  const result = withdrawPermission(rightId, new Date(), { rights: [right], reason: 'withdrawn by owner' });
  if (!result.ok || !result.revokedAt) redirect(`/projects/${projectId}/permissions?notice=${result.code}`);
  const { error: updateError } = await db.from('studio_asset_right').update({
    state: 'withdrawn', revoked_at: result.revokedAt, revoked_by: uid, version: (right.version ?? 1) + 1
  }).eq('id', rightId);
  if (updateError) redirect(`/projects/${projectId}/permissions?notice=failed`);
  await db.from('studio_derivative').update({ review_state: 'revoked' })
    .eq('project_id', projectId).or(`parent_id.eq.${rightId},asset_hash.eq.${right.assetHash}`);
  redirect(`/projects/${projectId}/permissions?notice=withdrawn`);
}

export async function prepareDerivativeAction(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  const projectId = value(form, 'project');
  if (!featureVisible('F25', actorOf(member), process.env)) redirect(`/projects/${projectId}/permissions?notice=disabled`);
  const parentId = value(form, 'parent');
  const purpose = safeText(value(form, 'purpose'), 80);
  const channel = safeText(value(form, 'channel'), 80);
  const crop = safeText(value(form, 'crop'), 300);
  const caption = safeText(value(form, 'caption'), 1000);
  const attribution = value(form, 'attribution');
  const locationDisclosure = value(form, 'location_disclosure');
  const flags = value(form, 'flags').split(',').map((item) => item.trim()).filter(Boolean);
  if (!isUuid(projectId) || !isUuid(parentId) || !purpose || !channel) {
    redirect(`/projects/${projectId}/permissions?notice=invalid`);
  }
  const { data: parentRow, error } = await db.from('studio_asset_right').select('*')
    .eq('id', parentId).eq('project_id', projectId).maybeSingle();
  if (error || !parentRow) redirect(`/projects/${projectId}/permissions?notice=failed`);
  const { data: rightRows } = await db.from('studio_asset_right').select('*').eq('project_id', projectId).limit(100);
  const rights = ((rightRows ?? []) as Record<string, unknown>[]).map(mapRight);
  const approved = owner && form.get('approved') === 'yes';
  const prepared = prepareDerivative({
    id: String(parentRow.id), assetHash: String(parentRow.asset_hash), projectId, metadata: {}, visualFlags: flags
  }, {
    review: {
      approved, approvedBy: approved ? uid : null, crop: crop ?? '', caption: caption ?? '',
      attribution, locationDisclosure, rights, asOf: londonToday(), purpose, channel
    }
  });
  if (!prepared.ok) redirect(`/projects/${projectId}/permissions?notice=invalid`);
  const { error: insertError } = await db.from('studio_derivative').insert({
    parent_id: String(parentRow.id), asset_hash: prepared.derivative.assetHash, project_id: projectId,
    rights_version: String(parentRow.version ?? 1), metadata_stripped: true,
    review_state: prepared.derivative.reviewState === 'approved' ? 'approved' : 'review',
    review_note: JSON.stringify({
      approved_by: prepared.derivative.approvedBy, flags: prepared.flags, missing: prepared.missing,
      crop, caption, attribution, location_disclosure: locationDisclosure
    }),
    created_by: uid
  });
  if (insertError) redirect(`/projects/${projectId}/permissions?notice=${insertError.code === '23505' ? 'conflict' : 'failed'}`);
  redirect(`/projects/${projectId}/permissions?notice=derivative-saved`);
}
