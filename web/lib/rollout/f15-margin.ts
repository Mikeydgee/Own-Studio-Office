import {
  calculateLinePence, isIsoDate, isIsoDateTime, marginBasisPoints, roundHalfUp, safeText, sha256, wholeNumber
} from './shared.ts';

export interface FeeLine {
  id?: string;
  status?: 'accepted' | 'unaccepted' | 'void' | 'pending' | 'declined' | string;
  accepted?: boolean;
  netPence?: number | null;
  grossPence?: number | null;
  vatBps?: number | null;
  passThrough?: boolean;
  revision?: string | number;
  evidenceRef?: string | null;
}

export interface ApprovedVariation {
  id: string;
  status?: 'approved' | 'accepted' | 'pending' | 'declined' | 'void' | 'unaccepted' | string;
  netPence?: number | null;
  vatBps?: number | null;
  passThrough?: boolean;
  reversesId?: string | null;
  kind?: 'variation' | 'reduction' | 'reversal' | string;
  evidenceRef?: string | null;
}

export interface LabourCost {
  id?: string;
  entryId?: string;
  confirmedPence?: number | null;
  minutes?: number | null;
  hourlyRatePence?: number | null;
  passThrough?: boolean;
  evidenceRef?: string | null;
}

export interface RemainingPlan {
  id?: string;
  role?: string | null;
  remainingMinutes?: number | null;
  baseMinutes?: number | null;
  unapprovedMinutes?: number | null;
  hourlyRatePence?: number | null;
  rateVersion?: string | null;
}

export interface LabourRate {
  id?: string;
  role?: string | null;
  hourlyRatePence: number;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  rateVersion?: string | null;
}

export interface DirectExpense {
  id?: string;
  amountPence?: number | null;
  status?: string;
  passThrough?: boolean;
  commitmentId?: string | null;
  orderRef?: string | null;
  invoiceId?: string | null;
  evidenceRef?: string | null;
}

export interface PurchaseCommitment {
  id?: string;
  orderRef?: string | null;
  orderedPence?: number | null;
  invoicedPence?: number | null;
  substituted?: boolean;
  passThrough?: boolean;
  invoiceIds?: string[];
  evidenceRef?: string | null;
}

export interface PendingChange {
  id?: string;
  netPence?: number | null;
  revenuePence?: number | null;
  costPence?: number | null;
  kind?: string;
  evidenceRef?: string | null;
}

export interface MarginContext {
  fees?: FeeLine[];
  variations?: ApprovedVariation[];
  labour?: LabourCost[];
  remainingPlans?: RemainingPlan[];
  rates?: LabourRate[];
  expenses?: DirectExpense[];
  commitments?: PurchaseCommitment[];
  pendingChanges?: PendingChange[];
  floorBps?: number;
  previousMarginBps?: number | null;
  previousAlert?: { active?: boolean; key?: string | null; marginBps?: number | null; floorBps?: number | null } | null;
  sourceRefs?: string[];
  asOfDate?: string;
}

export interface MarginDriver {
  key: string;
  label: string;
  amountPence: number;
  evidenceRefs: string[];
}

export interface MarginSnapshot {
  projectId: string;
  asOf: string;
  sourceHash: string;
  revenuePence: number;
  labourPence: number;
  remainingPence: number;
  otherPence: number;
  contributionPence: number;
  marginBps: number | null;
  missingRefs: string[];
  floorBps: number;
  state: string;
}

function netFromLine(line: { netPence?: number | null; grossPence?: number | null; vatBps?: number | null }): number | null {
  if (Number.isSafeInteger(line.netPence)) return line.netPence!;
  if (Number.isSafeInteger(line.grossPence) && Number.isSafeInteger(line.vatBps) && line.vatBps! >= 0 && line.vatBps! <= 10000) {
    const gross = line.grossPence!;
    return Math.round((gross * 10_000) / (10_000 + line.vatBps!));
  }
  return null;
}

const acceptedVariation = (row: ApprovedVariation) =>
  row.status === 'approved' || row.status === 'accepted';

function applicableRate(plans: RemainingPlan[], rates: LabourRate[], asOfDate: string) {
  return (plan: RemainingPlan): LabourRate | null => {
    if (Number.isSafeInteger(plan.hourlyRatePence) && plan.hourlyRatePence! > 0) {
      return { role: plan.role, hourlyRatePence: plan.hourlyRatePence!, rateVersion: plan.rateVersion ?? 'snapshot' };
    }
    if (!plan.role) return null;
    const candidates = rates.filter((rate) => rate && Number.isSafeInteger(rate.hourlyRatePence) && rate.hourlyRatePence > 0
      && (!rate.role || rate.role.toLowerCase() === plan.role!.toLowerCase())
      && (!rate.effectiveFrom || rate.effectiveFrom <= asOfDate)
      && (!rate.effectiveTo || rate.effectiveTo >= asOfDate));
    if (!candidates.length) return null;
    return candidates.sort((a, b) => (b.effectiveFrom ?? '').localeCompare(a.effectiveFrom ?? ''))[0];
  };
}

/**
 * Forecast project contribution from accepted scope and actual cost evidence.
 * Owner-only in the app; this pure function enforces missing-rate and overlap
 * safety without touching money or posting journals.
 */
export function forecastMargin(projectId: string, asOf: string, context: MarginContext = {}) {
  try {
    const asOfValid = typeof asOf === 'string' && (isIsoDate(asOf) || isIsoDateTime(asOf));
    if (!safeText(projectId, 80) || !asOfValid) {
      return {
        ok: false as const, code: 'invalid_input', projectId, asOf, state: 'unknown', contributionPence: 0,
        marginBps: null, missingRefs: ['input'], drivers: [], alert: { active: false }, snapshot: null
      };
    }
    const asOfDate = /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : asOf.slice(0, 10);
    const floorBps = wholeNumber(context.floorBps, 0, 10_000) ?? 2000;
    const missingRefs: string[] = [];
    const evidence: string[] = [...(context.sourceRefs ?? []).filter((ref) => safeText(ref, 200))];
    let passThroughRevenuePence = 0;
    let passThroughCostPence = 0;

    let acceptedFeesPence = 0;
    let acceptedFeeCount = 0;
    for (const fee of context.fees ?? []) {
      const accepted = fee.accepted === true || fee.status === 'accepted';
      if (!accepted) continue;
      const net = netFromLine(fee);
      if (net === null || net < 0) {
        missingRefs.push(`fee:${fee.id ?? acceptedFeeCount}`);
        continue;
      }
      acceptedFeeCount += 1;
      if (fee.passThrough) { passThroughRevenuePence += net; continue; }
      acceptedFeesPence += net;
      if (fee.id) evidence.push(`fee:${fee.id}`);
    }
    if (acceptedFeeCount === 0 && !(context.variations ?? []).some((v) => acceptedVariation(v) && !v.passThrough)) {
      missingRefs.push('accepted_fee_basis');
    }

    let variationRevenuePence = 0;
    const applied = new Map<string, { net: number; reversed: boolean }>();
    const reversedTargets = new Set<string>();
    for (const variation of context.variations ?? []) {
      if (!variation || !safeText(variation.id, 120) || !acceptedVariation(variation)) continue;
      if (applied.has(variation.id)) continue;
      const targetId = variation.reversesId;
      if (targetId && applied.has(targetId)) {
        const target = applied.get(targetId)!;
        if (target.reversed || reversedTargets.has(targetId)) continue;
        target.reversed = true;
        reversedTargets.add(targetId);
        const reversalNet = -target.net;
        if (variation.passThrough) passThroughRevenuePence += reversalNet;
        else { variationRevenuePence += reversalNet; evidence.push(`variation:${variation.id}`); }
        applied.set(variation.id, { net: reversalNet, reversed: false });
        continue;
      }
      const net = netFromLine(variation);
      if (net === null) { missingRefs.push(`variation:${variation.id}`); continue; }
      if (variation.passThrough) passThroughRevenuePence += net;
      else { variationRevenuePence += net; evidence.push(`variation:${variation.id}`); }
      applied.set(variation.id, { net, reversed: false });
    }

    let labourPence = 0;
    for (const item of context.labour ?? []) {
      if (item.passThrough) {
        if (Number.isSafeInteger(item.confirmedPence)) passThroughCostPence += item.confirmedPence!;
        continue;
      }
      if (Number.isSafeInteger(item.confirmedPence) && item.confirmedPence! >= 0) {
        labourPence += item.confirmedPence!;
        if (item.entryId ?? item.id) evidence.push(`time:${item.entryId ?? item.id}`);
      } else if (Number.isSafeInteger(item.minutes) && Number.isSafeInteger(item.hourlyRatePence) && item.hourlyRatePence! > 0) {
        labourPence += calculateLinePence({ method: 'minutes', minutes: item.minutes!, hourlyRatePence: item.hourlyRatePence! });
        if (item.entryId ?? item.id) evidence.push(`time:${item.entryId ?? item.id}`);
      } else {
        missingRefs.push(`labour:${item.id ?? item.entryId ?? 'unlabelled'}`);
      }
    }

    const rateFor = applicableRate(context.remainingPlans ?? [], context.rates ?? [], asOfDate);
    let remainingPence = 0;
    let unapprovedRemainingPence = 0;
    for (const plan of context.remainingPlans ?? []) {
      const total = plan.remainingMinutes;
      if (total !== null && total !== undefined && (!Number.isSafeInteger(total) || total < 0)) {
        missingRefs.push(`remaining:${plan.id ?? plan.role ?? 'unlabelled'}`);
        continue;
      }
      if (total === null || total === undefined) {
        missingRefs.push(`remaining:${plan.id ?? plan.role ?? 'unlabelled'}`);
        continue;
      }
      const unapproved = Number.isSafeInteger(plan.unapprovedMinutes)
        ? Math.max(0, Math.min(total, plan.unapprovedMinutes!)) : 0;
      const base = Number.isSafeInteger(plan.baseMinutes)
        ? Math.max(0, Math.min(total, plan.baseMinutes!)) : Math.max(0, total - unapproved);
      if (base === 0 && unapproved === 0) continue;
      const rate = rateFor(plan);
      if (!rate) {
        missingRefs.push(`rate:${plan.id ?? plan.role ?? 'unlabelled'}`);
        continue;
      }
      if (base > 0) remainingPence += calculateLinePence({ method: 'minutes', minutes: base, hourlyRatePence: rate.hourlyRatePence });
      if (unapproved > 0) {
        unapprovedRemainingPence += calculateLinePence({ method: 'minutes', minutes: unapproved, hourlyRatePence: rate.hourlyRatePence });
      }
    }

    // Commitments carry full exposure (invoiced + remaining). Linked invoices
    // are excluded from the direct-expense sum so they cannot be counted twice.
    const commitmentByKey = new Map<string, PurchaseCommitment>();
    const duplicateCommitments = new Set<string>();
    for (const commitment of context.commitments ?? []) {
      const keys = [commitment.id, commitment.orderRef].filter((key): key is string => Boolean(key && safeText(key, 120)));
      if (!keys.length) { missingRefs.push('commitment:unlabelled'); continue; }
      const canonical = commitment.id ?? commitment.orderRef!;
      if (commitmentByKey.has(canonical)) { duplicateCommitments.add(canonical); continue; }
      commitmentByKey.set(canonical, commitment);
      for (const key of keys) commitmentByKey.set(key, commitment);
      for (const invoiceId of commitment.invoiceIds ?? []) commitmentByKey.set(`invoice:${invoiceId}`, commitment);
    }
    for (const duplicate of duplicateCommitments) missingRefs.push(`duplicate_commitment:${duplicate}`);

    const linkedExpenseIds = new Set<string>();
    let otherPence = 0;
    for (const expense of context.expenses ?? []) {
      if (expense.status === 'void' || expense.status === 'rejected' || expense.passThrough) {
        if (expense.passThrough && Number.isSafeInteger(expense.amountPence)) passThroughCostPence += Math.max(0, expense.amountPence!);
        continue;
      }
      if (!Number.isSafeInteger(expense.amountPence) || expense.amountPence! < 0) {
        missingRefs.push(`expense:${expense.id ?? 'unlabelled'}`);
        continue;
      }
      const commitment = (expense.commitmentId ? commitmentByKey.get(expense.commitmentId) : undefined)
        ?? (expense.orderRef ? commitmentByKey.get(expense.orderRef) : undefined)
        ?? (expense.invoiceId ? commitmentByKey.get(`invoice:${expense.invoiceId}`) : undefined);
      if (commitment) {
        const commitmentKey = commitment.id ?? commitment.orderRef ?? '';
        linkedExpenseIds.add(expense.id ?? expense.invoiceId ?? expense.orderRef ?? commitmentKey);
        if (expense.commitmentId && !commitmentByKey.has(expense.commitmentId)) missingRefs.push(`expense_link:${expense.id ?? 'unlabelled'}`);
        if (expense.orderRef && !commitmentByKey.has(expense.orderRef)) missingRefs.push(`expense_link:${expense.id ?? 'unlabelled'}`);
        continue;
      }
      if (expense.commitmentId || expense.orderRef) missingRefs.push(`unmatched_expense_link:${expense.id ?? 'unlabelled'}`);
      otherPence += expense.amountPence!;
      if (expense.id) evidence.push(`expense:${expense.id}`);
    }

    const seenCommitments = new Set<string>();
    let commitmentExposure = 0;
    for (const [key, commitment] of commitmentByKey) {
      if (key.startsWith('invoice:')) continue;
      const canonical = commitment.id ?? commitment.orderRef!;
      if (seenCommitments.has(canonical)) continue;
      seenCommitments.add(canonical);
      if (commitment.substituted) continue;
      const ordered = wholeNumber(commitment.orderedPence, 0, 10_000_000_000);
      const invoiced = wholeNumber(commitment.invoicedPence, 0, 10_000_000_000) ?? 0;
      if (ordered === null) { missingRefs.push(`commitment:${canonical}`); continue; }
      if (invoiced > ordered) missingRefs.push(`commitment_overlap:${canonical}`);
      const exposure = Math.max(ordered, invoiced);
      if (commitment.passThrough) passThroughCostPence += exposure;
      else commitmentExposure += exposure;
      evidence.push(`commitment:${canonical}`);
    }
    otherPence += commitmentExposure;

    const revenuePence = acceptedFeesPence + variationRevenuePence;
    const costsPence = labourPence + remainingPence + otherPence;
    const contributionPence = revenuePence - costsPence;
    const marginBps = missingRefs.length === 0 && revenuePence > 0 ? marginBasisPoints(contributionPence, revenuePence) : null;

    let pendingRevenue = 0;
    let pendingCost = unapprovedRemainingPence;
    for (const pending of context.pendingChanges ?? []) {
      if (Number.isSafeInteger(pending.revenuePence)) pendingRevenue += pending.revenuePence!;
      if (Number.isSafeInteger(pending.costPence)) pendingCost += pending.costPence!;
      if (!Number.isSafeInteger(pending.revenuePence) && !Number.isSafeInteger(pending.costPence)
        && Number.isSafeInteger(pending.netPence)) {
        if (pending.netPence! >= 0) pendingRevenue += pending.netPence!;
        else pendingCost += Math.abs(pending.netPence!);
      }
    }
    const downsideRevenue = revenuePence + pendingRevenue;
    const downsideContribution = downsideRevenue - costsPence - pendingCost;
    const downside = {
      revenuePence: downsideRevenue,
      costPence: costsPence + pendingCost,
      contributionPence: downsideContribution,
      marginBps: downsideRevenue > 0 ? marginBasisPoints(downsideContribution, downsideRevenue) : null,
      pendingChangeCount: (context.pendingChanges?.length ?? 0) + (unapprovedRemainingPence > 0 ? 1 : 0)
    };

    const missing = [...new Set(missingRefs)];
    const drivers: MarginDriver[] = [
      { key: 'labour', label: 'Confirmed labour', amountPence: labourPence, evidenceRefs: evidence.filter((ref) => ref.startsWith('time')) },
      { key: 'remaining', label: 'Remaining effort', amountPence: remainingPence, evidenceRefs: [] },
      { key: 'other', label: 'Direct costs and commitments', amountPence: otherPence,
        evidenceRefs: evidence.filter((ref) => ref.startsWith('expense') || ref.startsWith('commitment')) }
    ].filter((driver) => driver.amountPence !== 0).sort((a, b) => b.amountPence - a.amountPence);

    const dropped = context.previousMarginBps != null && marginBps != null
      && context.previousMarginBps - marginBps >= 500;
    const belowFloor = marginBps !== null && marginBps < floorBps;
    const healthy = missing.length === 0 && marginBps !== null && !belowFloor && !dropped;
    const alertActive = missing.length === 0 && (belowFloor || dropped);
    const alertKey = alertActive ? sha256({ projectId, floorBps, reason: belowFloor ? 'below_floor' : 'drop' }).slice(0, 32) : null;
    const previousActive = context.previousAlert?.active === true;
    const alert = {
      active: alertActive,
      key: alertActive ? alertKey : null,
      cleared: previousActive && !alertActive && missing.length === 0,
      reason: alertActive ? (belowFloor ? 'below_floor' : 'margin_drop') : null,
      costDrivers: alertActive ? drivers.map((driver) => driver.key) : [],
      evidenceRefs: alertActive ? evidence : []
    };

    const state = missing.length > 0 || marginBps === null ? 'unknown' : alertActive ? 'alert' : 'ok';
    const sourceHash = sha256({
      projectId, asOf, floorBps, fees: context.fees ?? [], variations: context.variations ?? [],
      labour: context.labour ?? [], remainingPlans: context.remainingPlans ?? [],
      rates: context.rates ?? [], expenses: context.expenses ?? [], commitments: context.commitments ?? [],
      pendingChanges: context.pendingChanges ?? []
    });
    const snapshot: MarginSnapshot = {
      projectId, asOf, sourceHash, revenuePence, labourPence, remainingPence, otherPence,
      contributionPence, marginBps, missingRefs: missing, floorBps, state
    };
    return {
      ok: true as const, outcome: 'ok' as const, projectId, asOf, state, healthy,
      revenuePence, labourPence, remainingPence, otherPence, contributionPence, marginBps,
      missingRefs: missing, drivers, passThrough: { revenuePence: passThroughRevenuePence, costPence: passThroughCostPence },
      downside, alert, snapshot, sourceHash,
      hash: sourceHash,
      computedAt: new Date().toISOString()
    };
  } catch {
    return {
      ok: false as const, code: 'invalid_input', projectId, asOf, state: 'unknown', contributionPence: 0,
      marginBps: null, missingRefs: ['input'], drivers: [], alert: { active: false }, snapshot: null
    };
  }
}

export function contributionPence(revenuePence: number, costsPence: number): number {
  return (Number.isSafeInteger(revenuePence) ? revenuePence : 0) - (Number.isSafeInteger(costsPence) ? costsPence : 0);
}

export function remainingCommitmentPence(orderedPence: number, invoicedPence: number, substituted = false): number {
  if (substituted) return 0;
  return Math.max(0, (Number.isSafeInteger(orderedPence) ? orderedPence : 0)
    - (Number.isSafeInteger(invoicedPence) ? invoicedPence : 0));
}

export function pctLabel(bps: number | null): string {
  return bps === null ? '—' : `${roundHalfUp(bps / 100)}%`;
}
