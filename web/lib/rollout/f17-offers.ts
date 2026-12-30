import {
  addDays, addWorkingDays, calculateLinePence, isIsoDate, roundHalfUp, safeText, sha256, uniqueBy, vatPence
} from './shared.ts';

export interface OfferLine {
  id?: string;
  requirementId: string;
  sku?: string | null;
  description?: string | null;
  finish?: string | null;
  dimensions?: string | null;
  quantity: number;
  unit: 'unit' | 'pack' | string;
  packSize?: number | null;
  unitPricePence: number;
  discountBps?: number | null;
  vatBps?: number | null;
  vatKnown?: boolean;
  vatIncluded?: boolean;
  currency?: string | null;
  leadDays?: number | null;
  calendarBasis?: 'working' | 'calendar' | string | null;
  evidence?: string | null;
  deliveryAllocatedPence?: number | null;
}

export interface SupplierOffer {
  id: string;
  projectId: string;
  supplierRef: string;
  supplierName?: string | null;
  documentHash: string;
  revision: number;
  currency?: string | null;
  expiresOn?: string | null;
  verified?: boolean;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
  deliveryPence?: number | null;
  deliveryBasis?: 'equal' | 'quantity' | 'value' | 'none' | string | null;
  leadDays?: number | null;
  calendarBasis?: 'working' | 'calendar' | string | null;
  vatIncluded?: boolean;
  exchangeRateBps?: number | null;
  exchangeRateDate?: string | null;
  lines: OfferLine[];
  evidence?: string | null;
}

export interface OfferRequirement {
  id: string;
  projectId?: string | null;
  quantity?: number | null;
  unit?: string | null;
  finish?: string | null;
  requiredBy?: string | null;
  currency?: string | null;
  deliveryBasis?: 'equal' | 'quantity' | 'value' | 'none' | string | null;
}

export interface CompareOffersContext {
  asOf?: string;
  requirement?: OfferRequirement | null;
  offers?: SupplierOffer[];
  termsChanged?: boolean;
}

interface NormalisedLine {
  line: OfferLine;
  units: number;
  netPence: number;
  vatPence: number;
  grossPence: number;
  deliveryAllocatedPence: number;
  leadDays: number | null;
  arrivalOn: string | null;
  finishMatches: boolean | null;
}

interface OfferGap {
  code: string;
  field?: string;
  message: string;
  blocking: boolean;
}

interface ComparisonRow {
  offerId: string;
  offerRevision: number;
  supplierRef: string;
  supplierName: string | null;
  projectId: string;
  status: 'eligible' | 'incomplete' | 'expired';
  currency: string;
  netPence: number;
  vatPence: number;
  grossPence: number;
  deliveryPence: number;
  allocatedDeliveryPence: number;
  totalNetPence: number;
  totalVatPence: number;
  totalGrossPence: number;
  leadDays: number | null;
  arrivalOn: string | null;
  finish: string | null;
  finishMatches: boolean | null;
  onTime: boolean | null;
  suitabilityScore: number;
  gaps: OfferGap[];
  evidenceRefs: string[];
  isCheapest: boolean;
  manualConversion: { fromCurrency: string; toCurrency: 'GBP'; rateBps: number; rateDate: string } | null;
  expiresOn: string | null;
}

export interface CompareOffersResult {
  ok: boolean;
  code?: string;
  requirementId: string;
  asOf: string;
  comparison: ComparisonRow[];
  gaps: Array<OfferGap & { offerId?: string }>;
  cheapest: ComparisonRow | null;
  cheapestOfferIds: string[];
  duplicates: string[];
  superseded: string[];
  eligibleCount: number;
  incompleteCount: number;
  expiredCount: number;
  sourceHash?: string;
}

const clean = (value: unknown) => safeText(value, 200)?.toLowerCase() ?? '';

function leadDaysOf(line: OfferLine, offer: SupplierOffer): number | null {
  const raw = line.leadDays ?? offer.leadDays;
  return Number.isInteger(raw) && raw! >= 0 ? raw! : null;
}

function arrivalFor(asOf: string, leadDays: number | null, basis: string | null | undefined): string | null {
  if (leadDays === null || !isIsoDate(asOf)) return null;
  try {
    return basis === 'working' ? addWorkingDays(asOf, leadDays) : addDays(asOf, leadDays);
  } catch {
    return null;
  }
}

function allocateDelivery(offer: SupplierOffer, basis: string | null | undefined, lines: OfferLine[]) {
  const total = offer.deliveryPence;
  if (total === null || total === undefined) return { allocations: [] as number[], missing: true, roundingAdjustment: 0 };
  if (!Number.isSafeInteger(total) || total < 0) return { allocations: [] as number[], missing: true, roundingAdjustment: 0 };
  if (lines.length === 0) return { allocations: [], missing: false, roundingAdjustment: 0 };
  if (lines.length === 1) return { allocations: [total], missing: false, roundingAdjustment: 0 };
  if (basis === 'none') return { allocations: lines.map(() => 0), missing: false, roundingAdjustment: 0 };
  const weights = lines.map((line) => {
    if (basis === 'quantity') {
      const packSize = line.unit === 'pack' && Number.isFinite(line.packSize) && line.packSize! > 0 ? line.packSize! : 1;
      return line.quantity * packSize;
    }
    if (basis === 'value') {
      return Math.max(0, calculateLinePence({ method: 'quantity', quantity: line.quantity,
        unitPricePence: Math.max(0, Math.round(line.unitPricePence || 0)) }));
    }
    return 1;
  });
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const safeWeights = weightSum > 0 ? weights : weights.map(() => 1);
  const safeSum = safeWeights.reduce((sum, weight) => sum + weight, 0);
  const exact = safeWeights.map((weight) => (total * weight) / safeSum);
  const floors = exact.map((value) => Math.floor(value));
  let remainder = total - floors.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < order.length && remainder > 0; i += 1, remainder -= 1) floors[order[i].index] += 1;
  const sum = floors.reduce((value, item) => value + item, 0);
  return { allocations: floors, missing: false, roundingAdjustment: sum - total };
}

function convertIfNeeded(pence: number, currency: string, offer: SupplierOffer, asOf: string) {
  if (currency === 'GBP') return { pence, manual: null as ComparisonRow['manualConversion'], gap: null as OfferGap | null };
  const rateBps = offer.exchangeRateBps;
  const rateDate = offer.exchangeRateDate;
  if (Number.isSafeInteger(rateBps) && rateBps! > 0 && isIsoDate(rateDate) && rateDate! <= asOf) {
    return {
      pence: roundHalfUp((pence * rateBps!) / 10_000),
      manual: { fromCurrency: currency, toCurrency: 'GBP' as const, rateBps: rateBps!, rateDate: rateDate! },
      gap: null as OfferGap | null
    };
  }
  return {
    pence,
    manual: null as ComparisonRow['manualConversion'],
    gap: { code: 'unsupported_currency', field: 'currency', blocking: true,
      message: `Manual GBP conversion with a dated rate is required for ${currency}.` }
  };
}

function resolveOffers(offerRevisions: Array<string | SupplierOffer>, context: CompareOffersContext) {
  const pool = context.offers ?? [];
  const requested: SupplierOffer[] = [];
  for (const revision of offerRevisions) {
    if (typeof revision === 'string') {
      const found = pool.find((offer) => offer.id === revision || `${offer.id}@${offer.revision}` === revision);
      if (found) requested.push(found);
    } else if (revision && typeof revision === 'object') {
      requested.push(revision);
    }
  }
  const explicitIds = new Set(offerRevisions.filter((item): item is string => typeof item === 'string'));
  if (context.offers && offerRevisions.some((item) => typeof item === 'object')) {
    for (const offer of pool) if (explicitIds.has(offer.id)) requested.push(offer);
  }
  return requested;
}

/**
 * Compare verified supplier offers like-for-like. Never places an order; an
 * incomplete or expired offer can never be marked cheapest. Pure function.
 */
export function compareOffers(
  requirementId: string, offerRevisions: Array<string | SupplierOffer>, context: CompareOffersContext = {}
): CompareOffersResult {
  const empty = (code: string, asOf = ''): CompareOffersResult => ({
    ok: false, code, requirementId, asOf, comparison: [], gaps: [], cheapest: null,
    cheapestOfferIds: [], duplicates: [], superseded: [], eligibleCount: 0,
    incompleteCount: 0, expiredCount: 0
  });
  try {
    if (!safeText(requirementId, 120)) return empty('invalid_requirement');
    const asOf = isIsoDate(context.asOf) ? context.asOf! : null;
    if (!asOf) return empty('invalid_as_of');
    const requirement = context.requirement;
    if (requirement && requirement.id && requirement.id !== requirementId) return empty('requirement_mismatch', asOf);
    const resolved = resolveOffers(Array.isArray(offerRevisions) ? offerRevisions : [], context);
    if (resolved.length === 0) return empty('no_offers', asOf);

    const duplicates: string[] = [];
    const superseded: string[] = [];
    const uniqueByKey = uniqueBy(resolved, (offer) => `${offer.id}|${offer.documentHash}|${offer.revision}`);
    const duplicateCount = resolved.length - uniqueByKey.length;
    for (let i = 0; i < duplicateCount; i += 1) duplicates.push(`duplicate:${i + 1}`);

    const latestById = new Map<string, SupplierOffer>();
    for (const offer of uniqueByKey) {
      const prior = latestById.get(offer.id);
      if (!prior || offer.revision > prior.revision) {
        if (prior) superseded.push(prior.id);
        latestById.set(offer.id, offer);
      } else {
        superseded.push(`${offer.id}@${offer.revision}`);
      }
    }
    const offers = [...latestById.values()].sort((a, b) => a.supplierRef.localeCompare(b.supplierRef)
      || a.id.localeCompare(b.id));
    const projectIds = new Set(offers.map((offer) => offer.projectId).filter(Boolean));
    const expectedProject = requirement?.projectId ?? (projectIds.size === 1 ? [...projectIds][0] : null);

    const globalGaps: Array<OfferGap & { offerId?: string }> = [];
    const rows: ComparisonRow[] = [];

    for (const offer of offers) {
      const gaps: OfferGap[] = [];
      const evidenceRefs = [offer.evidence, offer.documentHash,
        ...offer.lines.map((line) => line.evidence)].filter((ref): ref is string => Boolean(ref && safeText(ref, 300)));
      let status: ComparisonRow['status'] = 'eligible';
      const addGap = (gap: OfferGap) => { if (!gaps.some((item) => item.code === gap.code && item.field === gap.field)) gaps.push(gap); };

      if (!safeText(offer.id, 120) || !safeText(offer.supplierRef, 120)
        || !Number.isInteger(offer.revision) || offer.revision < 1) {
        addGap({ code: 'invalid_offer', blocking: true, message: 'Offer identity and revision are required.' });
      }
      if (!expectedProject || offer.projectId !== expectedProject) {
        addGap({ code: 'project_mismatch', field: 'projectId', blocking: true,
          message: 'This offer does not belong to the same project.' });
      }
      const verified = offer.verified === true
        || (offer.verified === undefined && Boolean(safeText(offer.verifiedBy, 120) && safeText(offer.verifiedAt, 40)));
      if (!verified) {
        addGap({ code: 'unverified_offer', blocking: true, message: 'Extracted values need confirmation before comparison.' });
      }
      if (offer.expiresOn && (!isIsoDate(offer.expiresOn) || offer.expiresOn < asOf)) {
        status = 'expired';
        addGap({ code: 'expired_offer', field: 'expiresOn', blocking: true, message: 'The offer has expired.' });
      }
      if (requirement?.requiredBy && !isIsoDate(requirement.requiredBy)) {
        globalGaps.push({ code: 'invalid_required_by', blocking: false, message: 'The required-by date is not valid.' });
      }
      const delivery = allocateDelivery(offer, requirement?.deliveryBasis ?? offer.deliveryBasis, offer.lines);
      if (delivery.missing) {
        addGap({ code: 'missing_delivery', field: 'deliveryPence', blocking: true,
          message: 'Delivery cost is unknown and must be confirmed.' });
      }
      if (delivery.roundingAdjustment !== 0) {
        addGap({ code: 'delivery_rounding', field: 'deliveryPence', blocking: false,
          message: 'Shared delivery allocation did not reconcile.' });
      }

      const lineIndexes = offer.lines.map((line, index) => ({ line, index }))
        .filter(({ line }) => line.requirementId === requirementId);
      if (!lineIndexes.length) {
        addGap({ code: 'missing_requirement_line', field: 'requirementId', blocking: true,
          message: 'The offer has no line for this requirement.' });
      }

      const normalised: NormalisedLine[] = [];
      let manualConversion: ComparisonRow['manualConversion'] = null;
      for (const { line, index } of lineIndexes) {
        const currency = clean(line.currency ?? offer.currency ?? 'GBP').toUpperCase() || 'GBP';
        const quantity = line.quantity;
        const unitPrice = line.unitPricePence;
        if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isSafeInteger(unitPrice) || unitPrice < 0
          || !['unit', 'pack'].includes(line.unit)) {
          addGap({ code: 'invalid_line', field: `lines.${line.id ?? index}`, blocking: true,
            message: 'Line quantity, unit basis and unit price are required.' });
          continue;
        }
        let packSize = 1;
        if (line.unit === 'pack') {
          if (!Number.isFinite(line.packSize) || !(line.packSize! > 0)) {
            addGap({ code: 'pack_size_unknown', field: `lines.${line.id ?? index}.packSize`, blocking: true,
              message: 'Pack size must be confirmed before comparing packs with units.' });
            continue;
          }
          packSize = line.packSize!;
        }
        const units = quantity * packSize;
        let base = calculateLinePence({ method: 'quantity', quantity, unitPricePence: unitPrice });
        if (currency !== 'GBP') {
          const convertedBase = convertIfNeeded(base, currency, offer, asOf);
          if (convertedBase.gap) addGap(convertedBase.gap);
          if (convertedBase.manual) manualConversion = convertedBase.manual;
          base = convertedBase.pence;
        }
        const discountBps = Number.isInteger(line.discountBps) && line.discountBps! >= 0 && line.discountBps! <= 10_000
          ? line.discountBps! : 0;
        const discount = roundHalfUp((base * discountBps) / 10_000);
        let afterDiscount = Math.max(0, base - discount);
        const requiredQuantity = Number.isFinite(requirement?.quantity) && requirement!.quantity! > 0
          ? requirement!.quantity! : null;
        if (requiredQuantity !== null && Math.abs(units - requiredQuantity) > 1e-9) {
          afterDiscount = roundHalfUp((afterDiscount * requiredQuantity) / units);
        }
        const vatBpsValid = Number.isInteger(line.vatBps) && line.vatBps! >= 0 && line.vatBps! <= 10_000;
        const vatKnown = line.vatKnown !== false && vatBpsValid;
        if (!vatKnown) {
          addGap({ code: 'unknown_vat', field: `lines.${line.id ?? index}.vatBps`, blocking: true,
            message: 'VAT basis is unknown and must be confirmed.' });
        }
        const vatBps = vatKnown ? line.vatBps! : 0;
        const vatIncluded = line.vatIncluded !== undefined ? line.vatIncluded === true : offer.vatIncluded === true;
        let netPence: number; let vatAmount: number; let grossPence: number;
        if (vatIncluded) {
          grossPence = afterDiscount;
          netPence = Math.round((grossPence * 10_000) / (10_000 + vatBps));
          vatAmount = grossPence - netPence;
        } else {
          netPence = afterDiscount;
          vatAmount = vatPence(netPence, vatBps);
          grossPence = netPence + vatAmount;
        }
        const leadDays = leadDaysOf(line, offer);
        if (leadDays === null) {
          addGap({ code: 'missing_lead_time', field: `lines.${line.id ?? index}.leadDays`, blocking: false,
            message: 'Lead time is unknown.' });
        }
        const basis = line.calendarBasis ?? offer.calendarBasis ?? 'calendar';
        const arrivalOn = arrivalFor(asOf, leadDays, basis);
        const reqFinish = clean(requirement?.finish);
        const finishMatches = reqFinish ? clean(line.finish) === reqFinish : null;
        normalised.push({
          line, units, netPence, vatPence: vatAmount, grossPence, deliveryAllocatedPence: 0,
          leadDays, arrivalOn, finishMatches
        });
        if (currency !== 'GBP' && manualConversion) {
          evidenceRefs.push(`currency:${currency}:${manualConversion.rateBps}:${manualConversion.rateDate}`);
        }
      }

      // Allocate shared delivery once across all lines, then take this requirement's shares.
      const allocations = delivery.allocations;
      for (const item of normalised) {
        const originalIndex = offer.lines.indexOf(item.line);
        item.deliveryAllocatedPence = allocations[originalIndex] ?? 0;
      }
      const allocatedDelivery = normalised.reduce((sum, item) => sum + item.deliveryAllocatedPence, 0);
      const allocatedNet = normalised.reduce((sum, item) => sum + item.netPence, 0);
      const allocatedVat = normalised.reduce((sum, item) => sum + item.vatPence, 0);
      const allocatedGross = normalised.reduce((sum, item) => sum + item.grossPence, 0)
        + (delivery.missing ? 0 : allocatedDelivery);
      const totalNet = allocatedNet + (delivery.missing ? 0 : allocatedDelivery);
      const totalVat = allocatedVat;
      const totalGross = allocatedGross;
      if (normalised.length > 1) {
        addGap({ code: 'multiple_requirement_lines', blocking: false,
          message: 'Several lines match this requirement; totals are aggregated.' });
      }
      const leadValues = normalised.map((item) => item.leadDays).filter((value): value is number => value !== null);
      const leadDays = leadValues.length ? Math.max(...leadValues) : leadDaysOf(offer.lines[0] ?? ({} as OfferLine), offer);
      const arrivalOn = normalised.map((item) => item.arrivalOn).filter((value): value is string => Boolean(value)).sort().pop()
        ?? arrivalFor(asOf, leadDays, offer.calendarBasis ?? 'calendar');
      const finishMatchesList = normalised.map((item) => item.finishMatches).filter((value): value is boolean => value !== null);
      const finishMatches = finishMatchesList.length ? finishMatchesList.every(Boolean) : null;
      const onTime = requirement?.requiredBy && arrivalOn && isIsoDate(requirement.requiredBy)
        ? arrivalOn <= requirement.requiredBy : null;
      if (finishMatches === false) {
        addGap({ code: 'finish_mismatch', field: 'finish', blocking: false,
          message: 'Finish differs from the requested finish.' });
      }
      if (onTime === false) {
        addGap({ code: 'arrives_after_required', field: 'requiredBy', blocking: false,
          message: 'Estimated arrival is after the required date.' });
      }

      const blocking = gaps.some((gap) => gap.blocking);
      if (status !== 'expired') status = blocking || normalised.length === 0 ? 'incomplete' : 'eligible';
      const score = (status === 'eligible' ? 100 : status === 'incomplete' ? 40 : 0)
        + (finishMatches === true ? 10 : 0) + (onTime === true ? 10 : 0)
        - Math.max(0, leadDays ?? 30) * 0.1;

      const row: ComparisonRow = {
        offerId: offer.id, offerRevision: offer.revision,
        supplierRef: offer.supplierRef, supplierName: safeText(offer.supplierName, 160),
        projectId: offer.projectId, status,
        currency: clean(offer.currency ?? 'GBP').toUpperCase() || 'GBP',
        netPence: allocatedNet, vatPence: allocatedVat, grossPence: allocatedGross,
        deliveryPence: offer.deliveryPence ?? 0, allocatedDeliveryPence: allocatedDelivery,
        totalNetPence: totalNet, totalVatPence: totalVat, totalGrossPence: totalGross,
        leadDays, arrivalOn,
        finish: safeText(normalised[0]?.line.finish, 160),
        finishMatches, onTime, suitabilityScore: Math.round(score * 10) / 10,
        gaps: [...gaps], evidenceRefs: uniqueBy(evidenceRefs, (value) => value),
        isCheapest: false, manualConversion, expiresOn: offer.expiresOn ?? null
      };
      rows.push(row);
      for (const gap of gaps) if (gap.blocking) globalGaps.push({ ...gap, offerId: offer.id });
    }

    const eligible = rows.filter((row) => row.status === 'eligible');
    const minGross = eligible.reduce<number | null>((min, row) => min === null || row.totalGrossPence < min
      ? row.totalGrossPence : min, null);
    if (minGross !== null) {
      for (const row of rows) if (row.status === 'eligible' && row.totalGrossPence === minGross) row.isCheapest = true;
    }
    const sorted = [...rows].sort((a, b) => {
      const rank = (row: ComparisonRow) => row.status === 'eligible' ? 0 : row.status === 'incomplete' ? 1 : 2;
      return rank(a) - rank(b)
        || (a.status === 'eligible' ? a.totalGrossPence - b.totalGrossPence : 0)
        || (a.arrivalOn ?? '9999').localeCompare(b.arrivalOn ?? '9999')
        || a.supplierRef.localeCompare(b.supplierRef) || a.offerId.localeCompare(b.offerId);
    });
    const cheapest = sorted.find((row) => row.isCheapest) ?? null;
    return {
      ok: true, requirementId, asOf, comparison: sorted, gaps: globalGaps,
      cheapest, cheapestOfferIds: sorted.filter((row) => row.isCheapest).map((row) => row.offerId),
      duplicates, superseded,
      eligibleCount: eligible.length,
      incompleteCount: rows.filter((row) => row.status === 'incomplete').length,
      expiredCount: rows.filter((row) => row.status === 'expired').length,
      sourceHash: sha256({ requirementId, asOf, requirement, offers })
    };
  } catch {
    return empty('invalid_input');
  }
}

export function selectOffer(requirementId: string, offerId: string, context: CompareOffersContext = {}) {
  try {
    const comparison = compareOffers(requirementId, [offerId], context);
    if (!comparison.ok) return { ok: false as const, code: comparison.code };
    const row = comparison.comparison.find((item) => item.offerId === offerId);
    if (!row) return { ok: false as const, code: 'offer_not_found' };
    if (row.status !== 'eligible') {
      return { ok: false as const, code: row.status === 'expired' ? 'offer_expired' : 'offer_incomplete', gaps: row.gaps };
    }
    return {
      ok: true as const, placesOrder: false as const, requiresApproval: true as const,
      freshApprovalRequired: context.termsChanged === true,
      proposedSourcingItem: {
        requirementId, offerId: row.offerId, offerRevision: row.offerRevision,
        supplierRef: row.supplierRef, supplierName: row.supplierName,
        netPence: row.totalNetPence, vatPence: row.totalVatPence, grossPence: row.totalGrossPence,
        leadDays: row.leadDays, arrivalOn: row.arrivalOn, evidenceRefs: row.evidenceRefs
      }
    };
  } catch {
    return { ok: false as const, code: 'invalid_input' };
  }
}
