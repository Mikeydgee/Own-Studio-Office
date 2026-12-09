export interface StudioDraft {
  summary: string;
  nextAction: string;
  missing: string[];
  draft: string;
}

export function parseDraft(text: string): StudioDraft | null {
  try {
    const data = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    if (!data || typeof data.summary !== 'string' || !data.summary.trim() ||
        typeof data.nextAction !== 'string' || !data.nextAction.trim() || typeof data.draft !== 'string' ||
        !Array.isArray(data.missing) || !data.missing.every((item: unknown) => typeof item === 'string')) return null;
    return {
      summary: data.summary.trim().slice(0, 1800), nextAction: data.nextAction.trim().slice(0, 600),
      missing: data.missing.map((item: string) => item.trim().slice(0, 400)).filter(Boolean).slice(0, 8),
      draft: data.draft.trim().slice(0, 10000)
    };
  } catch {
    return null;
  }
}
