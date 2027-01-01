import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkContext } from './studio-work-context.ts';
import { projectBriefColumns, scopedProjectBrief } from './studio-project-context.ts';
import { constrainMeasurementCandidates, relevantPolicyTerms, selectMeasuredEvidence, type PolicyEvidence } from './studio-work-evidence.ts';
import { projectBuildingTypes, ukJurisdictions, ukPlaybook, type UkJurisdiction, type ProjectBuildingType } from './studio-uk-playbooks.ts';
import { boundSpaceReadings, boundSpaceReview } from './space-review-context.ts';

export async function readWorkEvidence(db: SupabaseClient, scope: WorkContext, task: string, acceptance?: {
  goal?: string | null; doneWhen?: string | null; forIssue?: boolean;
}, { includePolicy = false } = {}) {
  const queries = relevantPolicyTerms(task);
  const projectRooms = db.from('studio_project_rooms').select('id,name,active').eq('project_id', scope.projectId).eq('active', true);
  const measurementsQuery = db.from('studio_project_measurements').select('id,room_id,measurement_key,value_mm,revision,source_drawing_id,source_drawing_revision,source_note,verified_at');
  const reviewQuery = db.from('studio_space_reviews').select('id,project_id,room_id,status,payload,confirmed_at')
    .eq('project_id', scope.projectId).eq('status', 'confirmed');
  const scopedReview = scope.roomId ? reviewQuery.eq('room_id', scope.roomId) : reviewQuery.is('room_id', null);
  const spaceInputsQuery = db.from('studio_space_inputs').select('id,kind,name,room_id,reading,status,created_at')
    .eq('project_id', scope.projectId).eq('status', 'ready')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(24);
  const [project, design, rooms, measurements, policy, spaceReview, spaceInputs] = await Promise.all([
    db.from('studio_projects').select(projectBriefColumns).eq('id', scope.projectId).maybeSingle(),
    db.from('studio_project_design_inputs').select('jurisdiction,building_type,unusual_geometry').eq('project_id', scope.projectId).maybeSingle(),
    (scope.roomId ? projectRooms.eq('id', scope.roomId) : projectRooms).order('id').limit(100),
    constrainMeasurementCandidates(measurementsQuery, scope, task)
      .order('verified_at', { ascending: false }).order('id').limit(80),
    includePolicy ? Promise.all(queries.map((term) => db.rpc('studio_search_documents', { term }))) : [],
    scopedReview.order('confirmed_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle(),
    spaceInputsQuery
  ]);
  const sourceIds = [...new Set((measurements.data ?? []).map((item) => item.source_drawing_id))];
  const drawings = sourceIds.length ? await db.from('studio_drawing_issues').select('id,drawing_ref,revision,voided_at')
    .eq('project_id', scope.projectId).in('id', sourceIds) : null;
  const unavailable = Boolean(project.error || !project.data || design.error || rooms.error || measurements.error
    || drawings?.error || policy.some((reply) => reply.error) || spaceReview.error || spaceInputs.error
    || (scope.roomId && !rooms.data?.some((room) => room.id === scope.roomId)));
  const evidence = selectMeasuredEvidence({
    records: measurements.data ?? [], drawings: drawings?.data ?? [], rooms: rooms.data ?? [], selectedRoom: scope.roomId, task
  });
  const policies = [...new Map(policy.flatMap((reply) => ((reply.data ?? []) as PolicyEvidence[]).filter((document) =>
    ['policy', 'process', 'guide', 'terms'].includes(document.kind)).map((document) =>
    [document.id, { id: document.id, title: document.title, revision: document.revision,
      excerpt: document.body.slice(0, 650), approvedAt: document.approved_at }] as const))).values()].slice(0, 4);
  const jurisdiction: UkJurisdiction | null = Object.hasOwn(ukJurisdictions, design.data?.jurisdiction ?? '')
    ? design.data?.jurisdiction as UkJurisdiction : null;
  const building: ProjectBuildingType | null = Object.hasOwn(projectBuildingTypes, design.data?.building_type ?? '')
    ? design.data?.building_type as ProjectBuildingType : null;
  const readingRows = (spaceInputs.data ?? []).filter((row: { room_id?: string | null }) =>
    row.room_id === scope.roomId || row.room_id === null).slice(0, 12);
  const forIssue = Boolean(acceptance?.forIssue ||
    /\b(?:for construction|construction drawings?|dimensioned issue|fitted joinery|place (?:an|the) order|order approval)\b/i
      .test(`${task} ${acceptance?.goal ?? ''} ${acceptance?.doneWhen ?? ''}`));
  return {
    available: !unavailable,
    project: project.data ? scopedProjectBrief(project.data) : null,
    room: (rooms.data ?? []).find((item) => item.id === scope.roomId)?.name ?? null,
    goal: acceptance?.goal ?? null,
    doneWhen: acceptance?.doneWhen ?? null,
    verifiedMeasurements: evidence,
    approvedInternalPolicies: policies,
    spaceReview: boundSpaceReview(spaceReview.data ?? null),
    spaceReadings: boundSpaceReadings(readingRows),
    spaceInputsReady: readingRows.length,
    requiresIssueEvidence: forIssue,
    playbook: ukPlaybook({ jurisdiction, building, stage: project.data?.current_stage ?? 0,
      unusualGeometry: design.data?.unusual_geometry, forIssue }),
    caveat: unavailable ? 'Evidence could not be checked in full. Do not call this work ready to issue.' : null
  };
}

export type WorkEvidencePack = Awaited<ReturnType<typeof readWorkEvidence>>;
