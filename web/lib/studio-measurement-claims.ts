export interface SuppliedMeasurement {
  id: string;
  revision: number;
  roomId: string;
  metric: string;
  valueMm: number;
}

type Section = 'draft' | 'summary' | 'nextAction';
type ReviewText = Record<Section, string>;
export interface UsedMeasurement extends SuppliedMeasurement {
  section: Section;
  quote: string;
}

export const measurementReviewBlocker = 'Verify the cited room measurement against its current survey before approving this work.';

const sections: readonly Section[] = ['draft', 'summary', 'nextAction'];
const dimension = /\b(?:ceiling|height|width|headroom|clearance|depth|length|dimension|measurement)s?\b/i;
const assurance = /\b(?:verified|confirmed|measured|surveyed|complies|fits)\b/i;
const concept = /\b(?:assumed|provisional|indicative|concept only|not verified|to be measured)\b/i;

function dimensions(text: string) {
  return [...text.matchAll(/\b(\d+(?:[.,]\d+)?)[ \t]*(mm|cm|millimetres?|centimetres?|metres?|m)\b(?!\s*(?:[²³]|\^[23]))/gi)]
    .map((match) => {
      const unit = match[2].toLowerCase();
      const factor = unit === 'mm' || unit.startsWith('milli') ? 1 : unit === 'cm' || unit.startsWith('centi') ? 10 : 1000;
      return { mm: Number(match[1].replace(',', '.')) * factor, start: match.index, end: match.index + match[0].length };
    });
}

function sameMm(a: number, b: number) { return Number.isFinite(a) && Math.abs(a - b) < 1e-7; }

function covers(text: string, ref: UsedMeasurement, token: ReturnType<typeof dimensions>[number]) {
  if (!sameMm(token.mm, ref.valueMm)) return false;
  // Only the matched numeric token within the exact quoted span is bound.
  for (let start = text.indexOf(ref.quote); start !== -1 && start <= token.start; start = text.indexOf(ref.quote, start + 1)) {
    if (token.end <= start + ref.quote.length) return true;
  }
  return false;
}

export function validateMeasurementClaims(raw: unknown, supplied: readonly SuppliedMeasurement[], text: ReviewText, internal: boolean, requireIssueEvidence = false) {
  const byId = new Map(supplied.map((item) => [item.id, item]));
  const claimed = raw === undefined ? [] : raw;
  const references: UsedMeasurement[] = [];
  let malformed = !Array.isArray(claimed) || claimed.length > 24;
  if (Array.isArray(claimed)) for (const item of claimed.slice(0, 24)) {
    if (!item || typeof item !== 'object') { malformed = true; continue; }
    const source = byId.get(item.id);
    const section = sections.find((name) => name === item.section);
    const quote = typeof item.quote === 'string' && item.quote.length <= 220 ? item.quote.trim() : '';
    const quoted = dimensions(quote);
    if (!source || !section || !quote || !text[section].includes(quote)
      || quoted.length !== 1 || !sameMm(quoted[0].mm, source.valueMm) || source.revision !== item.revision
      || source.roomId !== item.roomId || source.metric !== item.metric || source.valueMm !== item.valueMm) {
      malformed = true;
      continue;
    }
    if (!references.some((ref) => ref.id === source.id && ref.section === section && ref.quote === quote)) {
      references.push({ id: source.id, revision: source.revision, roomId: source.roomId,
        metric: source.metric, valueMm: source.valueMm, section, quote });
    }
  }

  const unboundDraft = dimensions(text.draft).some((token) =>
    !references.some((ref) => ref.section === 'draft' && covers(text.draft, ref, token)));
  const bareAssertion = dimension.test(text.draft) && assurance.test(text.draft) &&
    !references.some((ref) => ref.section === 'draft');
  const noIssueEvidence = requireIssueEvidence && !internal && Boolean(text.draft) &&
    !references.some((ref) => ref.section === 'draft');
  const held = malformed || unboundDraft || bareAssertion || noIssueEvidence;
  const keepConcept = internal && !malformed && concept.test(text.draft) && !assurance.test(text.draft);
  return { held, keepConcept, references };
}

export function usedMeasurementDependencies(references: readonly UsedMeasurement[] = []) {
  return [...new Map(references.map(({ id, revision }) => [id, { id, revision }])).values()];
}
