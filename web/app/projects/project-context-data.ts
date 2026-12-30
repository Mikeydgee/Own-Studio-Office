import type { Project } from '../../lib/project.ts';
import type { ProjectDecision } from '../../lib/project-decisions.ts';
import { workflowForProjectType, workflowTemplate } from '../../lib/project-workflow.ts';
import { studioDate } from '../../lib/studio.ts';

export type ProjectBlocker = Pick<ProjectDecision, 'id' | 'title' | 'detail' | 'status' | 'blocks_work' | 'needed_by'>;
export type ProjectOutcome = Pick<ProjectDecision, 'id' | 'title' | 'kind' | 'outcome_evidence' | 'outcome_on'> & {
  status: Exclude<ProjectDecision['status'], 'open'>;
  resolved_by: string | null;
  resolved_at: string | null;
};

export function projectStatusContext(project: Pick<Project, 'current_stage' | 'status' | 'target_date' | 'completed_on'>
  & { project_type?: string | null; workflow_key?: string | null }, candidates: ProjectBlocker[] | null) {
  const milestoneDate = project.status === 'completed' ? project.completed_on : project.target_date;
  const date = milestoneDate && studioDate(milestoneDate) ? milestoneDate : null;
  const decision = candidates?.find((candidate) => candidate.status === 'open' && candidate.blocks_work);
  return {
    stage: workflowTemplate(workflowForProjectType(project.project_type, project.workflow_key)).stages[project.current_stage]?.title ?? null,
    milestone: date ? { label: project.status === 'completed' ? 'Completed on' : 'Target completion', date } : null,
    blocker: decision ? { state: 'recorded' as const, decision }
      : { state: candidates === null ? 'unavailable' as const : 'none' as const }
  };
}

export function recordedStageMarker(currentStage: number, index: number) {
  return currentStage === index ? 'current' as const : 'unrecorded' as const;
}

export function projectDecisionHref(project: string, decision: string) {
  return `/projects/${project}?focusDecision=${decision}#decision-${decision}`;
}

export function projectDecisionHistoryHref(project: string) {
  return `/projects/${project}?decisionHistory=1#decision-history`;
}

export function decisionHistoryEntry(project: string, entry: ProjectOutcome, viewer: string) {
  // A free-text legacy evidence note is not an authenticated actor identity.
  const actor = !entry.resolved_by ? 'Studio account not recorded'
    : entry.resolved_by === viewer ? 'You (studio account)' : 'Studio account';
  return {
    href: projectDecisionHref(project, entry.id), actor,
    recordedAt: entry.resolved_at, outcomeOn: entry.outcome_on, evidence: entry.outcome_evidence
  };
}

export function projectCostLinks(project: string, owner: boolean) {
  return {
    expenseTitle: owner ? 'Project expenses' : 'My project expenses',
    financeLabel: owner ? 'Open project finance' : 'Open my project expenses',
    financeHref: `/finance?project=${project}`,
    orderHref: `/sourcing?project=${project}`
  };
}
