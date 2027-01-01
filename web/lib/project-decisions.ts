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

const signedPounds = new Intl.NumberFormat('en-GB', {
  style: 'currency', currency: 'GBP', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2
});

export function formatProjectPounds(pence: number) {
  return signedPounds.format(pence / 100);
}

export type DecisionTone = 'urgent' | 'attention' | 'info' | 'clear';

export interface DecisionImpact {
  cost: string;
  programme: string;
  /** True when the cost or programme impact is still blank (not confirmed). */
  unconfirmed: boolean;
}

/** Blank impact means unconfirmed. Zero is a recorded answer: no extra cost or time. */
export function decisionImpact(costImpactPence: number | null, programmeDays: number | null): DecisionImpact {
  const cost = costImpactPence === null ? 'Cost impact to confirm'
    : costImpactPence === 0 ? 'No extra cost'
    : costImpactPence > 0 ? `${formatProjectPounds(costImpactPence)} extra cost`
    : `${formatProjectPounds(costImpactPence).replace('-', '')} saving`;
  const programme = programmeDays === null ? 'Programme impact to confirm'
    : programmeDays === 0 ? 'No extra time'
    : programmeDays > 0 ? `+${programmeDays} working ${Math.abs(programmeDays) === 1 ? 'day' : 'days'}`
    : `${programmeDays} working ${Math.abs(programmeDays) === 1 ? 'day' : 'days'}`;
  return { cost, programme, unconfirmed: costImpactPence === null || programmeDays === null };
}

export interface DecisionGuidance {
  overdue: boolean;
  blocking: boolean;
  statusLabel: string;
  tone: DecisionTone;
  who: 'owner' | 'staff' | 'nobody';
  ownerOnly: boolean;
  nextStep: string;
  action: string | null;
  evidenceNeeded: string | null;
  impact: DecisionImpact;
}

/** Plain next step, waiter and impact wording for one decision. */
export function decisionGuidance(
  decision: Pick<ProjectDecision, 'status' | 'blocks_work' | 'needed_by' | 'cost_impact_pence' | 'programme_days' | 'outcome_evidence'>,
  today: string,
  owner: boolean
): DecisionGuidance {
  const open = decision.status === 'open';
  const overdue = open && decision.needed_by !== null && decision.needed_by < today;
  const blocking = open && decision.blocks_work;
  const impact = decisionImpact(decision.cost_impact_pence, decision.programme_days);
  if (decision.status !== 'open') {
    return {
      overdue: false, blocking: false, statusLabel: decisionOutcomes[decision.status],
      tone: decision.status === 'approved' ? 'clear' : 'info', who: 'nobody', ownerOnly: false,
      nextStep: 'No action needed. The outcome and evidence are recorded.', action: null,
      evidenceNeeded: decision.outcome_evidence, impact
    };
  }
  const statusLabel = blocking ? (overdue ? 'Overdue blocker' : 'Blocking work') : overdue ? 'Overdue' : 'Open';
  return {
    overdue, blocking, statusLabel,
    tone: overdue || blocking ? 'urgent' : 'attention',
    who: 'owner', ownerOnly: true,
    nextStep: owner
      ? 'Record the client outcome, its date and the evidence.'
      : 'Keep the entry current and follow up the decision. The studio owner records the outcome.',
    action: owner ? 'Record outcome' : 'Edit decision',
    evidenceNeeded: blocking
      ? 'Client approval, decline or withdrawal evidence is needed to unblock work.'
      : 'Client approval, decline or withdrawal evidence is needed to close this entry.',
    impact
  };
}

export function decisionSummary(decisions: Pick<ProjectDecision, 'status' | 'blocks_work' | 'needed_by'>[], today: string) {
  const open = decisions.filter((row) => row.status === 'open');
  return {
    open: open.length,
    blocking: open.filter((row) => row.blocks_work).length,
    overdue: open.filter((row) => row.needed_by !== null && row.needed_by < today).length
  };
}
