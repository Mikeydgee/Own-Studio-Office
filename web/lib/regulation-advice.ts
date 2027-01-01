import type { RegulationSource } from './regulation-library.ts';

export type AdviceNation = 'england' | 'scotland' | 'wales' | 'northern-ireland';
export type AdviceBuilding = 'domestic' | 'commercial';

export interface RegulationAdviceContext {
  isRegulation: boolean;
  missing: string[];
  nation: AdviceNation | null;
  building: AdviceBuilding | null;
  workType: string | null;
}

const regulationQuestion = /\b(?:building\s+(?:regs?|regulations?)|approved\s+documents?|building\s+control|approved\s+inspectors?|planning\s+permission|regulatory|regulations?|compliance|compliant|fire\s+safety|escape\s+(?:window|route|stairs?)|stair\s+(?:rise|going|headroom|pitch)|balustrade|guard(?:ing)?\s+height|door\s+(?:clear\s+)?width|ventilation\s+(?:rate|provision|opening|requirement)|purge\s+ventilation|overheating|electrical\s+safety|accessible\s+(?:wc|toilet|bathroom)|access(?:ibility)?\s+standard|security\s+standard|part\s+[a-q]\b)\b/i;

/** True for a question that asks about a building rule or approval, not general design talk. */
export function isRegulationQuestion(text: string): boolean {
  if (typeof text !== 'string') return false;
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  if (regulationQuestion.test(clean)) return true;
  return /\bpart\s+[a-q]\b/i.test(clean) && /\b(?:require|requirement|limit|maximum|minimum|rule|standard|window|door|stair|wall|ceiling|vent|fire|sound|access|security|drainage|energy)\b/i.test(clean);
}

function cleanNation(value: string | null | undefined): AdviceNation | null {
  const key = (value ?? '').trim().toLowerCase().replaceAll('_', '-');
  if (key === 'england' || key === 'england-other' || key === 'england-london' || key === 'london' || key === 'greater-london') return 'england';
  if (key === 'scotland' || key === 'scottish') return 'scotland';
  if (key === 'wales' || key === 'welsh') return 'wales';
  if (key === 'northern-ireland' || key === 'northern ireland' || key === 'ni') return 'northern-ireland';
  return null;
}

function nationFromQuestion(text: string): AdviceNation | null {
  if (/\bnorthern\s+ireland\b|\bni\b/i.test(text)) return 'northern-ireland';
  if (/\bscotland\b|\bscottish\b/i.test(text)) return 'scotland';
  if (/\bwales\b|\bwelsh\b/i.test(text)) return 'wales';
  if (/\bgreater\s+london\b|\blondon\b/i.test(text)) return 'england';
  if (/\bengland\b|\benglish\b/i.test(text)) return 'england';
  return null;
}

function cleanBuilding(value: string | null | undefined): AdviceBuilding | null {
  const key = (value ?? '').trim().toLowerCase().replaceAll('_', '-');
  if (key === 'commercial') return 'commercial';
  if (key === 'domestic' || key === 'new-home' || key === 'existing' || key === 'residential' || key === 'dwelling') return 'domestic';
  return null;
}

function buildingFromQuestion(text: string): AdviceBuilding | null {
  if (/\b(?:commercial|shop|retail|office|restaurant|cafe|pub|hotel|warehouse|industrial|clinic|salon|studio\s+premises|mixed[- ]use)\b/i.test(text)) return 'commercial';
  if (/\b(?:domestic|dwelling|house|home|flat|maisonette|apartment|bedroom|kitchen|bathroom|loft)\b/i.test(text)) return 'domestic';
  return null;
}

const workTypes: { pattern: RegExp; label: string }[] = [
  { pattern: /\b(?:kitchen)\b/i, label: 'kitchen' },
  { pattern: /\b(?:bathroom|ensuite|en-suite|shower room|wc|toilet)\b/i, label: 'bathroom' },
  { pattern: /\b(?:loft conversion|loft)\b/i, label: 'loft conversion' },
  { pattern: /\b(?:single[- ]storey extension|two[- ]storey extension|extension|rear addition|side return)\b/i, label: 'extension' },
  { pattern: /\b(?:new build|new home|new dwelling|self[- ]build)\b/i, label: 'new build' },
  { pattern: /\b(?:conversion|change of use|renovation|refurbishment|remodel|alteration)\b/i, label: 'conversion or alteration' },
  { pattern: /\b(?:fit[- ]out|commercial fit[- ]out|shop fit|office fit)\b/i, label: 'commercial fit-out' },
  { pattern: /\b(?:stair|staircase|steps|landing|balcony|balustrade|guard)\b/i, label: 'stairs or guarding' },
  { pattern: /\b(?:escape window|fire safety|fire door|means of escape)\b/i, label: 'fire safety' },
  { pattern: /\b(?:ventilation|extract fan|purge ventilation|overheating)\b/i, label: 'ventilation or overheating' },
  { pattern: /\b(?:electrical|consumer unit|socket|lighting circuit)\b/i, label: 'electrical work' },
  { pattern: /\b(?:access|accessible|wheelchair|door width|part m)\b/i, label: 'access' }
];

function workTypeFromQuestion(text: string): string | null {
  return workTypes.find((entry) => entry.pattern.test(text))?.label ?? null;
}

/** Work out which facts are present before matching a regulation source. */
export function regulationAdviceContext({ question, nation, building }: {
  question: string;
  nation?: string | null;
  building?: string | null;
}): RegulationAdviceContext {
  const text = typeof question === 'string' ? question.replace(/\s+/g, ' ').trim() : '';
  const isRegulation = isRegulationQuestion(text);
  const resolvedNation = nationFromQuestion(text) ?? cleanNation(nation);
  const resolvedBuilding = buildingFromQuestion(text) ?? cleanBuilding(building);
  const workType = workTypeFromQuestion(text);
  const missing: string[] = [];
  if (!resolvedNation) missing.push('nation');
  if (!resolvedBuilding) missing.push('building use');
  if (!workType) missing.push('work type');
  return { isRegulation, missing, nation: resolvedNation, building: resolvedBuilding, workType };
}

function sourceLabel(source: RegulationSource): string {
  const part = source.part.trim();
  return `${part ? `${part} ` : ''}${source.title} (${source.versionLabel})`;
}

/** Bounded prompt guidance with exact source labels, versions and cautious wording. */
export function regulationGuidance(sources: RegulationSource[]): string {
  const rows = (Array.isArray(sources) ? sources : [])
    .filter((source) => source && typeof source.title === 'string' && typeof source.officialUrl === 'string')
    .slice(0, 4);
  const decisionSupport = 'This is decision support, not a compliance certificate. Check with building control or an approved inspector.';
  if (!rows.length) {
    return `No approved source in the library matches this question. Do not invent a rule, threshold or citation. Say it is not in the library, ask for any missing nation, building use or work type, and note this is decision support only. ${decisionSupport}`;
  }
  const lines = rows.map((source, index) => {
    const summary = (source.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 320);
    return `${index + 1}. ${sourceLabel(source)}. ${summary} Official source: ${source.officialUrl}`;
  });
  return [
    'Use only these approved regulation sources. Cite the source label and version for every point.',
    'Use cautious wording: say a design may not comply or needs checking. Never say it complies or is approved.',
    'Do not invent a rule, limit or citation. If the sources do not answer the question, say it is not in the library.',
    'Ask for the nation, building use or work type when they are missing. Do not use an England source for Scotland, Wales or Northern Ireland.',
    ...lines,
    decisionSupport
  ].join('\n');
}

/** Deterministic reply when no approved source matches. */
export function notInLibraryReply(missing: string[] = []): string {
  const gaps = (Array.isArray(missing) ? missing : []).filter((item) =>
    typeof item === 'string' && ['nation', 'building use', 'work type'].includes(item.trim().toLowerCase()));
  const ask = gaps.length
    ? `Tell me the ${gaps.join(', ')} so I can check the right source.`
    : 'I can check again if you tell me the nation, building use and work type.';
  return `I do not have an approved source in the library for that, so I cannot give you a rule or limit. ${ask} Nothing is invented here. This is decision support only. Check with building control or an approved inspector before you rely on it.`;
}
