import {
  addDays, addWorkingDays, isEnglandWorkingDay, isIsoDate, isIsoDateTime, londonDate,
  roundHalfUp, safeText, sha256, uniqueBy
} from './shared.ts';

export type SupplyRiskKind = 'missing_quote' | 'order_cutoff' | 'dispatch_unconfirmed' | 'arrival_late' | 'unknown_lead';

export interface SupplyItem {
  id: string;
  projectId?: string | null;
  termsRevision: number;
  title?: string | null;
  room?: string | null;
  rooms?: string[];
  stage?: string | null;
  status?: string;
  supplierRef?: string | null;
  supplierName?: string | null;
  supplierEmail?: string | null;
  neededOn?: string | null;
  installationOn?: string | null;
  expectedOn?: string | null;
  orderRef?: string | null;
  orderedOn?: string | null;
  committedOn?: string | null;
  deliveredOn?: string | null;
  deliveryConfirmed?: boolean;
  deliveryConfirmedOn?: string | null;
  expectedDateConfirmed?: boolean;
  leadDays?: number | null;
  leadTimeDays?: number | null;
  leadBasis?: 'working' | 'calendar' | string | null;
  transitDays?: number;
  bufferDays?: number;
  pricePence?: number | null;
  quantity?: number | null;
  quantityOrdered?: number | null;
  deliveredQuantity?: number | null;
  costExposurePence?: number | null;
  quoteRequestedOn?: string | null;
  quoteResponseDeadline?: string | null;
  quoteApproved?: boolean;
  supplierReplyAt?: string | null;
  pendingChaserAt?: string | null;
  cancelledAt?: string | null;
  substitutionOf?: string | null;
  evidenceRef?: string | null;
}

export interface ProcurementWatchRow {
  id?: string;
  itemId: string;
  termsRevision: number;
  riskKind: SupplyRiskKind | string;
  triggerOn?: string | null;
  evidenceRef?: string | null;
  lastContact?: string | null;
  state: 'open' | 'resolved' | 'dismissed' | string;
}

export interface SupplySubstitution {
  id?: string;
  originalItem: string;
  replacementItem: string;
  replacementTermsRevision?: number;
  replacementTitle?: string | null;
  approved?: boolean;
  status?: string;
  reason?: string | null;
}

export interface SupplyMessage {
  id?: string;
  kind: 'chaser' | 'reply' | 'cancellation' | 'pending' | string;
  sentAt?: string | null;
  at?: string | null;
  body?: string | null;
}

export interface SupplyAlternative {
  itemId?: string;
  supplier?: string | null;
  title?: string | null;
  specificationMatch?: number;
  arrivalOn?: string | null;
  pricePence?: number | null;
  verified?: boolean;
}

export interface AssessSupplyContext {
  item?: SupplyItem | null;
  existing?: ProcurementWatchRow[];
  substitutions?: SupplySubstitution[];
  alternatives?: SupplyAlternative[];
  messages?: SupplyMessage[];
  cutoffWarningDays?: number;
  now?: string;
  asOf?: string;
}

export interface SupplyRisk {
  id: string;
  key: string;
  itemId: string;
  termsRevision: number;
  riskKind: SupplyRiskKind;
  triggerOn: string | null;
  evidenceRef: string | null;
  lastContact: string | null;
  state: 'open';
  message: string;
  new: boolean;
}

function subtractWorkingDays(date: string, count: number): string {
  let next = date;
  let left = Math.max(0, count);
  while (left > 0) {
    next = addDays(next, -1);
    if (isEnglandWorkingDay(next)) left -= 1;
  }
  return next;
}

function daysOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function dateOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (isIsoDateTime(value)) { try { return londonDate(value); } catch { return null; } }
  return null;
}

/**
 * Assess procurement timing, dedupe active risks and prepare a supplier chaser.
 * Pure function: never sends supplier mail or places an order.
 */
export function assessSupply(
  itemId: string, termsRevision: number, asOf: string, context: AssessSupplyContext = {}
) {
  try {
    const asOfDay = dateOrNull(asOf);
    if (!safeText(itemId, 120) || !Number.isSafeInteger(termsRevision) || termsRevision < 1 || !asOfDay) {
      return { ok: false as const, code: 'invalid_input', risks: [], newRisks: [], resolved: [], events: [] };
    }
    const item = context.item;
    if (!item || item.id !== itemId) {
      return { ok: false as const, code: 'item_not_found', risks: [], newRisks: [], resolved: [], events: [] };
    }
    if (!Number.isSafeInteger(item.termsRevision) || item.termsRevision !== termsRevision) {
      return { ok: false as const, code: 'stale_terms_revision', currentRevision: item.termsRevision ?? null,
        risks: [], newRisks: [], resolved: [], events: [], resetWatches: true };
    }
    const existing = (context.existing ?? []).filter((row) => row && row.itemId === itemId);
    const existingByKind = new Map<string, ProcurementWatchRow>();
    for (const row of existing) if (row.state === 'open' && !existingByKind.has(row.riskKind)) existingByKind.set(row.riskKind, row);

    const messages = (context.messages ?? []).filter((message) => message && (message.sentAt || message.at));
    const now = isIsoDateTime(context.now) ? context.now! : (context.now && isIsoDate(context.now) ? `${context.now}T12:00:00.000Z` : new Date().toISOString());
    const status = String(item.status ?? '').toLowerCase();
    const cancelled = status === 'cancelled' || status === 'canceled' || status === 'declined'
      || status === 'void' || status === 'withdrawn' || Boolean(item.cancelledAt)
      || messages.some((message) => message.kind === 'cancellation' && message.sentAt && Date.parse(message.sentAt) <= Date.parse(`${asOfDay}T23:59:59Z`));
    const approvedSub = (context.substitutions ?? []).find((sub) => sub
      && sub.originalItem === itemId && (sub.approved === true || sub.status === 'approved' || sub.status === 'accepted'));
    const substitutionApplied = Boolean(approvedSub);
    const substitutions = context.substitutions ?? [];

    const quantityOrdered = Number.isFinite(item.quantityOrdered) && item.quantityOrdered! > 0
      ? item.quantityOrdered! : (Number.isFinite(item.quantity) && item.quantity! > 0 ? item.quantity! : 1);
    const fullyDelivered = status === 'delivered' || status === 'installed'
      || (Number.isFinite(item.deliveredQuantity) && item.deliveredQuantity! >= quantityOrdered);
    const deliveredQuantity = Number.isFinite(item.deliveredQuantity) ? Math.max(0, item.deliveredQuantity!)
      : fullyDelivered ? quantityOrdered : 0;
    const remainingQuantity = Math.max(0, quantityOrdered - deliveredQuantity);

    const leadDays = daysOrNull(item.leadDays) ?? daysOrNull(item.leadTimeDays);
    const leadBasis = item.leadBasis === 'working' ? 'working' : 'calendar';
    const transit = daysOrNull(item.transitDays) ?? 0;
    const buffer = daysOrNull(item.bufferDays) ?? 0;
    const neededOn = dateOrNull(item.neededOn);
    const installationOn = dateOrNull(item.installationOn);
    const needBy = neededOn && installationOn ? (installationOn < neededOn ? installationOn : neededOn)
      : (installationOn ?? neededOn);
    const orderedOn = dateOrNull(item.orderedOn) ?? dateOrNull(item.committedOn);
    const ordered = Boolean(item.orderRef || orderedOn || status === 'ordered' || status === 'sample_ordered' || status === 'delivered' || status === 'installed');
    const orderCommitted = Boolean(item.orderRef || orderedOn || status === 'ordered' || status === 'delivered' || status === 'installed');

    const cutoff = leadDays === null || !neededOn ? null
      : leadBasis === 'working'
        ? subtractWorkingDays(neededOn, leadDays + transit + buffer)
        : addDays(neededOn, -(leadDays + transit + buffer));
    const arrivalOn = dateOrNull(item.expectedOn)
      ?? (orderedOn && leadDays !== null
        ? (leadBasis === 'working' ? addWorkingDays(orderedOn, leadDays + transit) : addDays(orderedOn, leadDays + transit))
        : dateOrNull(item.deliveredOn));

    const risks: SupplyRisk[] = [];
    const gaps: string[] = [];
    const addRisk = (riskKind: SupplyRiskKind, triggerOn: string | null, message: string, evidenceRef?: string | null) => {
      if (risks.some((risk) => risk.riskKind === riskKind)) return;
      const prior = existingByKind.get(riskKind);
      const sequence = existing.filter((row) => row.riskKind === riskKind).length;
      const id = prior?.id ?? `risk-${sha256({ itemId, termsRevision, riskKind, sequence }).slice(0, 24)}`;
      risks.push({
        id, key: `${itemId}:${riskKind}`, itemId, termsRevision, riskKind, triggerOn,
        evidenceRef: evidenceRef ?? item.evidenceRef ?? null,
        lastContact: prior?.lastContact ?? null, state: 'open', message,
        new: !prior
      });
    };

    if (!cancelled && !substitutionApplied && !fullyDelivered) {
      if (remainingQuantity > 0) {
        if (leadDays === null) {
          addRisk('unknown_lead', asOfDay, 'Lead time is unknown. Add a verification task before relying on the order date.');
          gaps.push('unknown_lead');
        }
        if (!neededOn) gaps.push('missing_needed_date');
        const quoteDeadline = dateOrNull(item.quoteResponseDeadline);
        const replied = Boolean(item.supplierReplyAt || item.quoteApproved);
        const missingQuote = !item.quoteApproved && (
          (quoteDeadline !== null && quoteDeadline <= asOfDay && !replied)
          || (item.pricePence == null && !replied)
          || (status === 'approved' && item.pricePence == null && quoteDeadline === null)
        );
        if (missingQuote) {
          addRisk('missing_quote', quoteDeadline, 'No supplier quote has been confirmed after the response deadline.');
        }
        if (!orderCommitted && cutoff) {
          const warningDays = Number.isInteger(context.cutoffWarningDays) && context.cutoffWarningDays! >= 0
            ? context.cutoffWarningDays! : 7;
          const warningOn = addDays(cutoff, -warningDays);
          if (asOfDay >= warningOn) {
            addRisk('order_cutoff', cutoff, cutoff < asOfDay
              ? `Latest order date was ${cutoff} and the item is not ordered.`
              : `Latest order date is ${cutoff}; confirm the order before the cutoff.`);
          }
        }
        if (orderCommitted && !item.deliveryConfirmed && !item.deliveryConfirmedOn) {
          const dispatchDue = orderedOn && leadDays !== null
            ? addDays(orderedOn, Math.max(0, leadDays - transit)) : null;
          if (!dispatchDue || asOfDay >= dispatchDue) {
            addRisk('dispatch_unconfirmed', dispatchDue ?? orderedOn ?? asOfDay,
              'Dispatch has not been confirmed by the supplier.');
          }
        }
        if (arrivalOn && needBy && arrivalOn > needBy) {
          addRisk('arrival_late', needBy,
            `Expected arrival ${arrivalOn} is after the required date ${needBy}.`);
        }
      }
    }

    const activeKinds = new Set(risks.map((risk) => risk.riskKind));
    const resolved: ProcurementWatchRow[] = [];
    for (const row of existingByKind.values()) {
      if (!activeKinds.has(row.riskKind as SupplyRiskKind) || cancelled || substitutionApplied || fullyDelivered) {
        resolved.push({ ...row, state: 'resolved' });
      }
    }

    let costExposurePence = 0;
    if (!cancelled && !substitutionApplied && !fullyDelivered && remainingQuantity > 0) {
      const rawExposure = Number.isSafeInteger(item.costExposurePence) ? item.costExposurePence!
        : (Number.isSafeInteger(item.pricePence) ? item.pricePence! * quantityOrdered : 0);
      const ratio = quantityOrdered > 0 ? remainingQuantity / quantityOrdered : 0;
      costExposurePence = roundHalfUp(rawExposure * ratio);
    }
    const affectedWork = {
      projectId: item.projectId ?? null,
      rooms: uniqueBy([...(item.rooms ?? []), ...(item.room ? [item.room] : [])].filter(Boolean), (v) => v.toLowerCase()),
      stage: safeText(item.stage, 120),
      installationOn: installationOn ?? neededOn ?? null,
      neededOn, orderRef: item.orderRef ?? null,
      deliveryNoteVerified: fullyDelivered || (item.deliveryConfirmed === true && Boolean(item.deliveryConfirmedOn))
    };

    const verifyMessages = messages.map((message) => ({
      kind: message.kind, at: message.sentAt ?? message.at ?? null
    })).filter((message) => message.at && isIsoDateTime(message.at))
      .sort((a, b) => a.at!.localeCompare(b.at!));
    const lastReply = verifyMessages.filter((message) => message.kind === 'reply').map((message) => message.at!).pop() ?? null;
    const lastCancel = verifyMessages.some((message) => message.kind === 'cancellation');
    const pendingMessage = verifyMessages.some((message) => message.kind === 'pending'
      && (!lastReply || message.at! > lastReply)) || Boolean(item.pendingChaserAt && (!lastReply || item.pendingChaserAt > lastReply));
    const lastChaser = verifyMessages.filter((message) => message.kind === 'chaser').map((message) => message.at!).pop() ?? null;
    const newerReply = Boolean(lastChaser && lastReply && lastReply > lastChaser)
      || Boolean(lastChaser && item.supplierReplyAt && item.supplierReplyAt > lastChaser);
    let chaserSuppressedReason: string | null = null;
    if (cancelled || substitutionApplied || fullyDelivered) chaserSuppressedReason = 'item_closed';
    else if (lastCancel) chaserSuppressedReason = 'supplier_cancelled';
    else if (pendingMessage) chaserSuppressedReason = 'pending_message_exists';
    else if (newerReply) chaserSuppressedReason = 'newer_reply';
    else if (!risks.some((risk) => ['missing_quote', 'order_cutoff', 'dispatch_unconfirmed', 'arrival_late'].includes(risk.riskKind))) {
      chaserSuppressedReason = 'no_chaser_risk';
    }
    const recipient = safeText(item.supplierEmail, 254);
    const supplier = safeText(item.supplierName, 160) ?? safeText(item.supplierRef, 120) ?? 'Supplier';
    const itemTitle = safeText(item.title, 160) ?? 'the item';
    const expectedDate = arrivalOn ?? (item.expectedDateConfirmed ? 'the confirmed date' : 'the expected date');
    const chaser = {
      suppressed: chaserSuppressedReason !== null,
      reason: chaserSuppressedReason,
      requiresOwnerApproval: true as const,
      recipient,
      recipientMissing: !recipient,
      subject: `Order confirmation request${item.orderRef ? ` – ${item.orderRef}` : ''}`,
      body: chaserSuppressedReason ? null
        : `Hello ${supplier},\n\nPlease confirm the current dispatch and delivery status for ${itemTitle}${item.orderRef ? ` (order ${item.orderRef})` : ''}. The expected date is ${expectedDate}. Please confirm the expected arrival date and whether anything has changed.\n\nThank you.`
    };

    const rankedAlternatives = (context.alternatives ?? []).filter((alternative) => alternative && alternative.verified !== false)
      .map((alternative) => ({
        itemId: alternative.itemId ?? null, supplier: safeText(alternative.supplier, 160),
        title: safeText(alternative.title, 160),
        specificationMatch: typeof alternative.specificationMatch === 'number'
          ? Math.max(0, Math.min(1, alternative.specificationMatch)) : null,
        arrivalOn: dateOrNull(alternative.arrivalOn),
        pricePence: Number.isSafeInteger(alternative.pricePence) ? alternative.pricePence! : null,
        verified: true as const
      })).sort((a, b) => (b.specificationMatch ?? -1) - (a.specificationMatch ?? -1)
        || (a.arrivalOn ?? '9999-12-31').localeCompare(b.arrivalOn ?? '9999-12-31')
        || (a.pricePence ?? Number.MAX_SAFE_INTEGER) - (b.pricePence ?? Number.MAX_SAFE_INTEGER)
        || (a.itemId ?? '').localeCompare(b.itemId ?? ''));

    const events = [
      ...risks.filter((risk) => risk.new).map((risk) => ({ kind: 'supply.at_risk' as const, riskId: risk.id, riskKind: risk.riskKind })),
      ...resolved.map((risk) => ({ kind: 'supply.resolved' as const, riskId: risk.id ?? null, riskKind: risk.riskKind }))
    ];
    const substitution = approvedSub ? {
      originalItem: itemId, replacementItem: approvedSub.replacementItem,
      replacementTermsRevision: approvedSub.replacementTermsRevision ?? null,
      newTermsRevision: termsRevision + 1,
      requiresComparison: true as const,
      recheck: ['client_consent', 'margin', 'capacity', 'prior_commitment'] as const,
      previousExposureCleared: true as const
    } : null;

    return {
      ok: true as const, itemId, termsRevision, asOf: asOfDay,
      cutoff, arrivalOn, needBy, leadDays, leadBasis,
      status: cancelled ? 'cancelled' : substitutionApplied ? 'substituted' : fullyDelivered ? 'delivered'
        : remainingQuantity < quantityOrdered ? 'partially_delivered' : orderCommitted ? 'ordered' : 'planned',
      risks, newRisks: risks.filter((risk) => risk.new), resolved, events,
      gaps: [...new Set(gaps)],
      affectedWork, costExposurePence,
      deliveredQuantity, remainingQuantity,
      chaser, alternatives: rankedAlternatives, substitution,
      replayed: risks.every((risk) => !risk.new) && resolved.length === 0,
      sourceRefs: [itemId, ...(item.evidenceRef ? [item.evidenceRef] : []), ...risks.map((risk) => risk.id)]
    };
  } catch {
    return { ok: false as const, code: 'invalid_input', risks: [], newRisks: [], resolved: [], events: [] };
  }
}
