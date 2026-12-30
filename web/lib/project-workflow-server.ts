import 'server-only';
import type { sessionClient } from './supabase.ts';
import {
  isWorkflowKey, workflowForProjectType, workflowTemplate, type ContractScopeInput, type WorkflowKey
} from './project-workflow.ts';

type Db = Awaited<ReturnType<typeof sessionClient>>;

export function effectiveWorkflowKey(project: { project_type?: string | null; workflow_key?: string | null }): WorkflowKey {
  if (project.workflow_key === 'interior_design' && project.project_type === 'eDesign') return 'edesign';
  if (isWorkflowKey(project.workflow_key)) return project.workflow_key;
  return workflowForProjectType(project.project_type, null);
}

function stagesPayload(key: WorkflowKey) {
  return workflowTemplate(key).stages.map((stage) => ({
    key: stage.key, title: stage.title, summary: stage.summary,
    billing_group: workflowTemplate(key).billingGroups.find((group) => group.stages.includes(stage.key))?.key ?? null,
    items: stage.items.map((entry) => ({
      key: entry.key, title: entry.title, client_label: entry.clientLabel, completion: entry.completion
    }))
  }));
}

/** Install the workflow once (idempotent), optionally adding the PM add-on. */
export async function ensureProjectWorkflow(
  db: Db, project: { id: string; project_type?: string | null; workflow_key?: string | null },
  options: { pmAddon?: boolean } = {}
): Promise<boolean> {
  const workflow = effectiveWorkflowKey(project);
  const primary = workflowTemplate(workflow);
  const addon = options.pmAddon && workflow !== 'project_management' ? workflowTemplate('project_management') : null;
  const { data, error } = await db.rpc('studio_project_workflow_init', {
    p_project: project.id,
    p_workflow: workflow,
    p_primary_label: primary.shortLabel,
    p_primary_stages: stagesPayload(workflow),
    p_addon_label: addon?.shortLabel ?? null,
    p_addon_stages: addon ? stagesPayload('project_management') : null
  });
  return !error && data === true;
}

/** Latest agreed contract scope, falling back to a locked scope baseline. */
export async function loadProjectScope(db: Db, projectId: string): Promise<ContractScopeInput | null> {
  const [contract, baseline] = await Promise.all([
    db.from('studio_contract_revisions').select('scope_rooms,scope_deliverables,scope_exclusions,revision_allowance')
      .eq('project_id', projectId).eq('status', 'agreed').order('version', { ascending: false }).limit(1).maybeSingle(),
    db.from('studio_scope_baseline').select('rooms,deliverables,exclusions,allowances')
      .eq('project_id', projectId).not('locked_at', 'is', null).order('version', { ascending: false }).limit(1).maybeSingle()
  ]);
  if (contract.data) {
    const row = contract.data as {
      scope_rooms: string[] | null; scope_deliverables: string[] | null;
      scope_exclusions: string[] | null; revision_allowance: number | null;
    };
    return {
      rooms: row.scope_rooms ?? [], deliverables: row.scope_deliverables ?? [],
      exclusions: row.scope_exclusions ?? [], revisionAllowance: Number(row.revision_allowance ?? 0)
    };
  }
  if (baseline.data) {
    const row = baseline.data as {
      rooms: string[] | null; deliverables: string[] | null; exclusions: string[] | null;
      allowances: { revisionAllowance?: number } | null;
    };
    return {
      rooms: row.rooms ?? [], deliverables: row.deliverables ?? [], exclusions: row.exclusions ?? [],
      revisionAllowance: Number(row.allowances?.revisionAllowance ?? 0)
    };
  }
  return null;
}

export async function syncProjectWorkflow(db: Db, projectId: string): Promise<boolean> {
  try {
    const { data, error } = await db.rpc('studio_project_workflow_sync', { p_project: projectId });
    return !error && data === true;
  } catch {
    return false;
  }
}
