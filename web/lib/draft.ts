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

export interface AnsweredFact {
  question: string;
  answer: string;
}

const nonAnswerLine = /\b(?:unknown|unclear|unsure|unmeasured|tbc|pending|(?:do not|don't) know|not (?:yet )?(?:known|measured|confirmed|checked|sure|available|decided|provided|supplied)|no (?:data|idea|answer|details)|to be confirmed|n\/a)\b/i;
const ignoredFactWords = new Set([
  'confirmation', 'confirm', 'confirmed', 'clarification', 'clarify', 'clarifying', 'verification', 'verify',
  'detail', 'details', 'information', 'provide', 'whether', 'about', 'correct', 'actual', 'please', 'known',
  'project', 'task'
]);
const factStopWords = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'are', 'was', 'were', 'not', 'but',
  'you', 'your', 'our', 'its', 'their', 'they', 'them', 'there', 'here', 'what', 'when', 'where', 'which',
  'who', 'how', 'why', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must', 'does',
  'did', 'done', 'been', 'being', 'into', 'onto', 'over', 'under', 'than', 'then', 'also', 'any', 'all',
  'some', 'more', 'most', 'other', 'such', 'only', 'just', 'very', 'after', 'before', 'between', 'during',
  'through', 'above', 'below', 'again', 'further', 'once', 'each', 'both', 'few', 'own', 'same', 'too', 'now'
]);

function factWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4 && !factStopWords.has(word) && !ignoredFactWords.has(word))
    .map((word) => word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
}

/**
 * A missing item that only restates a fact John already answered is not a
 * blocker. Only lines with a real answer count: an answer such as "not
 * measured yet" or "unknown" keeps that fact open.
 */
export function withoutAnsweredFacts(missing: readonly string[], answered: readonly AnsweredFact[]): string[] {
  const known = new Set<string>();
  for (const row of answered) {
    for (const line of row.answer.split(/\r?\n/)) {
      if (nonAnswerLine.test(line)) continue;
      for (const word of factWords(line)) known.add(word);
    }
  }
  if (!known.size) return [...missing];
  return missing.filter((item) => {
    const words = [...new Set(factWords(item))];
    return words.length < 2 || !words.every((word) => known.has(word));
  });
}

export interface WorkerFinalInput {
  project: boolean;
  internal: boolean;
  internalDelivered: boolean;
  handoffRequested: boolean;
  handoffQueued: boolean;
  handoffFailed: boolean;
  /** The chat outcome note is posted and nothing is left for the owner. */
  settled?: boolean;
  sections: StudioDraft | null;
}

/**
 * A finished step closes by itself when it handed work on, delivered an
 * internal note to chat, or solved the task with nothing left for the owner.
 * Anything that needs the owner's words or a missing fact stays in review.
 */
export function workerFinalStatus(input: WorkerFinalInput): 'done' | 'review' {
  if (input.settled) return 'done';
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

export function parseDraft(text: string, { internal = false, measurementEvidence, requireIssueEvidence = false,
  answered = [] }: {
  internal?: boolean;
  measurementEvidence?: readonly SuppliedMeasurement[];
  requireIssueEvidence?: boolean;
  answered?: readonly AnsweredFact[];
} = {}): StudioDraft | null {
  try {
    const data = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    if (!data || typeof data.summary !== 'string' || !data.summary.trim() ||
        typeof data.nextAction !== 'string' || !data.nextAction.trim() || typeof data.draft !== 'string' ||
        !Array.isArray(data.missing) || !data.missing.every((item: unknown) => typeof item === 'string')) return null;
    const assumptions = data.assumptions === undefined ? [] : parseProjectAssumptions(data.assumptions);
    if (!assumptions) return null;
    const rawMissing: string[] = data.missing.map((item: string) => item.trim().slice(0, 400)).filter(Boolean);
    const missing: string[] = withoutAnsweredFacts(rawMissing, answered).slice(0, 8);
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
