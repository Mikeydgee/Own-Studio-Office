import { isIsoDateTime, safeText, sha256, wholeNumber } from './shared.ts';

export interface VariationRecord {
  id: string;
  projectId: string;
  status: 'requested' | 'accepted' | 'declined' | 'expired' | 'withdrawn' | string;
  reviewId?: string | null;
  sourceSignalId?: string | null;
  quoteId?: string | null;
  quoteVersion?: number | null;
  baselineVersion?: number | null;
  termsHash?: string | null;
  noCharge?: boolean;
  priceDeltaPence?: number | null;
  costDeltaPence?: number | null;
  minutesDelta?: number | null;
  programmeDays?: number | null;
  blocksInstallation?: boolean;
  affectedWork?: string[];
  clientExplanation?: string | null;
  reversedBy?: string | null;
}

export interface VariationReview {
  id: string;
  projectId: string;
  variationId: string;
  currentRevision: number;
  quoteId?: string | null;
  quoteVersion?: number | null;
  termsHash?: string | null;
  expiresAt?: string | null;
  status?: 'open' | 'accepted' | 'declined' | 'expired' | 'withdrawn' | string;
}

export interface VariationReceipt {
  id: string;
  reviewId?: string | null;
  variationId?: string | null;
  projectId?: string | null;
  revision?: number | null;
  outcome: 'accepted' | 'declined' | string;
  acceptedBy?: 'client' | 'owner_offline' | 'email' | string | null;
  channel?: string | null;
  offlineProcedureApproved?: boolean;
  evidenceRef?: string | null;
  decidedAt?: string | null;
  termsHash?: string | null;
  quoteId?: string | null;
  quoteVersion?: number | null;
}

export interface VariationQuote {
  id: string;
  projectId: string;
  version: number;
  termsHash?: string | null;
  status?: string;
}

export interface AppliedVariation {
  variationId: string;
  reviewRevision: number;
  receiptId: string;
  impactId: string;
  appliedAt: string;
}

export interface VariationContext {
  variation?: VariationRecord | null;
  review?: VariationReview | null;
  receipt?: VariationReceipt | null;
  quote?: VariationQuote | null;
  applied?: AppliedVariation[];
  now?: string;
  ownerApproved?: boolean;
  actor?: { uid?: string; owner?: boolean; role?: string | null; enabled?: boolean; aal?: string | null } | null;
}

export interface VariationImpact {
  id: string;
  variationId: string;
  reviewRevision: number;
  baselineVersion: number | null;
  quoteVersion: number | null;
  projectId: string;
  minutesDelta: number;
  costDeltaPence: number;
  priceDeltaPence: number;
  programmeDays: number;
  noCharge: boolean;
  acceptedReceipt: string;
  affectedWork: string[];
  appliedAt: string;
  revision: number;
  releaseAffectedWork: true;
}

export type ApplyVariationResult =
  | {
      ok: true; outcome: 'applied' | 'replayed' | 'declined';
      impact: VariationImpact | null;
      addendum: Record<string, unknown> | null;
      billingSuggestion: Record<string, unknown> | null;
      releaseAffectedWork: boolean;
      cancelledExtras: boolean;
      originalAgreementRetained: boolean;
      notifyOwner: boolean;
      hold?: undefined;
      code?: undefined;
    }
  | {
      ok: false; outcome: 'held' | 'conflict' | 'denied';
      code: string;
      hold: { code: string; message: string; notifyOwner: boolean; requiresNewReview?: boolean };
      impact: null; addendum: null; billingSuggestion: null;
      releaseAffectedWork: false; cancelledExtras: false; originalAgreementRetained: true;
      notifyOwner: boolean;
    };

const hold = (
  code: string, message: string, notifyOwner = false, requiresNewReview = false
): ApplyVariationResult => ({
  ok: false, outcome: 'held', code, hold: { code, message, notifyOwner, requiresNewReview },
  impact: null, addendum: null, billingSuggestion: null, releaseAffectedWork: false,
  cancelledExtras: false, originalAgreementRetained: true, notifyOwner
});

const signedInt = (value: unknown, fallback = 0): number =>
  Number.isSafeInteger(value) ? value as number : fallback;

/**
 * Apply an evidenced client variation once. A sent email alone never releases
 * work; no-charge corrections still need a dated receipt. Pure function.
 */
export function applyVariation(
  variationId: string, reviewRevision: number, receiptId: string, context: VariationContext = {}
): ApplyVariationResult {
  try {
    if (!safeText(variationId, 120) || !Number.isSafeInteger(reviewRevision) || reviewRevision < 1
      || !safeText(receiptId, 160)) {
      return { ok: false, outcome: 'conflict', code: 'invalid_input',
        hold: { code: 'invalid_input', message: 'Variation, review revision and receipt are required.', notifyOwner: false },
        impact: null, addendum: null, billingSuggestion: null, releaseAffectedWork: false,
        cancelledExtras: false, originalAgreementRetained: true, notifyOwner: false };
    }
    const variation = context.variation;
    if (!variation || variation.id !== variationId) return hold('variation_not_found', 'The variation was not found.');
    if (variation.status === 'declined' || variation.status === 'expired' || variation.status === 'withdrawn') {
      return hold(`variation_${variation.status}`, `The variation is ${variation.status} and cannot release work.`);
    }
    if (variation.reversedBy) return hold('variation_reversed', 'This variation was already reversed.');
    const review = context.review;
    if (!review) return hold('review_not_found', 'The client review was not found.');
    if (review.variationId !== variationId) return hold('project_mismatch', 'The review belongs to a different variation.');
    if (!safeText(variation.projectId, 120) || review.projectId !== variation.projectId) {
      return hold('project_mismatch', 'The review and variation belong to different projects.');
    }
    if (review.currentRevision !== reviewRevision) {
      return hold('stale_review_revision', 'The client review has a newer revision.', false, true);
    }
    if (review.status === 'declined' || review.status === 'expired' || review.status === 'withdrawn') {
      return hold(`review_${review.status}`, `The review is ${review.status}.`, false, review.status === 'expired');
    }
    const now = isIsoDateTime(context.now) ? context.now! : new Date().toISOString();
    if (review.expiresAt) {
      if (!isIsoDateTime(review.expiresAt)) return hold('review_expired', 'The review expiry is not valid.', false, true);
      if (Date.parse(review.expiresAt) <= Date.parse(now)) {
        return hold('review_expired', 'The review has expired and needs a fresh decision.', false, true);
      }
    }
    const receipt = context.receipt;
    if (!receipt || receipt.id !== receiptId) {
      return hold('receipt_missing', 'A matching decision receipt is required before work is released.');
    }
    if (receipt.outcome === 'declined') {
      if (receipt.revision != null && receipt.revision !== reviewRevision) {
        return hold('receipt_revision_mismatch', 'The decline belongs to another review revision.');
      }
      if (receipt.variationId && receipt.variationId !== variationId) {
        return hold('project_mismatch', 'The decline belongs to another variation.');
      }
      return {
        ok: true, outcome: 'declined', impact: null, addendum: null, billingSuggestion: null,
        releaseAffectedWork: false, cancelledExtras: true, originalAgreementRetained: true,
        notifyOwner: Boolean(variation.blocksInstallation)
      };
    }
    if (receipt.outcome !== 'accepted') return hold('client_decision_required', 'The receipt is not an acceptance.');
    if (receipt.reviewId && receipt.reviewId !== review.id) return hold('project_mismatch', 'The receipt belongs to another review.');
    if (receipt.variationId && receipt.variationId !== variationId) return hold('project_mismatch', 'The receipt belongs to another variation.');
    if (receipt.projectId && receipt.projectId !== variation.projectId) return hold('project_mismatch', 'The receipt belongs to another project.');
    if (receipt.revision != null && receipt.revision !== reviewRevision) {
      return hold('receipt_revision_mismatch', 'The receipt is for a different review revision.');
    }
    const acceptedBy = receipt.acceptedBy ?? receipt.channel ?? null;
    const clientAuthorised = acceptedBy === 'client'
      || (acceptedBy === 'owner_offline' && receipt.offlineProcedureApproved === true && Boolean(safeText(receipt.evidenceRef, 300)));
    if (!clientAuthorised) {
      return hold('client_decision_required', 'A sent email alone cannot release work. Record the authorised client decision or approved offline procedure.');
    }
    if (!safeText(receipt.evidenceRef, 300) || !isIsoDateTime(receipt.decidedAt)) {
      return hold('receipt_incomplete', 'The acceptance needs a decision time and evidence reference.');
    }

    const quote = context.quote ?? null;
    if (review.quoteId && quote && review.quoteId !== quote.id) {
      return hold('quote_mismatch', 'The review quote does not match the current quote.', false, true);
    }
    if (quote && quote.projectId !== variation.projectId) {
      return hold('project_mismatch', 'Another project’s quote cannot unlock this work.');
    }
    if (quote && review.quoteVersion != null && quote.version !== review.quoteVersion) {
      return hold('quote_version_changed', 'The quote version changed. A new review is required.', false, true);
    }
    if (variation.quoteId && quote && variation.quoteId !== quote.id) {
      return hold('quote_mismatch', 'The variation references another quote.', false, true);
    }
    if (variation.quoteVersion != null && review.quoteVersion != null && variation.quoteVersion !== review.quoteVersion) {
      return hold('quote_version_changed', 'The variation and review reference different quote versions.', false, true);
    }
    const terms = [variation.termsHash, review.termsHash, receipt.termsHash, quote?.termsHash].filter((value) => value != null);
    if (terms.length > 1 && new Set(terms).size > 1) {
      return hold('terms_changed', 'Commercial terms changed. A fresh review is required.', false, true);
    }
    if (receipt.quoteVersion != null && review.quoteVersion != null && receipt.quoteVersion !== review.quoteVersion) {
      return hold('quote_version_changed', 'The receipt is for a different quote version.', false, true);
    }
    if (receipt.termsHash && review.termsHash && receipt.termsHash !== review.termsHash) {
      return hold('terms_changed', 'The receipt terms do not match the current review.', false, true);
    }

    const prior = (context.applied ?? []).filter((row) => row.variationId === variationId);
    if (prior.length) {
      const exact = prior.find((row) => row.reviewRevision === reviewRevision);
      if (!exact) return hold('already_applied_other_revision', 'A different revision of this variation is already applied.', false, true);
      if (exact.receiptId && exact.receiptId !== receiptId) {
        // An identical accepted revision is idempotent; do not apply twice.
        return {
          ok: true, outcome: 'replayed',
          impact: {
            id: exact.impactId, variationId, reviewRevision, baselineVersion: variation.baselineVersion ?? null,
            quoteVersion: review.quoteVersion ?? variation.quoteVersion ?? null, projectId: variation.projectId,
            minutesDelta: signedInt(variation.minutesDelta), costDeltaPence: signedInt(variation.costDeltaPence),
            priceDeltaPence: variation.noCharge ? 0 : signedInt(variation.priceDeltaPence),
            programmeDays: signedInt(variation.programmeDays), noCharge: Boolean(variation.noCharge),
            acceptedReceipt: receiptId, affectedWork: variation.affectedWork ?? [], appliedAt: exact.appliedAt,
            revision: prior.length, releaseAffectedWork: true
          },
          addendum: null, billingSuggestion: null, releaseAffectedWork: true,
          cancelledExtras: false, originalAgreementRetained: false, notifyOwner: false
        };
      }
      return {
        ok: true, outcome: 'replayed',
        impact: {
          id: exact.impactId, variationId, reviewRevision, baselineVersion: variation.baselineVersion ?? null,
          quoteVersion: review.quoteVersion ?? variation.quoteVersion ?? null, projectId: variation.projectId,
          minutesDelta: signedInt(variation.minutesDelta), costDeltaPence: signedInt(variation.costDeltaPence),
          priceDeltaPence: variation.noCharge ? 0 : signedInt(variation.priceDeltaPence),
          programmeDays: signedInt(variation.programmeDays), noCharge: Boolean(variation.noCharge),
          acceptedReceipt: exact.receiptId, affectedWork: variation.affectedWork ?? [], appliedAt: exact.appliedAt,
          revision: prior.length, releaseAffectedWork: true
        },
        addendum: null, billingSuggestion: null, releaseAffectedWork: true,
        cancelledExtras: false, originalAgreementRetained: false, notifyOwner: false
      };
    }

    const noCharge = variation.noCharge === true;
    const priceDeltaPence = noCharge ? 0 : signedInt(variation.priceDeltaPence);
    if (!noCharge && !Number.isSafeInteger(variation.priceDeltaPence)) {
      return hold('price_missing', 'The variation price is missing.');
    }
    if (priceDeltaPence < 0) return hold('invalid_price', 'A variation price cannot be negative; use a separate agreed reversal.');
    const costDeltaPence = signedInt(variation.costDeltaPence);
    const minutesDelta = signedInt(variation.minutesDelta);
    const programmeDays = signedInt(variation.programmeDays);
    const revision = prior.length + 1;
    const impactId = `impact-${sha256({ variationId, reviewRevision, receiptId }).slice(0, 24)}`;
    const impact: VariationImpact = {
      id: impactId, variationId, reviewRevision,
      baselineVersion: variation.baselineVersion ?? null,
      quoteVersion: review.quoteVersion ?? variation.quoteVersion ?? null,
      projectId: variation.projectId, minutesDelta, costDeltaPence, priceDeltaPence, programmeDays,
      noCharge, acceptedReceipt: receiptId, affectedWork: variation.affectedWork ?? [], appliedAt: now,
      revision, releaseAffectedWork: true
    };
    const addendum = {
      id: `addendum-${sha256({ impactId }).slice(0, 24)}`, variationId, reviewRevision,
      baselineVersion: impact.baselineVersion, quoteVersion: impact.quoteVersion,
      projectId: variation.projectId, noCharge, priceDeltaPence, costDeltaPence, minutesDelta,
      programmeDays, affectedWork: variation.affectedWork ?? [], acceptedOn: now,
      acceptedReceipt: receiptId, evidenceRef: receipt.evidenceRef,
      clientExplanation: safeText(variation.clientExplanation, 2000)
    };
    const billingSuggestion = priceDeltaPence > 0
      ? { amountPence: priceDeltaPence, currency: 'GBP', basis: 'accepted_variation',
          variationId, reviewRevision: impact.quoteVersion, requiresOwnerApproval: true as const, posted: false as const }
      : null;
    return {
      ok: true, outcome: 'applied', impact, addendum, billingSuggestion,
      releaseAffectedWork: true, cancelledExtras: false, originalAgreementRetained: false,
      notifyOwner: Boolean(variation.blocksInstallation)
    };
  } catch {
    return hold('invalid_input', 'The variation could not be applied.');
  }
}

export function noChargeVariationNeedsReceipt(variation: Pick<VariationRecord, 'noCharge'>): boolean {
  return variation.noCharge === true;
}

export function canUnlockWork(result: ApplyVariationResult): boolean {
  return result.ok === true && result.releaseAffectedWork === true
    && (result.outcome === 'applied' || result.outcome === 'replayed');
}
