import { nationForJurisdiction, type RegulationNation } from './regulation-library.ts';
import { ukProjectSources } from './studio-project-context.ts';

export const ukJurisdictions = {
  'england-other': 'England, outside London', 'england-london': 'Greater London',
  scotland: 'Scotland', wales: 'Wales', 'northern-ireland': 'Northern Ireland'
} as const;
export const projectBuildingTypes = { 'new-home': 'New home', existing: 'Existing dwelling', commercial: 'Commercial or other' } as const;
export type UkJurisdiction = keyof typeof ukJurisdictions;
export type ProjectBuildingType = keyof typeof projectBuildingTypes;
type PlaybookInput = { jurisdiction: UkJurisdiction | null; building: ProjectBuildingType | null; stage: number; forIssue?: boolean; unusualGeometry?: boolean };

const scotlandDomesticUrl = 'https://www.gov.scot/publications/building-standards-technical-handbook-domestic-april-2026-pdf';
const scotlandNonDomesticUrl = 'https://www.gov.scot/publications/building-standards-technical-handbook-non-domestic-april-2026-pdf';
const scotlandApplies = 'April 2026 edition applies to building warrants submitted on or after 6 April 2026; check the handbook edition for the warrant date and any later revisions.';
const walesUrl = 'https://www.gov.wales/building-regulations-approved-documents';
const northernIrelandUrl = 'https://www.finance-ni.gov.uk/articles/building-regulations-technical-booklets';

const references = {
  'england-ndss': {
    label: 'England nationally described space standard', url: ukProjectSources.englandNewHomeSpaceStandard,
    applies: 'Planning only, if adopted locally and applicable to this new dwelling. Not evidence of site height.'
  },
  'london-d6': {
    label: 'Adopted London Plan policy D6', url: ukProjectSources.adoptedLondonPlanD6,
    applies: 'Check the adopted London Plan and relevant borough requirements for the new dwelling, not a consultation draft.'
  },
  'england-k': {
    label: 'England Approved Document K', url: 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k',
    applies: 'Use when relevant for stairs, landings and headroom. It does not set a general room ceiling height.'
  },
  'england-commercial': {
    label: 'England Approved Documents: buildings other than dwellings',
    url: 'https://www.gov.uk/government/collections/approved-documents-and-british-standards',
    applies: 'Check the approved documents for buildings other than dwellings and the work type. House-only rules do not apply to a commercial building.'
  },
  scotland: {
    label: 'Scottish Building Standards technical handbooks', url: scotlandDomesticUrl,
    applies: scotlandApplies
  },
  wales: {
    label: 'Welsh Government building regulations: approved documents', url: walesUrl,
    applies: 'Check the applicable Welsh approved documents for the building use and work type. Do not apply English approved documents in Wales.'
  },
  'northern-ireland': {
    label: 'Northern Ireland building regulations: technical booklets', url: northernIrelandUrl,
    applies: 'Check the appropriate technical booklet and any amendments for the building use. Do not apply England or Scotland guidance in Northern Ireland.'
  }
} as const;

function referenceFor(key: keyof typeof references, building: ProjectBuildingType | null) {
  if (key === 'scotland') {
    return building === 'commercial'
      ? { ...references.scotland, label: 'Scottish Building Standards technical handbook: non-domestic', url: scotlandNonDomesticUrl }
      : references.scotland;
  }
  return references[key];
}

export function ukPlaybook({ jurisdiction, building, stage, forIssue = false, unusualGeometry = false }: PlaybookInput) {
  const isEngland = jurisdiction === 'england-other' || jurisdiction === 'england-london';
  const key: keyof typeof references | null = !jurisdiction || !building ? null : isEngland
    ? building === 'new-home' ? (jurisdiction === 'england-london' ? 'london-d6' : 'england-ndss')
      : building === 'commercial' ? 'england-commercial' : 'england-k'
    : jurisdiction;
  const measureBeforeProceeding = stage >= 2 || forIssue || unusualGeometry;
  const conceptCeilingMm = jurisdiction && building === 'new-home' && stage === 1 && !measureBeforeProceeding ? 2400 : null;
  const summary = !jurisdiction || !building
    ? 'Confirm where this project is and the kind of building before using planning or building standards. Continue unscaled concept work.'
    : measureBeforeProceeding
      ? 'Use a recorded measured survey for dimensioned issue, ordering, joinery or compliance. Check minimum obstruction clearance and floor build-up where they matter.'
      : conceptCeilingMm
        ? 'A flat 2400 mm is a provisional studio convention for concept sketches only; never issue or order from it.'
        : 'Keep options unscaled if the site measurement is unknown. Do not infer headroom from the property’s age or region.';
  return {
    stage, jurisdiction, building, conceptCeilingMm, measureBeforeProceeding, summary,
    references: key ? [{ key, ...referenceFor(key, building) }] : []
  };
}

export interface NationRegulationPack {
  nation: RegulationNation | null;
  nationLabel: string;
  title: string;
  officialUrl: string | null;
  applies: string;
  topics: string[];
}

const nationLabels: Record<RegulationNation, string> = {
  england: 'England', wales: 'Wales', scotland: 'Scotland', 'northern-ireland': 'Northern Ireland'
};

/**
 * The active national regulation pack for a project's jurisdiction and
 * building type. Non-England jurisdictions only ever point at their own
 * devolved handbook or approved document set.
 */
export function nationRegulationPack({ jurisdiction, building }: {
  jurisdiction: UkJurisdiction | string | null;
  building: ProjectBuildingType | string | null;
}): NationRegulationPack {
  const nation = nationForJurisdiction(jurisdiction);
  const isCommercial = building === 'commercial';
  if (!nation) {
    return {
      nation: null, nationLabel: 'Nation not selected', title: 'Confirm the project nation',
      officialUrl: null, applies: 'Choose the project nation and building type before checking regulation guidance.', topics: []
    };
  }
  if (nation === 'england') {
    return {
      nation, nationLabel: nationLabels[nation],
      title: isCommercial ? 'England Approved Documents: buildings other than dwellings' : 'England Approved Documents',
      officialUrl: 'https://www.gov.uk/government/collections/approved-documents-and-british-standards',
      applies: isCommercial
        ? 'Check the approved documents for buildings other than dwellings and the work type. House-only rules do not apply.'
        : 'Check the approved documents for dwellings and the work type. Planning space standards apply only where adopted locally.',
      topics: ['structure', 'fire safety', 'ventilation', 'sanitation', 'stairs and guarding', 'access', 'energy']
    };
  }
  if (nation === 'scotland') {
    return {
      nation, nationLabel: nationLabels[nation],
      title: isCommercial ? 'Scottish Building Standards technical handbook: non-domestic (April 2026)' : 'Scottish Building Standards technical handbook: domestic (April 2026)',
      officialUrl: isCommercial ? scotlandNonDomesticUrl : scotlandDomesticUrl,
      applies: `${scotlandApplies} Check the correct domestic or non-domestic handbook and building warrant date.`,
      topics: ['fire', 'environment and ventilation', 'safety and stairs', 'noise', 'energy', 'access']
    };
  }
  if (nation === 'wales') {
    return {
      nation, nationLabel: nationLabels[nation],
      title: 'Wales building regulations: approved documents',
      officialUrl: walesUrl,
      applies: 'Check the applicable Welsh approved documents for the building use and work type, including transitional provisions. Do not apply English approved documents in Wales.',
      topics: ['structure', 'fire safety', 'ventilation', 'sanitation', 'stairs and guarding', 'access', 'energy']
    };
  }
  return {
    nation, nationLabel: nationLabels[nation],
    title: 'Northern Ireland building regulations: technical booklets',
    officialUrl: northernIrelandUrl,
    applies: 'Check the appropriate Northern Ireland technical booklet and amendments for the building use and work type. Do not apply England or Scotland guidance in Northern Ireland.',
    topics: ['fire safety', 'ventilation', 'sanitation', 'stairs and guarding', 'access', 'energy']
  };
}
