export type RegulationNation = 'england' | 'wales' | 'scotland' | 'northern-ireland';

/** Map stored project jurisdiction labels to the regulation library nation. */
export function nationForJurisdiction(jurisdiction: string | null | undefined): RegulationNation | null {
  const key = typeof jurisdiction === 'string' ? jurisdiction.trim().toLowerCase().replaceAll('_', '-') : '';
  if (['england', 'england-other', 'england-london', 'london', 'greater-london'].includes(key)) return 'england';
  if (key === 'scotland' || key === 'scottish') return 'scotland';
  if (key === 'wales' || key === 'welsh' || key === 'wales-other') return 'wales';
  if (key === 'northern-ireland' || key === 'northern ireland' || key === 'ni') return 'northern-ireland';
  return null;
}
export type RegulationBuildingScope = 'domestic' | 'commercial' | 'all';
export type RegulationUseScope = 'residential' | 'commercial' | 'all';
export type RegulationStatus = 'current' | 'superseded' | 'withdrawn';
export type RegulationApprovalState = 'approved' | 'pending' | 'archived';
export type RegulationOfficialDomain =
  | 'www.gov.uk' | 'gov.uk' | 'assets.publishing.service.gov.uk'
  | 'www.gov.scot' | 'gov.scot'
  | 'www.gov.wales' | 'gov.wales'
  | 'www.nidirect.gov.uk' | 'nidirect.gov.uk'
  | 'www.finance-ni.gov.uk' | 'finance-ni.gov.uk';

export interface RegulationSource {
  id: string;
  nation: RegulationNation;
  buildingScope: RegulationBuildingScope;
  useScope: RegulationUseScope;
  topic: string;
  part: string;
  title: string;
  versionLabel: string;
  effectiveDate: string | null;
  status: RegulationStatus;
  officialUrl: string;
  summary: string;
  lastChecked: string;
  approvalState: RegulationApprovalState;
}

export interface RegulationSourceInput {
  id?: string;
  nation: RegulationNation;
  buildingScope: RegulationBuildingScope;
  useScope: RegulationUseScope;
  topic: string;
  part: string;
  title: string;
  versionLabel: string;
  effectiveDate?: string | null;
  status: RegulationStatus;
  officialUrl: string;
  summary: string;
  lastChecked: string;
  approvalState: RegulationApprovalState;
}

export interface RegulationSearchOptions {
  nation?: string;
  building?: 'domestic' | 'commercial' | 'all';
  query?: string;
  limit?: number;
}

const nations: readonly RegulationNation[] = ['england', 'wales', 'scotland', 'northern-ireland'];
const buildingScopes: readonly RegulationBuildingScope[] = ['domestic', 'commercial', 'all'];
const useScopes: readonly RegulationUseScope[] = ['residential', 'commercial', 'all'];
const statuses: readonly RegulationStatus[] = ['current', 'superseded', 'withdrawn'];
const approvalStates: readonly RegulationApprovalState[] = ['approved', 'pending', 'archived'];
const officialDomains = new Set<RegulationOfficialDomain>([
  'www.gov.uk', 'gov.uk', 'assets.publishing.service.gov.uk',
  'www.gov.scot', 'gov.scot', 'www.gov.wales', 'gov.wales',
  'www.nidirect.gov.uk', 'nidirect.gov.uk',
  'www.finance-ni.gov.uk', 'finance-ni.gov.uk'
]);
const controlCharacters = /[\u0000-\u001f\u007f]/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !isoDate.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function cleanText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length < min || text.length > max || controlCharacters.test(text)) return null;
  return text;
}

export function allowedOfficialUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 500 || controlCharacters.test(value)) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && officialDomains.has(url.hostname.toLowerCase() as RegulationOfficialDomain)
      && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** Validate a regulation source before save. Returns plain, specific problems. */
export function validateRegulationSource(input: RegulationSourceInput): string[] {
  const problems: string[] = [];
  if (!input || typeof input !== 'object') return ['The regulation source is missing.'];
  if (input.id !== undefined && (typeof input.id !== 'string' || input.id.length > 80)) problems.push('The source id is not valid.');
  if (!nations.includes(input.nation)) problems.push('Choose a supported UK nation.');
  if (!buildingScopes.includes(input.buildingScope)) problems.push('Choose a valid building scope.');
  if (!useScopes.includes(input.useScope)) problems.push('Choose a valid use scope.');
  if (!cleanText(input.topic, 1, 80)) problems.push('Topic must be 1 to 80 characters without control characters.');
  if (!cleanText(input.part, 1, 40)) problems.push('Part must be 1 to 40 characters without control characters.');
  if (!cleanText(input.title, 1, 180)) problems.push('Title must be 1 to 180 characters without control characters.');
  if (!cleanText(input.versionLabel, 1, 160)) problems.push('Version label must be 1 to 160 characters without control characters.');
  if (input.effectiveDate !== null && input.effectiveDate !== undefined && !validDate(input.effectiveDate)) {
    problems.push('Effective date must be a real date in YYYY-MM-DD form.');
  }
  if (!statuses.includes(input.status)) problems.push('Choose a valid source status.');
  if (!allowedOfficialUrl(input.officialUrl)) problems.push('Use an official HTTPS GOV.UK, devolved government or NI government link.');
  if (!cleanText(input.summary, 1, 800)) problems.push('Summary must be 1 to 800 characters without control characters.');
  if (!validDate(input.lastChecked)) problems.push('Last checked must be a real date in YYYY-MM-DD form.');
  if (!approvalStates.includes(input.approvalState)) problems.push('Choose a valid approval state.');
  return problems;
}

const stopwords = new Set([
  'a', 'an', 'and', 'are', 'approved', 'as', 'at', 'be', 'building', 'buildings', 'by', 'can', 'check',
  'checking', 'design', 'do', 'does', 'document', 'documents', 'domestic', 'england', 'for', 'from', 'home', 'house',
  'how', 'i', 'in', 'is', 'it', 'my', 'need', 'of', 'on', 'or', 'project', 'regulation', 'regulations',
  'should', 'that', 'the', 'this', 'to', 'what', 'when', 'where', 'with', 'work', 'works', 'you', 'your'
]);

function tokens(value: string): string[] {
  return [...new Set(value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(/\s+/)
    .filter((word) => word.length >= 3 && !stopwords.has(word)))]
    .map((word) => word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word);
}

function haystack(source: RegulationSource): string {
  return [source.title, source.topic, source.part, source.summary, source.versionLabel].join(' ').toLowerCase();
}

function compatibleBuilding(source: RegulationSource, building?: string): boolean {
  if (!building || building === 'all') return source.buildingScope === 'domestic' || source.buildingScope === 'commercial' || source.buildingScope === 'all';
  if (building !== 'domestic' && building !== 'commercial') return false;
  if (source.buildingScope !== building && source.buildingScope !== 'all') return false;
  const wantedUse = building === 'domestic' ? 'residential' : 'commercial';
  return source.useScope === wantedUse || source.useScope === 'all';
}

/**
 * Match approved, current sources. Nation is strict: an England source never
 * answers a question for another nation. Empty query lists compatible sources.
 */
export function searchRegulationSources(
  sources: readonly RegulationSource[],
  options: RegulationSearchOptions = {}
): RegulationSource[] {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 4), 1), 20);
  const nation = options.nation && nations.includes(options.nation as RegulationNation)
    ? options.nation as RegulationNation : null;
  if (options.nation && !nation) return [];
  const queryTokens = options.query?.trim() ? tokens(options.query) : [];
  const hasQuery = Boolean(options.query?.trim());
  if (hasQuery && queryTokens.length === 0) return [];
  const scored: { source: RegulationSource; score: number }[] = [];
  for (const source of sources) {
    if (!source || source.approvalState !== 'approved' || source.status !== 'current') continue;
    if (nation && source.nation !== nation) continue;
    if (!compatibleBuilding(source, options.building)) continue;
    let score = 0;
    if (queryTokens.length) {
      const title = source.title.toLowerCase();
      const topicPart = `${source.topic} ${source.part}`.toLowerCase();
      const body = haystack(source);
      for (const token of queryTokens) {
        if (title.includes(token)) score += 5;
        if (topicPart.includes(token)) score += 3;
        if (body.includes(token)) score += 1;
      }
      if (score === 0) continue;
    }
    scored.push({ source, score });
  }
  scored.sort((a, b) => b.score - a.score
    || (a.source.part + a.source.versionLabel + a.source.id).localeCompare(b.source.part + b.source.versionLabel + b.source.id));
  return scored.slice(0, limit).map((row) => row.source);
}

export type RuleStatus = 'pass' | 'fail' | 'needs check' | 'not enough information';

export interface RuleInput {
  value: number;
  unit: string;
  verified: boolean;
  source?: string;
}

export interface RuleResult {
  id: string;
  title: string;
  status: RuleStatus;
  inputValue: number | null;
  limit: string;
  unit: string;
  sourceLabel: string;
  sourceVersion: string;
  sourceUrl: string;
  note: string;
}

export interface RuleDefinition {
  id: string;
  title: string;
  inputKey: string;
  unit: string;
  min?: number;
  max?: number;
  limit: string;
  sourceLabel: string;
  sourceVersion: string;
  sourceUrl: string;
  note: string;
}

const adK = {
  sourceLabel: 'England Approved Document K',
  sourceVersion: '2013 edition',
  sourceUrl: 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k'
} as const;
const adB = {
  sourceLabel: 'England Approved Document B, Volume 1 dwellings',
  sourceVersion: '2019 edition incorporating 2020, 2022, 2025 and 2026 amendments',
  sourceUrl: 'https://www.gov.uk/government/publications/fire-safety-approved-document-b'
} as const;
const adM = {
  sourceLabel: 'England Approved Document M, Volume 1 dwellings',
  sourceVersion: '2015 edition incorporating 2016 amendments, Volume 1 dwellings',
  sourceUrl: 'https://www.gov.uk/government/publications/access-to-and-use-of-buildings-approved-document-m'
} as const;
const adF = {
  sourceLabel: 'England Approved Document F, Volume 1 dwellings',
  sourceVersion: '2021 edition, Volume 1 dwellings',
  sourceUrl: 'https://www.gov.uk/government/publications/ventilation-approved-document-f'
} as const;

/** Small cited England domestic rule pack. Decision support only. */
export const englandDomesticRules: readonly RuleDefinition[] = [
  {
    id: 'stair-rise', title: 'Private stair rise', inputKey: 'stairRiseMm', unit: 'mm', min: 150, max: 220,
    limit: '150 to 220 mm', ...adK, note: 'Private stairs in dwellings. Check the applicable stair type with building control.'
  },
  {
    id: 'stair-going', title: 'Private stair going', inputKey: 'stairGoingMm', unit: 'mm', min: 220, max: 300,
    limit: '220 to 300 mm', ...adK, note: 'Private stairs in dwellings. External tapered steps have different guidance.'
  },
  {
    id: 'stair-headroom', title: 'Stair headroom', inputKey: 'stairHeadroomMm', unit: 'mm', min: 2000,
    limit: 'at least 2000 mm', ...adK, note: 'Loft conversions may use the reduced headroom in Diagram 1.4 of Approved Document K.'
  },
  {
    id: 'balustrade-height-internal', title: 'Internal stair and landing guarding', inputKey: 'guardHeightInternalMm',
    unit: 'mm', min: 900, limit: 'at least 900 mm', ...adK,
    note: 'Guarding is normally 900 mm for stairs, landings and internal floor edges in a single-family dwelling.'
  },
  {
    id: 'balustrade-height-external', title: 'External balcony and roof edge guarding', inputKey: 'guardHeightExternalMm',
    unit: 'mm', min: 1100, limit: 'at least 1100 mm', ...adK,
    note: 'Guarding is normally 1100 mm at external balconies and roof edges.'
  },
  {
    id: 'escape-window-area', title: 'Escape window clear opening area', inputKey: 'escapeWindowAreaM2',
    unit: 'm2', min: 0.33, limit: 'at least 0.33 m2', ...adB,
    note: 'Applies to escape windows in dwellings; check the room and storey conditions in Approved Document B.'
  },
  {
    id: 'escape-window-width', title: 'Escape window clear opening width', inputKey: 'escapeWindowWidthMm',
    unit: 'mm', min: 450, limit: 'at least 450 mm', ...adB, note: 'Measured as part of the clear openable area.'
  },
  {
    id: 'escape-window-height', title: 'Escape window clear opening height', inputKey: 'escapeWindowHeightMm',
    unit: 'mm', min: 450, limit: 'at least 450 mm', ...adB, note: 'Measured as part of the clear openable area.'
  },
  {
    id: 'escape-window-sill', title: 'Escape window sill height', inputKey: 'escapeWindowSillMm',
    unit: 'mm', max: 1100, limit: 'no more than 1100 mm above the floor', ...adB,
    note: 'Approved Document B sets a maximum sill height of 1100 mm for an escape opening, not an 800 mm minimum.'
  },
  {
    id: 'entrance-door-width', title: 'Principal entrance door clear width', inputKey: 'entranceDoorWidthMm',
    unit: 'mm', min: 775, limit: 'at least 775 mm clear opening', ...adM,
    note: 'This applies to the principal entrance door, not every internal door.'
  },
  {
    id: 'purge-ventilation-percent', title: 'Purge ventilation opening area', inputKey: 'purgeOpeningPercent',
    unit: '%', min: 5, limit: 'at least 5% of floor area', ...adF,
    note: '5% (1/20) applies to hinged or pivot windows opening at least 30 degrees and external doors. Openings of 15 to 30 degrees need 10% (1/10).'
  }
] as const;

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

/**
 * Evaluate domestic numeric rules. Missing or unverified inputs never produce
 * pass or fail. A commercial or non-domestic building receives no house-only
 * rules at all.
 */
export function runNumericRules(
  inputs: Record<string, RuleInput | undefined>,
  options: { building?: string | null } = {}
): RuleResult[] {
  const building = typeof options.building === 'string' ? options.building.trim().toLowerCase() : '';
  if (building === 'commercial' || building === 'other' || building === 'non-domestic') return [];
  return englandDomesticRules.map((rule) => {
    const base = {
      id: rule.id, title: rule.title, limit: rule.limit, unit: rule.unit,
      sourceLabel: rule.sourceLabel, sourceVersion: rule.sourceVersion, sourceUrl: rule.sourceUrl
    };
    const input = inputs?.[rule.inputKey];
    if (!input || typeof input.value !== 'number' || !Number.isFinite(input.value)) {
      return { ...base, status: 'not enough information' as const, inputValue: null,
        note: 'No input value was supplied. Ask for it before drawing a conclusion.' };
    }
    if (input.unit.trim().toLowerCase() !== rule.unit.toLowerCase()) {
      return { ...base, status: 'needs check' as const, inputValue: input.value,
        note: `The supplied unit does not match ${rule.unit}. Check the drawing and unit.` };
    }
    if (input.verified !== true) {
      return { ...base, status: 'needs check' as const, inputValue: input.value,
        note: 'The value is not verified against a recorded measurement or approved source. Needs checking before a pass or fail is claimed.' };
    }
    const pass = (rule.min === undefined || input.value >= rule.min) && (rule.max === undefined || input.value <= rule.max);
    return { ...base, status: pass ? 'pass' as const : 'fail' as const, inputValue: input.value, note: rule.note };
  });
}

/** Plain sentence for UI and chat, keeping the exact value, limit and source. */
export function formatRuleResult(result: RuleResult): string {
  const value = result.inputValue === null ? 'no value' : `${formatNumber(result.inputValue)} ${result.unit}`;
  return `${result.title}: ${result.status}. Input ${value}; limit ${result.limit}. Source: ${result.sourceLabel}, ${result.sourceVersion}. ${result.note}`;
}
