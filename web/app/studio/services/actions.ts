'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { featureVisible } from '../../../lib/rollout/flags';
import { isIsoDate, isUuid, safeText, wholeNumber } from '../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

export async function createServicePolicy(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  if (!featureVisible('F10', actorOf(member), process.env)) redirect('/studio/services?notice=disabled');
  if (!owner) redirect('/studio/services?notice=denied');
  const service = safeText(value(form, 'service'), 80);
  const revision = wholeNumber(Number(value(form, 'revision')), 1, 100000);
  const effectiveFrom = value(form, 'effective_from');
  const effectiveTo = value(form, 'effective_to') || null;
  const vatBps = wholeNumber(Number(value(form, 'vat_bps')), 0, 10000);
  const taxTreatment = value(form, 'tax_treatment');
  const minimumRaw = value(form, 'minimum_fee_pence');
  const minimumFeePence = minimumRaw ? wholeNumber(Number(minimumRaw), 0, 1_000_000_000) : null;
  const minimumGroups = value(form, 'minimum_groups').split(',').map((item) => item.trim()).filter(Boolean);
  if (!service || revision === null || !isIsoDate(effectiveFrom)
    || (effectiveTo !== null && (!isIsoDate(effectiveTo) || effectiveTo < effectiveFrom))
    || vatBps === null || !['standard', 'exempt', 'zero', 'unknown'].includes(taxTreatment)
    || (minimumRaw && minimumFeePence === null)) {
    redirect('/studio/services?notice=invalid');
  }
  const { error } = await db.from('studio_service_policy').insert({
    service, revision, effective_from: effectiveFrom, effective_to: effectiveTo,
    vat_bps: vatBps, tax_treatment: taxTreatment, minimum_fee_pence: minimumFeePence,
    minimum_groups: minimumGroups, rules: {}, approved_by: uid, created_by: uid
  });
  if (error) redirect(`/studio/services?notice=${error.code === '23505' ? 'conflict' : 'failed'}`);
  redirect('/studio/services?notice=saved');
}

export async function addRateLine(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  if (!featureVisible('F10', actorOf(member), process.env)) redirect('/studio/services?notice=disabled');
  if (!owner) redirect('/studio/services?notice=denied');
  const policyId = value(form, 'policy_id');
  const code = safeText(value(form, 'code'), 80);
  const label = safeText(value(form, 'label'), 160);
  const unit = safeText(value(form, 'unit'), 40);
  const method = value(form, 'method');
  const priceRaw = value(form, 'price_pence');
  const hourlyRaw = value(form, 'hourly_rate_pence');
  const vatRaw = value(form, 'vat_bps');
  const pricePence = priceRaw ? wholeNumber(Number(priceRaw), 0, 100_000_000) : null;
  const hourlyRatePence = hourlyRaw ? wholeNumber(Number(hourlyRaw), 0, 100_000_000) : null;
  const vatBps = vatRaw ? wholeNumber(Number(vatRaw), 0, 10000) : null;
  const minimumGroup = safeText(value(form, 'minimum_group'), 80);
  const sortOrder = wholeNumber(Number(value(form, 'sort_order') || '0'), -100000, 100000);
  if (!isUuid(policyId) || !code || !label || !['fixed', 'quantity', 'minutes'].includes(method)
    || (priceRaw && pricePence === null) || (hourlyRaw && hourlyRatePence === null)
    || (vatRaw && vatBps === null) || sortOrder === null
    || (method === 'minutes' && hourlyRatePence === null) || (method !== 'minutes' && pricePence === null)) {
    redirect('/studio/services?notice=invalid');
  }
  const { error } = await db.from('studio_rate_line').insert({
    policy_id: policyId, code, label, unit, method, price_pence: pricePence,
    hourly_rate_pence: hourlyRatePence, vat_bps: vatBps, minimum_group: minimumGroup, sort_order: sortOrder
  });
  if (error) redirect(`/studio/services?notice=${error.code === '23505' ? 'conflict' : 'failed'}`);
  redirect('/studio/services?notice=rate-saved');
}
