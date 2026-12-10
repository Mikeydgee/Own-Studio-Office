export const decisionKinds = { design: 'Design decision', scope_change: 'Scope change' } as const;
export const decisionOutcomes = { approved: 'Approved', declined: 'Declined', withdrawn: 'Withdrawn' } as const;

export interface DrawingReference {
  id: string;
  drawing_ref: string;
  revision: string;
  voided_at: string | null;
}

export interface ProjectDecision {
  id: string;
  title: string;
  detail: string;
  kind: keyof typeof decisionKinds;
  needed_by: string | null;
  blocks_work: boolean;
  cost_impact_pence: number | null;
  programme_days: number | null;
  status: 'open' | keyof typeof decisionOutcomes;
  outcome_evidence: string | null;
  outcome_on: string | null;
  drawing: DrawingReference | null;
  version: number;
}

export function decisionCostPence(value: string): number | null | undefined {
  if (!value) return null;
  if (!/^[+-]?\d{1,7}(?:\.\d{1,2})?$/.test(value)) return undefined;
  const [pounds, pence = ''] = value.replace(/^[+-]/, '').split('.');
  return (value.startsWith('-') ? -1 : 1) * (Number(pounds) * 100 + Number(pence.padEnd(2, '0')));
}
