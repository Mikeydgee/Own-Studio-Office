/**
 * Commercial building-use topic checks. These are prompts to check the
 * applicable approved document, not numeric house-only rules. They never
 * assert compliance and never run the domestic stair, guard or escape-window
 * thresholds.
 */

export const commercialBuildingUses = {
  dwelling: 'Dwelling',
  offices: 'Offices',
  shop: 'Shop or retail',
  restaurant: 'Restaurant or cafe',
  hotel: 'Hotel',
  assembly: 'Assembly and leisure',
  industrial: 'Industrial',
  storage: 'Storage and warehousing',
  other: 'Other commercial'
} as const;

export const commercialWorkTypes = {
  'new-build': 'New build',
  extension: 'Extension',
  alteration: 'Alteration',
  'fit-out': 'Fit-out',
  conversion: 'Conversion or change of use',
  repair: 'Repair or maintenance'
} as const;

export type CommercialBuildingUse = keyof typeof commercialBuildingUses;
export type CommercialWorkType = keyof typeof commercialWorkTypes;
export type CommercialTopic = 'access' | 'escape' | 'fire safety' | 'ventilation' | 'sanitation';

export interface CommercialDesignInputs {
  buildingUse?: string | null;
  workType?: string | null;
  storeyCount?: number | null;
  buildingHeightM?: number | null;
}

export interface CommercialCheckResult {
  id: string;
  topic: CommercialTopic;
  title: string;
  status: 'needs check' | 'not enough information';
  missing: string[];
  sourceLabel: string;
  sourceVersion: string;
  sourceUrl: string;
  note: string;
  houseOnly: false;
}

const decisionSupport = 'Decision support only. Check with building control or an approved inspector.';
const collectionVersion = 'Current edition for buildings other than dwellings (check the current version and transitional provisions; last checked 1 January 2027)';

const sources: Record<CommercialTopic, {
  id: string; title: string; sourceLabel: string; sourceVersion: string; sourceUrl: string; guidance: string;
}> = {
  access: {
    id: 'commercial-access',
    title: 'Commercial access and use',
    sourceLabel: 'England Approved Document M, Volume 2: buildings other than dwellings',
    sourceVersion: collectionVersion,
    sourceUrl: 'https://www.gov.uk/government/publications/access-to-and-use-of-buildings-approved-document-m',
    guidance: 'Check the access route, principal entrance, sanitary facilities and use of the building against the approved document for buildings other than dwellings.'
  },
  escape: {
    id: 'commercial-escape',
    title: 'Commercial means of escape',
    sourceLabel: 'England Approved Document B, Volume 2: buildings other than dwellings',
    sourceVersion: collectionVersion,
    sourceUrl: 'https://www.gov.uk/government/publications/fire-safety-approved-document-b',
    guidance: 'Check the means of escape, travel distances, exits and fire doors against the approved document for buildings other than dwellings.'
  },
  'fire safety': {
    id: 'commercial-fire-safety',
    title: 'Commercial fire safety',
    sourceLabel: 'England Approved Document B, Volume 2: buildings other than dwellings',
    sourceVersion: collectionVersion,
    sourceUrl: 'https://www.gov.uk/government/publications/fire-safety-approved-document-b',
    guidance: 'Check fire spread, compartmentation, external walls and access for firefighting against the approved document for buildings other than dwellings.'
  },
  ventilation: {
    id: 'commercial-ventilation',
    title: 'Commercial ventilation',
    sourceLabel: 'England Approved Document F, Volume 2: buildings other than dwellings',
    sourceVersion: collectionVersion,
    sourceUrl: 'https://www.gov.uk/government/publications/ventilation-approved-document-f',
    guidance: 'Check the ventilation strategy, extract provision and air quality against the approved document for buildings other than dwellings.'
  },
  sanitation: {
    id: 'commercial-sanitation',
    title: 'Commercial sanitation',
    sourceLabel: 'England Approved Document G: sanitation, hot water safety and water efficiency',
    sourceVersion: collectionVersion,
    sourceUrl: 'https://www.gov.uk/government/publications/sanitation-hot-water-safety-and-water-efficiency-approved-document-g',
    guidance: 'Check sanitary provision, hot water safety and water efficiency against the approved document for the building use.'
  }
};

const topicOrder: CommercialTopic[] = ['access', 'escape', 'fire safety', 'ventilation', 'sanitation'];
const requiredByTopic: Record<CommercialTopic, string[]> = {
  access: ['building use', 'building height', 'storey count'],
  escape: ['building use', 'building height', 'storey count'],
  'fire safety': ['building use', 'building height', 'storey count'],
  ventilation: ['building use', 'storey count'],
  sanitation: ['building use', 'storey count']
};

function validUse(value: unknown): value is CommercialBuildingUse {
  return typeof value === 'string' && Object.hasOwn(commercialBuildingUses, value);
}

function validWorkType(value: unknown): value is CommercialWorkType {
  return typeof value === 'string' && Object.hasOwn(commercialWorkTypes, value);
}

function validStoreys(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 200;
}

function validHeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.1 && value <= 2000;
}

/** Validate optional commercial design inputs from a form or saved record. */
export function validateCommercialInputs(input: CommercialDesignInputs): string[] {
  const problems: string[] = [];
  if (!input || typeof input !== 'object') return ['Commercial design inputs are missing.'];
  if (input.buildingUse !== null && input.buildingUse !== undefined && !validUse(input.buildingUse)) {
    problems.push('Choose a valid commercial building use.');
  }
  if (input.workType !== null && input.workType !== undefined && !validWorkType(input.workType)) {
    problems.push('Choose a valid work type.');
  }
  if (input.storeyCount !== null && input.storeyCount !== undefined && !validStoreys(input.storeyCount)) {
    problems.push('Storey count must be a whole number between 1 and 200.');
  }
  if (input.buildingHeightM !== null && input.buildingHeightM !== undefined && !validHeight(input.buildingHeightM)) {
    problems.push('Building height must be between 0.1 and 2000 metres.');
  }
  return problems;
}

/**
 * Run the five commercial topic checks. Missing building use, height or
 * storey count returns "not enough information" and names the field to ask
 * for. House-only numeric rules are never returned.
 */
export function runCommercialChecks(input: CommercialDesignInputs): CommercialCheckResult[] {
  const use = validUse(input?.buildingUse) ? input.buildingUse : null;
  const storeys = validStoreys(input?.storeyCount) ? input.storeyCount : null;
  const height = validHeight(input?.buildingHeightM) ? input.buildingHeightM : null;
  const workType = validWorkType(input?.workType) ? input.workType : null;
  const facts: Record<string, string | null> = {
    'building use': use,
    'storey count': storeys === null ? null : String(storeys),
    'building height': height === null ? null : `${height} m`,
    'work type': workType
  };
  return topicOrder.map((topic) => {
    const source = sources[topic];
    const missing = requiredByTopic[topic].filter((field) => facts[field] === null);
    if (missing.length) {
      const ask = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
      return {
        id: source.id,
        topic,
        title: source.title,
        status: 'not enough information' as const,
        missing,
        sourceLabel: source.sourceLabel,
        sourceVersion: source.sourceVersion,
        sourceUrl: source.sourceUrl,
        note: `Ask for ${ask} before checking ${topic} for this commercial building. ${decisionSupport}`,
        houseOnly: false as const
      };
    }
    return {
      id: source.id,
      topic,
      title: source.title,
      status: 'needs check' as const,
      missing: [],
      sourceLabel: source.sourceLabel,
      sourceVersion: source.sourceVersion,
      sourceUrl: source.sourceUrl,
      note: `${source.guidance} Inputs: ${commercialBuildingUses[use as CommercialBuildingUse]}, ${storeys} ${storeys === 1 ? 'storey' : 'storeys'}, ${height} m high${workType ? `, ${commercialWorkTypes[workType as CommercialWorkType].toLowerCase()}` : ''}. This is a topic check, not a house-only numeric rule and not a compliance certificate. ${decisionSupport}`,
      houseOnly: false as const
    };
  });
}

/** True when a building type or use must not receive house-only rules. */
export function isCommercialBuilding(buildingType?: string | null, buildingUse?: string | null): boolean {
  if (buildingType === 'commercial' || buildingType === 'other' || buildingType === 'non-domestic') return true;
  if (typeof buildingUse === 'string' && buildingUse.trim() && buildingUse !== 'dwelling') return true;
  return false;
}
