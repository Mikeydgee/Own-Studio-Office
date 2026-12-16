import { isProvisionalProjectText, parseProjectAssumptions, type ProjectAssumption } from './studio-project-context.ts';

export interface StudioDraft {
  summary: string;
  nextAction: string;
  missing: string[];
  draft: string;
  assumptions?: ProjectAssumption[];
  heldForVerification?: true;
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

export function parseDraft(text: string, { internal = false } = {}): StudioDraft | null {
  try {
    const data = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    if (!data || typeof data.summary !== 'string' || !data.summary.trim() ||
        typeof data.nextAction !== 'string' || !data.nextAction.trim() || typeof data.draft !== 'string' ||
        !Array.isArray(data.missing) || !data.missing.every((item: unknown) => typeof item === 'string')) return null;
    const assumptions = data.assumptions === undefined ? [] : parseProjectAssumptions(data.assumptions);
    if (!assumptions) return null;
    const missing = data.missing.map((item: string) => item.trim().slice(0, 400)).filter(Boolean).slice(0, 8);
    const proposed = data.draft.trim();
    const heldForVerification = !internal && Boolean(proposed) &&
      (assumptions.length > 0 || missing.length > 0 || isProvisionalProjectText(proposed));
    return {
      summary: data.summary.trim().slice(0, 1800), nextAction: data.nextAction.trim().slice(0, 600),
      missing,
      draft: heldForVerification ? '' : proposed.slice(0, 10000),
      ...(heldForVerification ? { heldForVerification: true as const } : {}),
      ...(assumptions.length ? { assumptions } : {})
    };
  } catch {
    return null;
  }
}
