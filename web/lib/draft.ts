import { measurementReviewBlocker, validateMeasurementClaims, type SuppliedMeasurement, type UsedMeasurement } from './studio-measurement-claims.ts';
import { parseProjectAssumptions, type ProjectAssumption } from './studio-project-context.ts';

export interface StudioDraft {
  summary: string;
  nextAction: string;
  missing: string[];
  draft: string;
  assumptions?: ProjectAssumption[];
  heldForVerification?: true;
  measurementReferences?: UsedMeasurement[];
}

export interface WorkerFinalInput {
  project: boolean;
  internal: boolean;
  internalDelivered: boolean;
  handoffRequested: boolean;
  handoffQueued: boolean;
  handoffFailed: boolean;
  sections: StudioDraft | null;
}

/**
 * A finished step closes by itself when it handed work on, delivered an
 * internal note to chat, or solved the task with nothing left for the owner.
 * Anything that needs the owner's words or a missing fact stays in review.
 */
export function workerFinalStatus(input: WorkerFinalInput): 'done' | 'review' {
  if (input.project) return 'review';
  if (input.handoffFailed || input.handoffRequested) return input.handoffQueued && !input.handoffFailed ? 'done' : 'review';
  if (input.sections?.heldForVerification || input.sections?.assumptions?.length || input.sections?.missing.length) return 'review';
  if (input.internal) return input.internalDelivered ? 'done' : 'review';
  if (input.sections && !input.sections.draft.trim() && input.sections.missing.length === 0) return 'done';
  return 'review';
}

/** A fallback for explicit unverified measurement claims, not a test on ordinary email words. */
function isUnverifiedDraftClaim(draft: string): boolean {
  return /\b(?:provisional|assumed|unmeasured|unverified)\s+(?:(?:ceiling|room|finished|clear)\s+)?(?:height|width|depth|dimension|headroom|measurement)s?\b/i.test(draft)
    || (/\b\d+(?:[.,]\d+)?\s*(?:mm|cm|metres?|m)\b/i.test(draft) &&
      /\b(?:pending|subject to|until)\b[^.!?\n]{0,60}\b(?:measured survey|site survey|site measurement|measurements? (?:are )?(?:verified|confirmed))\b/i.test(draft));
}

export function parseDraft(text: string, { internal = false, measurementEvidence, requireIssueEvidence = false }: {
  internal?: boolean;
  measurementEvidence?: readonly SuppliedMeasurement[];
  requireIssueEvidence?: boolean;
} = {}): StudioDraft | null {
  try {
    const data = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    if (!data || typeof data.summary !== 'string' || !data.summary.trim() ||
        typeof data.nextAction !== 'string' || !data.nextAction.trim() || typeof data.draft !== 'string' ||
        !Array.isArray(data.missing) || !data.missing.every((item: unknown) => typeof item === 'string')) return null;
    const assumptions = data.assumptions === undefined ? [] : parseProjectAssumptions(data.assumptions);
    if (!assumptions) return null;
    const missing: string[] = data.missing.map((item: string) => item.trim().slice(0, 400)).filter(Boolean).slice(0, 8);
    const review = { summary: data.summary.trim().slice(0, 1800), nextAction: data.nextAction.trim().slice(0, 600),
      draft: data.draft.trim().slice(0, 10000) };
    const measurements = measurementEvidence && validateMeasurementClaims(data.measurementReferences, measurementEvidence, review, internal, requireIssueEvidence);
    const heldForVerification = measurements?.held || (!internal && Boolean(review.draft) &&
      (assumptions.length > 0 || missing.length > 0 || isUnverifiedDraftClaim(review.draft)));
    return {
      ...review,
      missing: measurements?.held ? [measurementReviewBlocker, ...missing.filter((item) => item !== measurementReviewBlocker)].slice(0, 8) : missing,
      draft: heldForVerification && !measurements?.keepConcept ? '' : review.draft,
      ...(measurements?.references.length ? { measurementReferences: measurements.references } : {}),
      ...(heldForVerification ? { heldForVerification: true as const } : {}),
      ...(assumptions.length ? { assumptions } : {})
    };
  } catch {
    return null;
  }
}
