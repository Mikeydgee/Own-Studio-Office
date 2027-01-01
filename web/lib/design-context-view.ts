import { nationRegulationPack, projectBuildingTypes, ukJurisdictions, ukPlaybook, type ProjectBuildingType, type UkJurisdiction } from './studio-uk-playbooks.ts';
import {
  commercialBuildingUses, commercialWorkTypes, runCommercialChecks, type CommercialDesignInputs
} from './commercial-checks.ts';

export interface DesignContextInput {
  design: {
    jurisdiction?: string | null;
    building_type?: string | null;
    building_use?: string | null;
    work_type?: string | null;
    storey_count?: number | string | null;
    building_height_m?: number | string | null;
  } | null;
  projectStage: number;
  unusualGeometry: boolean;
}

export type DesignContextView = {
  jurisdiction: UkJurisdiction | null;
  building: ProjectBuildingType | null;
  buildingLabel: string;
  buildingUse: string | null;
  workType: string | null;
  storeyCount: number | null;
  buildingHeightM: number | null;
  playbook: ReturnType<typeof ukPlaybook>;
  activePack: ReturnType<typeof nationRegulationPack> | null;
  commercialInputs: CommercialDesignInputs;
  commercialChecks: ReturnType<typeof runCommercialChecks>;
  decisionSupport: string;
};

function cleanKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  return key && key.length <= 80 ? key : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function validOption(options: Record<string, string>, value: unknown): string | null {
  const key = cleanKey(value);
  return key && Object.hasOwn(options, key) ? key : null;
}

/**
 * Defensive view of design inputs, the active nation playbook and commercial
 * topic checks. Unknown stored values become null rather than assertions.
 */
export function designContextView(input: DesignContextInput): DesignContextView {
  const design = input?.design && typeof input.design === 'object' ? input.design : null;
  const jurisdictionKey = cleanKey(design?.jurisdiction);
  const jurisdiction = jurisdictionKey && Object.hasOwn(ukJurisdictions, jurisdictionKey)
    ? jurisdictionKey as UkJurisdiction : null;
  const buildingKey = cleanKey(design?.building_type);
  const building = buildingKey && Object.hasOwn(projectBuildingTypes, buildingKey)
    ? buildingKey as ProjectBuildingType : null;
  const buildingUse = validOption(commercialBuildingUses as Record<string, string>, design?.building_use);
  const workType = validOption(commercialWorkTypes as Record<string, string>, design?.work_type);
  const storeyValue = toFiniteNumber(design?.storey_count);
  const storeyCount = storeyValue !== null && Number.isInteger(storeyValue) && storeyValue >= 1 && storeyValue <= 200
    ? storeyValue : null;
  const heightValue = toFiniteNumber(design?.building_height_m);
  const buildingHeightM = heightValue !== null && heightValue >= 0.1 && heightValue <= 2000
    ? Number(heightValue.toFixed(2)) : null;
  const stage = typeof input?.projectStage === 'number' && Number.isFinite(input.projectStage)
    ? Math.trunc(input.projectStage) : 0;
  const unusualGeometry = input?.unusualGeometry === true;

  const playbook = ukPlaybook({ jurisdiction, building, stage, unusualGeometry });
  const activePack = jurisdiction && building ? nationRegulationPack({ jurisdiction, building }) : null;
  const commercialInputs: CommercialDesignInputs = {
    buildingUse, workType, storeyCount, buildingHeightM
  };
  const commercialChecks = building === 'commercial' ? runCommercialChecks(commercialInputs) : [];
  return {
    jurisdiction,
    building,
    buildingLabel: building ? projectBuildingTypes[building] : 'Not recorded',
    buildingUse,
    workType,
    storeyCount,
    buildingHeightM,
    playbook,
    activePack,
    commercialInputs,
    commercialChecks,
    decisionSupport: 'Decision support. Check with building control or your verifier.'
  };
}
