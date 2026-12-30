import { ukProjectSources } from './studio-project-context.ts';

export const ukJurisdictions = {
  'england-other': 'England, outside London', 'england-london': 'Greater London',
  scotland: 'Scotland', wales: 'Wales', 'northern-ireland': 'Northern Ireland'
} as const;
export const projectBuildingTypes = { 'new-home': 'New home', existing: 'Existing dwelling', commercial: 'Commercial or other' } as const;
export type UkJurisdiction = keyof typeof ukJurisdictions;
export type ProjectBuildingType = keyof typeof projectBuildingTypes;
type PlaybookInput = { jurisdiction: UkJurisdiction | null; building: ProjectBuildingType | null; stage: number; forIssue?: boolean; unusualGeometry?: boolean };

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
  scotland: {
    label: 'Scottish Building Standards technical handbooks', url: 'https://www.gov.scot/collections/building-standards/',
    applies: 'Pick the correct domestic or non-domestic version and warrant period; do not apply English planning requirements.'
  },
  wales: {
    label: 'Welsh Government building regulations', url: 'https://www.gov.wales/building-regulations',
    applies: 'Check the applicable Welsh approved documents and any scheme-specific housing standards.'
  },
  'northern-ireland': {
    label: 'Northern Ireland building regulations and technical booklets', url: 'https://www.finance-ni.gov.uk/topics/building-regulations-and-energy-efficiency-buildings/building-regulations',
    applies: 'Check the appropriate technical booklet and any applicable social housing funding conditions.'
  }
} as const;

export function ukPlaybook({ jurisdiction, building, stage, forIssue = false, unusualGeometry = false }: PlaybookInput) {
  const isEngland = jurisdiction === 'england-other' || jurisdiction === 'england-london';
  const key: keyof typeof references | null = !jurisdiction || !building ? null : isEngland
    ? building === 'new-home' ? (jurisdiction === 'england-london' ? 'london-d6' : 'england-ndss') : 'england-k'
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
    references: key ? [{ key, ...references[key] }] : []
  };
}
