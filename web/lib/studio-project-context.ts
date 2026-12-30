import type { Project } from './project.ts';

export function studioProjectContextPilot(value?: string): boolean {
  return value === 'true';
}

export const projectEvidencePolicy = `Separate established evidence, provisional concept assumptions and actual blockers. Never present a placeholder as a measured or approved fact or store it in shared fact memory.
Continue reversible internal work whenever it can safely move forward. Label a provisional assumption next to the work it affects, say how to verify it, and note which drawings, specifications or drafts must be checked again when the fact arrives. Ask one focused question only if information is needed for the next consequential step and cannot be gathered from the scoped brief, files or responsible studio role. Specify the step it holds up. Do not repeat a question already answered. A correction supersedes the assumption; identify the affected work, route it back for recheck and leave it unapproved.
For UK projects use UK English, metric dimensions and the actual jurisdiction. Base compliance claims on a verified current primary source for that place and project, cite it, and distinguish adopted rules from draft policy and studio assumptions. Do not invent regional or period averages. The England NDSS is a planning standard for applicable new homes, not a site measurement, a UK-wide building rule or a general average. The adopted London Plan's new-home standard differs. Verify the local authority and project scope where relevant; do not apply English planning guidance to Scotland, Wales or Northern Ireland.
For a reversible space concept only, a flat 2.4 m ceiling may be a studio working assumption when it helps and there is no hint of an atypical ceiling. It is not measured data or a national average. If there are slopes, beams, bulkheads, floor build-up, a conversion, or uncertainty around a period property's geometry, do not guess headroom from its age or postcode. Ask for finished floor to ceiling and minimum clear heights at obstructions before dimensioned issue, fitted joinery, ordering or compliance decisions.
Provisional work stays internal. No send, publish, order, financial commitment or approval on the strength of an assumption. Do not claim you performed an action without a system result.`;

export const ukProjectSources = {
  englandNewHomeSpaceStandard: 'https://www.gov.uk/government/publications/technical-housing-standards-nationally-described-space-standard/technical-housing-standards-nationally-described-space-standard',
  adoptedLondonPlanD6: 'https://www.london.gov.uk/programmes-strategies/planning/london-plan/the-london-plan-2021-online/chapter-3-design/'
} as const;

const idPart = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const deskProjectReference = new RegExp(
  `(?:^|[\\s(\\[<])(?:https://(?:own-studio-desk|studio-desk-staging)\\.vercel\\.app)?/projects/(${idPart})(?=$|[\\s?#),.>\\]])`, 'gi'
);

export function projectReferences(input: string): string[] {
  return [...new Set(Array.from(input.matchAll(deskProjectReference), (match) => match[1].toLowerCase()))];
}

const provisionalPattern = /\b(?:assum(?:e|ed|ing|ption)|provisional(?:ly)?|placeholder|unverified|unconfirmed|not (?:agreed|confirmed|verified|measured)|subject to|for (?:illustration|concept) only|indicative(?:ly)?|ballpark|rough(?:ly)?|approx(?:imate(?:ly)?)?|estimate[ds]?|to (?:check|confirm|verify|measure)|tbc|circa|allow for now)\b|~\s*\d/i;
export const isProvisionalProjectText = (text: string) => provisionalPattern.test(text);

/** The extraction model can cite a substring, but cannot quote only the figure to drop its qualification. */
/** Text with each whitespace run collapsed to one space, and where each character came from. */
function looseText(value: string) {
  let text = '';
  const index: number[] = [];
  for (let at = 0; at < value.length; at += 1) {
    if (/\s/.test(value[at])) {
      if (text && text[text.length - 1] !== ' ') { text += ' '; index.push(at); }
    } else { text += value[at]; index.push(at); }
  }
  return { text, index };
}

export function isEstablishedProjectQuote(brief: string, evidence: string): boolean {
  if (!evidence || isProvisionalProjectText(evidence)) return false;
  // A quote can cross a soft line break in an email. Match its words and
  // punctuation exactly, but treat any run of whitespace as one space.
  const needle = evidence.replace(/\s+/g, ' ').trim();
  if (!needle) return false;
  const haystack = looseText(brief);
  for (let hit = haystack.text.indexOf(needle); hit >= 0; hit = haystack.text.indexOf(needle, hit + needle.length)) {
    const start = haystack.index[hit];
    const end = haystack.index[hit + needle.length - 1] + 1;
    const lineStart = brief.lastIndexOf('\n', start - 1) + 1;
    const lineEnd = brief.indexOf('\n', end);
    const line = brief.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
    // Context around the entire contiguous source quote, not the clipped evidence alone.
    if (!isProvisionalProjectText(line)) return true;
  }
  return false;
}

export interface ProjectAssumption { statement: string; verify: string; affects: string }

export function parseProjectAssumptions(value: unknown): ProjectAssumption[] | null {
  if (!Array.isArray(value) || value.length > 6) return null;
  const rows: ProjectAssumption[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const { statement, verify, affects } = row as Record<string, unknown>;
    if (typeof statement !== 'string' || typeof verify !== 'string' || typeof affects !== 'string') return null;
    const item = { statement: statement.trim(), verify: verify.trim(), affects: affects.trim() };
    if (Object.values(item).some((part) => !part || part.length > 300)) return null;
    rows.push(item);
  }
  return rows;
}

/** Compact snapshot, not proof that a record, appendix or site measurement is correct. */
export type ProjectBriefRow = Pick<Project, 'id' | 'title' | 'project_type' | 'version' |
  'description' | 'rooms' | 'location' | 'signoff_status' | 'current_stage' | 'budget' | 'budget_label' | 'target_date'>;

export const projectBriefColumns = 'id,title,project_type,version,description,rooms,location,signoff_status,current_stage,budget,budget_label,target_date';

export function scopedProjectBrief(project: ProjectBriefRow) {
  return {
    id: project.id,
    path: `/projects/${project.id}`,
    title: project.title,
    version: project.version,
    type: project.project_type,
    signoff: project.signoff_status,
    stageIndex: project.current_stage,
    recordedDetails: {
      description: project.description?.slice(0, 550),
      rooms: project.rooms.slice(0, 12),
      location: project.location,
      budget: project.budget,
      budgetScope: project.budget_label,
      targetDate: project.target_date
    },
    // Never infer compliance, active approvals or site dimensions from these records.
    dimensions: 'Use explicitly evidenced on-site measurements; this snapshot does not verify dimensions.'
  };
}
