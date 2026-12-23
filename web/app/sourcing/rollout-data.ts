import type { sessionClient } from '../../lib/supabase';
import { compareOffers, type OfferRequirement, type SupplierOffer } from '../../lib/rollout/f17-offers.ts';
import { assessSupply, type ProcurementWatchRow, type SupplyItem, type SupplySubstitution } from '../../lib/rollout/f19-procurement.ts';
import { anyUnhealthy, readRows } from '../../lib/rollout/reads.ts';
import { londonToday } from '../../lib/rollout/shared.ts';

type Db = Awaited<ReturnType<typeof sessionClient>>;

function leadDaysFromText(value: unknown): number | null {
  const match = String(value ?? '').match(/\d+/);
  if (!match) return null;
  const number = Number(match[0]);
  if (!Number.isFinite(number)) return null;
  return /week/i.test(String(value)) ? number * 7 : number;
}

export async function loadOffersData(db: Db, today = londonToday(), requirementId?: string) {
  const [projectsResult, itemsResult, offersResult, linesResult] = await Promise.all([
    db.from('studio_projects').select('id,title').order('title').limit(300),
    db.from('studio_sourcing_items')
      .select('id,project_id,room,title,status,quantity,finish,needed_on,price_pence,terms_revision,voided_at,order_ref,expected_on,committed_on,delivery_confirmed_on,supplier,lead_time')
      .order('created_at', { ascending: false }).limit(300),
    db.from('studio_supplier_offer')
      .select('id,project_id,supplier_ref,supplier_name,document_hash,revision,currency,expires_on,status,verified_by,verified_at,delivery_pence,shared_delivery_basis,lead_days,calendar_basis,vat_included')
      .order('created_at', { ascending: false }).limit(200),
    db.from('studio_offer_line')
      .select('id,offer_id,requirement_id,sku,description,finish,dimensions,quantity,unit,pack_size,unit_price_pence,discount_bps,vat_bps,vat_known,vat_included,lead_days,calendar_basis,delivery_alloc_pence,evidence')
      .limit(1000)
  ]);
  const projectsRead = readRows<any>(projectsResult, 300);
  const itemsRead = readRows<any>(itemsResult, 300);
  const offersRead = readRows<any>(offersResult, 200);
  const linesRead = readRows<any>(linesResult, 1000);
  const items = itemsRead.rows.filter((row: any) => !row.voided_at);
  const linesByOffer = new Map<string, any[]>();
  for (const line of linesRead.rows) {
    const list = linesByOffer.get(line.offer_id) ?? [];
    list.push(line);
    linesByOffer.set(line.offer_id, list);
  }
  const offers: SupplierOffer[] = offersRead.rows.map((row: any) => ({
    id: row.id, projectId: row.project_id, supplierRef: row.supplier_ref,
    supplierName: row.supplier_name, documentHash: row.document_hash, revision: row.revision,
    currency: row.currency, expiresOn: row.expires_on, verified: row.status === 'verified',
    verifiedBy: row.verified_by, verifiedAt: row.verified_at, deliveryPence: row.delivery_pence,
    deliveryBasis: row.shared_delivery_basis, leadDays: row.lead_days,
    calendarBasis: row.calendar_basis, vatIncluded: row.vat_included ?? false,
    lines: (linesByOffer.get(row.id) ?? []).map((line: any) => ({
      id: line.id, requirementId: line.requirement_id ?? requirementId ?? '',
      sku: line.sku, description: line.description, finish: line.finish,
      dimensions: line.dimensions, quantity: Number(line.quantity), unit: line.unit ?? 'unit',
      packSize: line.pack_size === null || line.pack_size === undefined ? null : Number(line.pack_size),
      unitPricePence: line.unit_price_pence, discountBps: line.discount_bps,
      vatBps: line.vat_bps, vatKnown: line.vat_known, vatIncluded: line.vat_included,
      leadDays: line.lead_days, calendarBasis: line.calendar_basis,
      deliveryAllocatedPence: line.delivery_alloc_pence, evidence: line.evidence?.ref ?? null
    }))
  }));
  const selectedItem = items.find((row: any) => row.id === requirementId) ?? items[0] ?? null;
  const requirement: OfferRequirement | null = selectedItem ? {
    id: selectedItem.id, projectId: selectedItem.project_id, quantity: selectedItem.quantity ?? 1,
    unit: 'unit', finish: selectedItem.finish, requiredBy: selectedItem.needed_on, currency: 'GBP'
  } : null;
  const projectOffers = requirement
    ? offers.filter((offer) => offer.projectId === requirement.projectId)
    : [];
  const unavailable = projectsRead.unavailable || itemsRead.unavailable || offersRead.unavailable || linesRead.unavailable;
  const incomplete = unavailable || anyUnhealthy(projectsRead, itemsRead, offersRead, linesRead);
  const comparison = !unavailable && requirement && projectOffers.length
    ? compareOffers(requirement.id, projectOffers, { asOf: today, requirement, offers: projectOffers })
    : null;
  return {
    projects: projectsRead.rows, items, offers, requirement, selectedItem, comparison,
    unavailable, incomplete
  };
}

export async function loadSupplyData(db: Db, today = londonToday(), itemId?: string) {
  const [itemsResult, watchesResult, substitutionsResult] = await Promise.all([
    db.from('studio_sourcing_items')
      .select('id,project_id,room,title,status,quantity,price_pence,terms_revision,voided_at,order_ref,needed_on,expected_on,delivery_confirmed_on,committed_on,supplier,lead_time')
      .order('needed_on', { ascending: true }).limit(300),
    db.from('studio_procurement_watch')
      .select('id,item_id,terms_revision,risk_kind,trigger_on,evidence_ref,last_contact,state')
      .order('updated_at', { ascending: false }).limit(500),
    db.from('studio_sourcing_substitutions')
      .select('id,original_item,replacement_item,replacement_revision,reason')
      .limit(200)
  ]);
  const itemsRead = readRows<any>(itemsResult, 300);
  const watchesRead = readRows<any>(watchesResult, 500);
  const substitutionsRead = readRows<any>(substitutionsResult, 200);
  const items: SupplyItem[] = itemsRead.rows.filter((row: any) => !row.voided_at).map((row: any) => ({
    id: row.id, projectId: row.project_id, termsRevision: row.terms_revision ?? 1,
    title: row.title, room: row.room, status: row.status, supplierName: row.supplier,
    neededOn: row.needed_on, expectedOn: row.expected_on, orderRef: row.order_ref,
    committedOn: row.committed_on, deliveryConfirmed: Boolean(row.delivery_confirmed_on),
    deliveryConfirmedOn: row.delivery_confirmed_on,
    expectedDateConfirmed: Boolean(row.delivery_confirmed_on),
    leadDays: leadDaysFromText(row.lead_time), pricePence: row.price_pence,
    quantity: row.quantity ?? 1,
    costExposurePence: row.price_pence ? row.price_pence * (row.quantity ?? 1) : null,
    evidenceRef: `sourcing:${row.id}`
  }));
  const watches: ProcurementWatchRow[] = watchesRead.rows.map((row: any) => ({
    id: row.id, itemId: row.item_id, termsRevision: row.terms_revision,
    riskKind: row.risk_kind, triggerOn: row.trigger_on, evidenceRef: row.evidence_ref,
    lastContact: row.last_contact, state: row.state
  }));
  const substitutions: SupplySubstitution[] = substitutionsRead.rows.map((row: any) => ({
    id: row.id, originalItem: row.original_item, replacementItem: row.replacement_item,
    replacementTermsRevision: row.replacement_revision, approved: true, reason: row.reason
  }));
  const unavailable = itemsRead.unavailable || watchesRead.unavailable || substitutionsRead.unavailable;
  const incomplete = unavailable || anyUnhealthy(itemsRead, watchesRead, substitutionsRead);
  const selected = items.find((item) => item.id === itemId)
    ?? items.find((item) => ['ordered', 'approved'].includes(String(item.status ?? '').toLowerCase()))
    ?? items[0] ?? null;
  const assessment = !unavailable && selected
    ? assessSupply(selected.id, selected.termsRevision, today, {
      item: selected, existing: watches, substitutions
    })
    : null;
  return { items, watches, substitutions, selected, assessment, unavailable, incomplete };
}
