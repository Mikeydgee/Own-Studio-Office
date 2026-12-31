'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { selectOffer } from '../../lib/rollout/f17-offers';
import { assessSupply } from '../../lib/rollout/f19-procurement';
import { isIsoDate, londonToday, sha256 } from '../../lib/rollout/shared';
import { loadOffersData, loadSupplyData } from './rollout-data';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const, enabled: true, aal: member.aal ?? null };
}

function money(raw: string): number | null {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export async function addSupplierOffer(form: FormData) {
  const member = await requireMember();
  if (!featureVisible('F17', actorOf(member), process.env)) redirect('/sourcing?view=offers&notice=denied');
  const project = value(form, 'project');
  const supplierRef = value(form, 'supplier_ref');
  const supplierName = value(form, 'supplier_name');
  const documentHash = value(form, 'document_hash') || sha256({ project, supplierRef, at: Date.now() });
  const expiresOn = value(form, 'expires_on');
  const delivery = value(form, 'delivery') ? money(value(form, 'delivery')) : 0;
  const leadDays = value(form, 'lead_days') ? Number(value(form, 'lead_days')) : null;
  const calendarBasis = value(form, 'calendar_basis') || 'calendar';
  const vatIncluded = value(form, 'vat_included') === '1';
  const status = value(form, 'status') === 'verified' ? 'verified' : 'draft';
  const requirement = value(form, 'requirement');
  const sku = value(form, 'sku');
  const description = value(form, 'description');
  const finish = value(form, 'finish');
  const quantity = Number(value(form, 'quantity') || '1');
  const unit = value(form, 'unit') || 'unit';
  const unitBasis = value(form, 'unit_basis') || 'unit';
  const packSize = value(form, 'pack_size') ? Number(value(form, 'pack_size')) : null;
  const unitPrice = money(value(form, 'unit_price'));
  const vatBps = value(form, 'vat_bps') ? Number(value(form, 'vat_bps')) : 2000;
  const vatKnown = value(form, 'vat_known') === '1';
  const lineLeadDays = value(form, 'line_lead_days') ? Number(value(form, 'line_lead_days')) : leadDays;

  if (!project || !supplierRef || !requirement || unitPrice === null || delivery === null
    || !Number.isFinite(quantity) || quantity <= 0 || !Number.isInteger(vatBps)
    || (expiresOn && !isIsoDate(expiresOn)) || (leadDays !== null && (!Number.isInteger(leadDays) || leadDays < 0))
    || (packSize !== null && (!Number.isFinite(packSize) || packSize <= 0))) {
    redirect(`/sourcing?view=offers&requirement=${requirement}&notice=invalid`);
  }
  const { data: offer, error: offerError } = await member.db.from('studio_supplier_offer').insert({
    project_id: project, supplier_ref: supplierRef, supplier_name: supplierName || null,
    document_hash: documentHash, revision: 1, currency: 'GBP', expires_on: expiresOn || null,
    vat_included: vatIncluded, delivery_pence: delivery, shared_delivery_basis: 'equal',
    lead_days: leadDays, calendar_basis: calendarBasis, status,
    verified_by: status === 'verified' ? member.uid : null,
    verified_at: status === 'verified' ? new Date().toISOString() : null
  }).select('id').single();
  if (offerError || !offer?.id) redirect(`/sourcing?view=offers&requirement=${requirement}&notice=failed`);
  const { error: lineError } = await member.db.from('studio_offer_line').insert({
    offer_id: offer.id, requirement_id: requirement, sku: sku || null,
    description: description || null, finish: finish || null, quantity,
    unit, unit_basis: unitBasis, pack_size: packSize, unit_price_pence: unitPrice,
    discount_bps: 0, vat_bps: vatBps, vat_known: vatKnown, vat_included: vatIncluded,
    delivery_alloc_pence: 0, lead_days: lineLeadDays, calendar_basis: calendarBasis,
    evidence: { ref: `offer:${offer.id}` },
    verified_by: status === 'verified' ? member.uid : null,
    verified_at: status === 'verified' ? new Date().toISOString() : null
  });
  if (lineError) redirect(`/sourcing?view=offers&requirement=${requirement}&notice=failed`);
  revalidatePath('/sourcing');
  redirect(`/sourcing?view=offers&requirement=${requirement}&notice=offer-saved`);
}

export async function selectSupplierOffer(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F17', actorOf(member), process.env)) {
    redirect('/sourcing?view=offers&notice=denied');
  }
  const requirement = value(form, 'requirement');
  const offer = value(form, 'offer');
  const today = londonToday();
  const data = await loadOffersData(member.db, today, requirement);
  if (!data.requirement) redirect('/sourcing?view=offers&notice=invalid');
  const projectOffers = data.offers.filter((row) => row.projectId === data.requirement!.projectId);
  const selected = selectOffer(requirement, offer, {
    asOf: today, requirement: data.requirement, offers: projectOffers
  });
  if (!selected.ok) redirect(`/sourcing?view=offers&requirement=${requirement}&notice=invalid`);
  redirect(`/sourcing?view=offers&requirement=${requirement}&notice=selected`);
}

export async function runSupplyAssessment(form: FormData) {
  const member = await requireMember();
  if (!featureVisible('F19', actorOf(member), process.env)) redirect('/sourcing?view=risks&notice=denied');
  const itemId = value(form, 'item');
  const today = londonToday();
  const data = await loadSupplyData(member.db, today, itemId);
  if (!data.selected || !data.assessment?.ok) redirect(`/sourcing?view=risks&item=${itemId}&notice=invalid`);
  const assessment = data.assessment;
  const existingOpen = data.watches.filter((row) => row.itemId === itemId
    && row.termsRevision === data.selected!.termsRevision && row.state === 'open');
  const byKind = new Map(existingOpen.map((row) => [row.riskKind, row]));
  for (const risk of assessment.risks) {
    const existing = byKind.get(risk.riskKind);
    if (existing?.id) {
      await member.db.from('studio_procurement_watch').update({
        trigger_on: risk.triggerOn, evidence_ref: risk.evidenceRef, last_contact: risk.lastContact,
        affected_work: assessment.affectedWork, cost_exposure_pence: assessment.costExposurePence
      }).eq('id', existing.id);
    } else {
      await member.db.from('studio_procurement_watch').insert({
        item_id: itemId, terms_revision: data.selected.termsRevision, risk_kind: risk.riskKind,
        trigger_on: risk.triggerOn, evidence_ref: risk.evidenceRef, last_contact: risk.lastContact,
        state: 'open', affected_work: assessment.affectedWork,
        cost_exposure_pence: assessment.costExposurePence
      });
    }
  }
  for (const resolved of assessment.resolved) {
    if (resolved.id) await member.db.from('studio_procurement_watch').update({ state: 'resolved' }).eq('id', resolved.id);
  }
  revalidatePath('/sourcing');
  redirect(`/sourcing?view=risks&item=${itemId}&notice=assessed`);
}

export async function authoriseSupplierChaser(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F19', actorOf(member), process.env)) {
    redirect('/sourcing?view=risks&notice=denied');
  }
  const itemId = value(form, 'item');
  const today = londonToday();
  const data = await loadSupplyData(member.db, today, itemId);
  if (!data.assessment?.ok || data.assessment.chaser.suppressed) {
    redirect(`/sourcing?view=risks&item=${itemId}&notice=invalid`);
  }
  redirect(`/sourcing?view=risks&item=${itemId}&notice=chaser-approved`);
}
