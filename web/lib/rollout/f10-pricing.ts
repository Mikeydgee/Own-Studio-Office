import {
  calculateLinePence, isIsoDate, safeText, sha256, vatPence, wholeNumber
} from './shared.ts';

export type PriceMethod = 'fixed' | 'quantity' | 'minutes';
export type VatTreatment = 'standard' | 'exempt' | 'zero' | 'unknown';

export interface RateLine {
  code: string;
  label?: string;
  method?: PriceMethod;
  unit?: string;
  pricePence?: number;
  unitPricePence?: number;
  hourlyRatePence?: number;
  vatBps?: number | null;
  vatTreatment?: VatTreatment | string | null;
  minimumGroup?: string | null;
  internalCostPence?: number | null;
}

export interface ServicePolicyRevision {
  id?: string;
  service?: string;
  revision?: number | string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  vatBps?: number | null;
  vatTreatment?: VatTreatment | string | null;
  rules?: { rates?: RateLine[]; [key: string]: unknown };
  rateLines?: RateLine[];
  minimumGroups?: Record<string, number>;
  minimumFeePence?: number | null;
  approvedBy?: string | null;
  published?: boolean | null;
  active?: boolean | null;
  currency?: string;
  [key: string]: unknown;
}

export interface PriceLineInput {
  code: string;
  label?: string;
  description?: string;
  method?: PriceMethod;
  quantity?: number | string;
  minutes?: number | string;
  unitPricePence?: number;
  hourlyRatePence?: number;
  fixedPence?: number;
  pricePence?: number;
  vatBps?: number | null;
  vatTreatment?: VatTreatment | string | null;
  minimumGroup?: string | null;
  internalCostPence?: number | null;
  exception?: boolean;
  exceptionReason?: string | null;
  sourceRef?: string | null;
}

export interface PriceTraceLine {
  code: string;
  label: string;
  method: PriceMethod;
  quantity: number | string;
  minutes: number | null;
  unitPricePence: number | null;
  hourlyRatePence: number | null;
  linePence: number;
  minimumAdjustmentPence: number;
  netPence: number;
  vatBps: number;
  vatPence: number;
  grossPence: number;
  minimumGroup: string | null;
  exception: boolean;
  exceptionReason: string | null;
  internalCostPence: number | null;
  sourceRef: string | null;
  kind: 'line' | 'minimum';
}

export interface PriceScopeResult {
  ok: boolean;
  blocked: string[];
  trace: PriceTraceLine[];
  netPence: number;
  vatPence: number;
  grossPence: number;
  currency: 'GBP';
  policyRevision: string | number | null;
  policyId: string | null;
  service: string | null;
  asOf: string;
  snapshotHash: string;
  vatTreatment: VatTreatment;
}

export interface PriceScopeContext {
  exception?: { reason?: string | null } | null;
  acceptedSnapshot?: ServicePolicyRevision | null;
  requireApproved?: boolean;
}

function policyRates(policy: ServicePolicyRevision): RateLine[] {
  const fromRules = policy.rules && Array.isArray(policy.rules.rates) ? policy.rules.rates : [];
  const direct = Array.isArray(policy.rateLines) ? policy.rateLines : [];
  return [...direct, ...fromRules].filter((rate): rate is RateLine => Boolean(rate && typeof rate === 'object' && typeof rate.code === 'string'));
}

function validBps(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10_000 ? value : null;
}

function resolveVat(
  line: PriceLineInput, rate: RateLine | undefined, policy: ServicePolicyRevision
): { bps: number | null; treatment: VatTreatment; blocked?: string } {
  const bpsCandidate = line.vatBps ?? rate?.vatBps ?? policy.vatBps;
  const treatmentRaw = String(line.vatTreatment ?? rate?.vatTreatment ?? policy.vatTreatment ?? (bpsCandidate === 0 ? 'exempt' : 'standard'));
  const treatment: VatTreatment = ['standard', 'exempt', 'zero', 'unknown'].includes(treatmentRaw) ? treatmentRaw as VatTreatment : 'unknown';
  if (treatment === 'unknown' || treatmentRaw === 'unknown') return { bps: 0, treatment: 'unknown', blocked: 'vat_unknown' };
  if (treatment === 'exempt' || treatment === 'zero') return { bps: 0, treatment };
  const candidate = line.vatBps ?? rate?.vatBps ?? policy.vatBps;
  if (candidate === null || candidate === undefined) return { bps: 0, treatment: 'unknown', blocked: 'vat_unknown' };
  const bps = validBps(candidate);
  if (bps === null) return { bps: 0, treatment: 'unknown', blocked: 'vat_unknown' };
  return { bps, treatment: 'standard' };
}

/** Deterministic, audited pricing in pence. */
export function priceScope(
  lines: PriceLineInput[],
  policyRevision: ServicePolicyRevision | null | undefined,
  asOf: string,
  context: PriceScopeContext = {}
): PriceScopeResult {
  const blocked: string[] = [];
  const empty = (reason: string | string[]): PriceScopeResult => ({
    ok: false, blocked: [...new Set([...(Array.isArray(reason) ? reason : [reason]), ...blocked])], trace: [],
    netPence: 0, vatPence: 0, grossPence: 0, currency: 'GBP',
    policyRevision: policyRevision?.revision ?? null, policyId: policyRevision?.id ?? null,
    service: policyRevision?.service ?? null, asOf: isIsoDate(asOf) ? asOf : '',
    snapshotHash: sha256({ lines, policyRevision, asOf, blocked }), vatTreatment: 'unknown'
  });
  if (!policyRevision || typeof policyRevision !== 'object') return empty('policy_missing');
  if (!isIsoDate(asOf)) return empty('as_of_invalid');
  if (!Array.isArray(lines)) return empty('lines_invalid');
  if (context.requireApproved && !policyRevision.approvedBy) blocked.push('policy_not_approved');
  if (policyRevision.published === false || policyRevision.active === false) blocked.push('policy_not_active');
  if (policyRevision.approvedBy === null) blocked.push('policy_not_approved');
  if (!policyRevision.revision) blocked.push('policy_revision_missing');
  if (policyRevision.currency && policyRevision.currency !== 'GBP') blocked.push('currency_not_supported');
  const effectiveFrom = policyRevision.effectiveFrom;
  const effectiveTo = policyRevision.effectiveTo;
  if (!effectiveFrom) blocked.push('policy_effective_from_missing');
  else if (!isIsoDate(effectiveFrom)) blocked.push('policy_effective_range_invalid');
  if (effectiveTo !== undefined && effectiveTo !== null) {
    if (!isIsoDate(effectiveTo)) blocked.push('policy_effective_range_invalid');
    else if (effectiveTo < (effectiveFrom ?? '')) blocked.push('policy_effective_range_invalid');
  }
  if (isIsoDate(effectiveFrom) && asOf < effectiveFrom) blocked.push('policy_not_effective_yet');
  if (isIsoDate(effectiveTo) && asOf > effectiveTo) blocked.push('policy_expired');
  if (policyRevision.vatTreatment === 'unknown') blocked.push('vat_unknown');
  if (policyRevision.vatTreatment !== undefined && policyRevision.vatTreatment !== null
    && !['standard', 'exempt', 'zero', 'unknown'].includes(String(policyRevision.vatTreatment))) blocked.push('vat_unknown');
  if (!Array.isArray(lines) || lines.length === 0) blocked.push('lines_empty');
  if (context.exception && !safeText(context.exception.reason, 300)) blocked.push('exception_reason_required');
  if (blocked.length) return empty(blocked);

  const rates = policyRates(policyRevision);
  const rateByCode = new Map(rates.map((rate) => [rate.code, rate]));
  const minimumGroups = policyRevision.minimumGroups ?? {};
  const trace: PriceTraceLine[] = [];
  let net = 0;
  let vat = 0;
  const working: Array<{ line: PriceLineInput; trace: PriceTraceLine; rate: RateLine | undefined }> = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const code = safeText(line?.code, 80);
    if (!line || !code) { blocked.push(`line_invalid:${index}`); continue; }
    const rate = rateByCode.get(code);
    const methodRaw = line.method ?? rate?.method ?? (line.hourlyRatePence !== undefined || rate?.hourlyRatePence !== undefined || line.minutes !== undefined ? 'minutes' : (line.unitPricePence !== undefined || line.quantity !== undefined || rate?.unitPricePence !== undefined || rate?.pricePence !== undefined) ? 'quantity' : 'fixed');
    const method: PriceMethod = ['fixed', 'quantity', 'minutes'].includes(methodRaw) ? methodRaw as PriceMethod : 'fixed';
    const vat = resolveVat(line, rate, policyRevision);
    if (vat.blocked) { blocked.push(`${vat.blocked}:${code}`); continue; }
    const quantity = method === 'quantity' ? (line.quantity ?? 1) : 1;
    const minutes = method === 'minutes' ? (line.minutes ?? 0) : null;
    const unitPricePence = method === 'quantity' ? (line.unitPricePence ?? line.pricePence ?? rate?.unitPricePence ?? rate?.pricePence) : undefined;
    const hourlyRatePence = method === 'minutes' ? (line.hourlyRatePence ?? rate?.hourlyRatePence ?? rate?.pricePence) : undefined;
    const fixedPence = method === 'fixed' ? (line.fixedPence ?? line.unitPricePence ?? line.pricePence ?? rate?.pricePence ?? rate?.unitPricePence) : undefined;
    if (method === 'quantity' && unitPricePence === undefined) { blocked.push(`missing_rate:${code}`); continue; }
    if (method === 'minutes' && hourlyRatePence === undefined) { blocked.push(`missing_rate:${code}`); continue; }
    if (method === 'fixed' && fixedPence === undefined) { blocked.push(`missing_rate:${code}`); continue; }
    const numericQuantity = Number(quantity);
    if (method === 'quantity' && (!Number.isFinite(numericQuantity) || numericQuantity <= 0)) { blocked.push(`quantity_invalid:${code}`); continue; }
    const numericMinutes = minutes === null ? null : Number(minutes);
    if (method === 'minutes' && (numericMinutes === null || !Number.isFinite(numericMinutes) || numericMinutes < 0)) { blocked.push(`minutes_invalid:${code}`); continue; }
    const linePence = Number.isSafeInteger(fixedPence) ? fixedPence as number : calculateLinePence({
      method, quantity, minutes: minutes ?? undefined, unitPricePence, hourlyRatePence, fixedPence
    });
    if (!Number.isSafeInteger(linePence) || linePence < 0) { blocked.push(`line_amount_invalid:${code}`); continue; }
    const exception = Boolean(line.exception);
    const exceptionReason = safeText(line.exceptionReason, 300) ?? null;
    if (exception && !exceptionReason) { blocked.push(`exception_reason_required:${code}`); continue; }
    const entry: PriceTraceLine = {
      code, label: safeText(line.label ?? line.description, 160) ?? safeText(rate?.label, 160) ?? code,
      method, quantity, minutes: numericMinutes, unitPricePence: unitPricePence ?? null, hourlyRatePence: hourlyRatePence ?? null,
      linePence, minimumAdjustmentPence: 0, netPence: linePence, vatBps: vat.bps ?? 0,
      vatPence: vatPence(linePence, vat.bps ?? 0), grossPence: linePence + vatPence(linePence, vat.bps ?? 0),
      minimumGroup: safeText(line.minimumGroup ?? rate?.minimumGroup, 80) ?? null,
      exception, exceptionReason, internalCostPence: Number.isSafeInteger(line.internalCostPence) ? line.internalCostPence! : (rate?.internalCostPence ?? null),
      sourceRef: safeText(line.sourceRef, 120) ?? null, kind: 'line'
    };
    working.push({ line, trace: entry, rate });
  }
  if (blocked.length) return empty(blocked);

  // Apply group minimums before VAT. An exception with a reason stays visible
  // in the trace so the next review can challenge it.
  const groupTotals = new Map<string, number>();
  for (const item of working) {
    const group = item.trace.minimumGroup;
    if (!group) continue;
    if (item.trace.exception) continue;
    groupTotals.set(group, (groupTotals.get(group) ?? 0) + item.trace.linePence);
  }
  for (const [group, minimum] of Object.entries(minimumGroups)) {
    if (!Number.isSafeInteger(minimum) || minimum <= 0) continue;
    const subtotal = groupTotals.get(group) ?? 0;
    const first = working.find((item) => item.trace.minimumGroup === group && !item.trace.exception);
    if (first && subtotal < minimum) {
      const delta = minimum - subtotal;
      trace.push({
        ...first.trace, code: `minimum:${group}`, label: `Minimum for ${group}`, method: 'fixed', quantity: 1,
        minutes: null, unitPricePence: null, hourlyRatePence: null, linePence: delta,
        minimumAdjustmentPence: 0, netPence: delta, vatPence: vatPence(delta, first.trace.vatBps),
        grossPence: delta + vatPence(delta, first.trace.vatBps), sourceRef: first.trace.sourceRef, kind: 'minimum'
      });
    }
  }

  for (const item of working) trace.push(item.trace);
  net = trace.reduce((sum, item) => sum + item.netPence, 0);
  vat = trace.reduce((sum, item) => sum + item.vatPence, 0);

  const overallMinimum = policyRevision.minimumFeePence;
  if (typeof overallMinimum === 'number' && Number.isSafeInteger(overallMinimum) && overallMinimum > 0 && net < overallMinimum) {
    const delta = overallMinimum - net;
    const defaultBps = working[0]?.trace.vatBps ?? validBps(policyRevision.vatBps) ?? 0;
    const minimumLine: PriceTraceLine = {
      code: 'minimum:overall', label: 'Minimum fee', method: 'fixed', quantity: 1, minutes: null,
      unitPricePence: null, hourlyRatePence: null, linePence: delta, minimumAdjustmentPence: 0,
      netPence: delta, vatBps: defaultBps, vatPence: vatPence(delta, defaultBps),
      grossPence: delta + vatPence(delta, defaultBps), minimumGroup: null, exception: false,
      exceptionReason: null, internalCostPence: null, sourceRef: null, kind: 'minimum'
    };
    trace.push(minimumLine);
    net += delta;
    vat += minimumLine.vatPence;
  }

  return {
    ok: true,
    blocked: [],
    trace,
    netPence: net,
    vatPence: vat,
    grossPence: net + vat,
    currency: 'GBP',
    policyRevision: policyRevision.revision ?? null,
    policyId: policyRevision.id ?? null,
    service: policyRevision.service ?? null,
    asOf,
    snapshotHash: sha256({ policyRevision, lines, asOf, netPence: net, vatPence: vat, grossPence: net + vat, trace }),
    vatTreatment: policyRevision.vatTreatment === 'exempt' || policyRevision.vatTreatment === 'zero' ? policyRevision.vatTreatment : 'standard'
  };
}

/** A historic accepted offer keeps its own rate snapshot and is never rewritten. */
export function acceptedOfferSnapshot(policyRevision: ServicePolicyRevision, acceptedAt: string, quoteRef: string) {
  const snapshot = { policy: policyRevision, acceptedAt, quoteRef };
  return { ...snapshot, snapshotHash: sha256(snapshot), immutable: true as const };
}

export function priceScopeDifference(previous: PriceScopeResult, next: PriceScopeResult): Array<{ code: string; previousPence: number; nextPence: number; deltaPence: number }> {
  const keys = new Set([...previous.trace.map((item) => item.code), ...next.trace.map((item) => item.code)]);
  return [...keys].map((code) => {
    const oldValue = previous.trace.filter((item) => item.code === code).reduce((sum, item) => sum + item.netPence, 0);
    const nextValue = next.trace.filter((item) => item.code === code).reduce((sum, item) => sum + item.netPence, 0);
    return { code, previousPence: oldValue, nextPence: nextValue, deltaPence: nextValue - oldValue };
  }).filter((row) => row.deltaPence !== 0);
}

export function validateVatNumber(value: unknown): boolean {
  return basisPointsValid(value);
}
function basisPointsValid(value: unknown): boolean {
  return wholeNumber(value, 0, 10_000) !== null;
}
