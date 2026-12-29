'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { getEnquiry } from '../../lib/enquiries';
import { enquiryIntakeFingerprint } from '../../lib/studio-operations';
import { systemClient } from '../../lib/supabase';
import { modelConfigured } from '../../lib/config';
import { fields, isField, projectTypes, projectValue, type Field, type Project } from '../../lib/project';
import { isWorkflowKey, workflowForProjectType } from '../../lib/project-workflow';
import { ensureProjectWorkflow } from '../../lib/project-workflow-server';
import { hasProjectPhotoFile, removeProjectPhoto, storeProjectPhoto } from '../../lib/project-image-server';
import { isEnquiryId, studioDate } from '../../lib/studio';
import { londonTime } from '../../lib/studio-time';
import { decisionCostPence, decisionKinds, decisionOutcomes } from '../../lib/project-decisions';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function projectId(form: FormData) {
  const id = value(form, 'project');
  if (!isEnquiryId(id)) redirect('/projects?notice=invalid');
  return id;
}

const projectUrl = (id: string, notice: string, hash = '') => `/projects/${id}?notice=${notice}${hash}`;

export async function createProject(form: FormData) {
  const { db, uid } = await requireMember();
  const title = value(form, 'title');
  const project_type = value(form, 'project_type') as Project['project_type'];
  const workflowRaw = value(form, 'workflow_key');
  const workflow_key = isWorkflowKey(workflowRaw) ? workflowRaw : workflowForProjectType(project_type, null);
  const pmAddon = form.get('pm_addon') === 'yes' && workflow_key !== 'project_management';
  const source_brief = value(form, 'source_brief') || null;
  const enquiryId = value(form, 'enquiry');
  const taskId = value(form, 'task');
  const fromTask = taskId && isEnquiryId(taskId) ? taskId : null;
  const client_name = value(form, 'client_name') || null;
  const client_company = value(form, 'client_company') || null;
  const location = value(form, 'location') || null;
  const description = value(form, 'description') || null;
  const formUrl = (notice: string) => fromTask ? `/projects/new?task=${fromTask}&notice=${notice}`
    : isEnquiryId(enquiryId) ? `/projects/new?enquiry=${enquiryId}&notice=${notice}` : `/projects/new?notice=${notice}`;
  if ((taskId && !fromTask) || !title || title.length > 160 || !projectTypes.includes(project_type) || (workflowRaw && !isWorkflowKey(workflowRaw)) || (source_brief?.length ?? 0) > 8000
      || (client_name?.length ?? 0) > 160 || (client_company?.length ?? 0) > 160
      || (location?.length ?? 0) > 200 || (description?.length ?? 0) > 2000 || (enquiryId && !isEnquiryId(enquiryId))) {
    redirect(formUrl('invalid'));
  }

  let id: string;
  if (enquiryId) {
    const fromSource = `/projects/new?enquiry=${enquiryId}`;
    const enquiry = await getEnquiry(enquiryId).catch(() => null);
    if (!enquiry) redirect(`${fromSource}&notice=source`);
    const fingerprint = enquiryIntakeFingerprint(enquiry);
    if (value(form, 'source_fingerprint') !== fingerprint || value(form, 'confirm_source') !== 'yes') {
      redirect(`${fromSource}&notice=source-changed`);
    }
    const result = await systemClient().rpc('studio_create_verified_project', {
      p_actor: uid, p_enquiry: enquiry.id, p_reference: enquiry.reference, p_fingerprint: fingerprint,
      p_title: title, p_type: project_type, p_brief: source_brief, p_client: client_name, p_company: client_company
    }).maybeSingle<{ project_id: string; created: boolean }>();
    if (result.error || !result.data) redirect(`${fromSource}&notice=intake-held`);
    if (!result.data.created) redirect(projectUrl(result.data.project_id, 'intake-existing'));
    id = result.data.project_id;
  } else {
    const { data, error } = await db.from('studio_projects').insert({
      title, project_type, source_brief, client_name, client_company, location, description
    }).select('id').single();
    if (error || !data) redirect(formUrl('failed'));
    id = data.id;
  }

  await ensureProjectWorkflow(db, { id, project_type, workflow_key }, { pmAddon });

  let notice = 'created';
  if (source_brief && modelConfigured() && value(form, 'ask_supervisor') === 'yes') {
    notice = await enqueue(db, id, title, project_type);
  }
  const image = form.get('image');
  if (hasProjectPhotoFile(image)) {
    const uploaded = await storeProjectPhoto(id, image);
    if (!uploaded.ok) {
      notice = uploaded.reason === 'invalid' ? 'photo-invalid' : 'photo-failed';
    } else {
      const { error } = await db.from('studio_projects').update({ cover_image_path: uploaded.path }).eq('id', id);
      if (error) {
        await removeProjectPhoto(uploaded.path);
        notice = 'photo-failed';
      }
    }
  }
  redirect(projectUrl(id, notice));
}

/** Upload, replace or remove the single photo for a project. */
export async function saveProjectImage(form: FormData) {
  const { db } = await requireMember();
  const id = projectId(form);
  const { data: current, error } = await db.from('studio_projects')
    .select('cover_image_path,version,signoff_status').eq('id', id).maybeSingle();
  if (error || !current) redirect(projectUrl(id, error ? 'photo-failed' : 'invalid', '#edit-project'));
  if (current.signoff_status === 'signed') redirect(projectUrl(id, 'photo-failed', '#edit-project'));
  const existing = typeof current.cover_image_path === 'string' ? current.cover_image_path : null;

  if (value(form, 'intent') === 'remove') {
    const { data, error: updateError } = await db.from('studio_projects').update({ cover_image_path: null })
      .eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
    if (updateError) redirect(projectUrl(id, 'photo-failed', '#edit-project'));
    if (!data) redirect(projectUrl(id, 'changed', '#edit-project'));
    await removeProjectPhoto(existing);
    redirect(projectUrl(id, 'photo-removed', '#edit-project'));
  }

  const uploaded = await storeProjectPhoto(id, form.get('image'));
  if (!uploaded.ok) redirect(projectUrl(id, uploaded.reason === 'invalid' ? 'photo-invalid' : 'photo-failed', '#edit-project'));
  const { data, error: updateError } = await db.from('studio_projects').update({ cover_image_path: uploaded.path })
    .eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
  if (updateError || !data) {
    await removeProjectPhoto(uploaded.path);
    redirect(projectUrl(id, updateError ? 'photo-failed' : 'changed', '#edit-project'));
  }
  if (existing !== uploaded.path) await removeProjectPhoto(existing);
  redirect(projectUrl(id, 'photo-saved', '#edit-project'));
}

async function enqueue(db: Awaited<ReturnType<typeof requireMember>>['db'], id: string, title: string, type: string) {
  const { data, error } = await db.from('studio_tasks').insert({
    title: `Review brief: ${title}`.slice(0, 160), detail: 'Review the supplied project brief and propose evidence-backed facts.',
    lane: type === 'Residential' ? 'Home' : type, agent: 'meredith', project_id: id
  }).select('id').single();
  if (error?.code === '23505') return 'already-queued';
  if (error || !data) return 'queue-failed';
  startAgentWorkNow(data.id);
  return 'queued';
}

export async function queueProjectReview(form: FormData) {
  const { db } = await requireMember();
  const id = projectId(form);
  if (!modelConfigured()) redirect(projectUrl(id, 'model', '#supervisor'));
  const { data } = await db.from('studio_projects').select('title,project_type,source_brief,signoff_status')
    .eq('id', id).maybeSingle();
  if (!data?.source_brief || data.signoff_status === 'signed') redirect(projectUrl(id, 'invalid', '#supervisor'));
  const notice = await enqueue(db, id, data.title, data.project_type);
  redirect(projectUrl(id, notice, '#supervisor'));
}

function revision(form: FormData) {
  const number = Number(value(form, 'version'));
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

export async function answerProjectQuestion(form: FormData) {
  const { db, owner } = await requireMember();
  const id = projectId(form);
  if (!owner) redirect(projectUrl(id, 'owner', '#supervisor'));
  const field = value(form, 'field');
  if (!isField(field) || field === 'client_company') redirect(projectUrl(id, 'invalid', '#supervisor'));
  const answer = projectValue(field, value(form, 'answer'));
  if (!answer?.length) redirect(projectUrl(id, 'invalid', '#supervisor'));

  const { data, error } = await db.from('studio_projects').update({ [field]: answer })
    .eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
  redirect(projectUrl(id, error ? 'invalid' : data ? 'answered' : 'changed', '#supervisor'));
}

function boundedInt(input: string, max: number, optional = false) {
  if (!input && optional) return null;
  if (!/^\d+$/.test(input)) return undefined;
  const number = Number(input);
  return number <= max ? number : undefined;
}

export async function saveProject(form: FormData) {
  const { db } = await requireMember();
  const id = projectId(form);
  const title = value(form, 'title');
  const project_type = value(form, 'project_type') as Project['project_type'];
  const source_brief = value(form, 'source_brief') || null;
  const renders_url = value(form, 'renders_url') || null;
  const status = value(form, 'status');
  const current_stage = boundedInt(value(form, 'current_stage'), 31);
  const progress = boundedInt(value(form, 'progress'), 100);
  const open_snags = boundedInt(value(form, 'open_snags'), 10000, true);
  if (!title || title.length > 160 || !projectTypes.includes(project_type) || (source_brief?.length ?? 0) > 8000 ||
      (renders_url && (renders_url.length > 2048 || !/^https:\/\/[^\s]+$/.test(renders_url))) ||
      !['active', 'paused'].includes(status) || current_stage === undefined || progress === undefined || open_snags === undefined) {
    redirect(projectUrl(id, 'invalid', '#edit-project'));
  }
  const facts = Object.fromEntries((Object.keys(fields) as Field[]).map((key) => [key, projectValue(key, value(form, key))]));
  if (Object.values(facts).some((fact) => fact === undefined)) redirect(projectUrl(id, 'invalid', '#edit-project'));
  const { data, error } = await db.from('studio_projects').update({
    title, project_type, source_brief, renders_url, status, current_stage, progress, open_snags, ...facts
  }).eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
  redirect(projectUrl(id, error ? 'invalid' : data ? 'saved' : 'changed'));
}

export async function reviewProjectDraft(form: FormData) {
  const { db } = await requireMember();
  const id = projectId(form);
  const review = value(form, 'review');
  const decision = value(form, 'decision');
  if (!isEnquiryId(review) || !['apply', 'dismiss'].includes(decision)) redirect(projectUrl(id, 'invalid', '#supervisor'));
  const { data: task } = await db.from('studio_tasks').select('id')
    .eq('id', review).eq('project_id', id).maybeSingle();
  if (!task) redirect(projectUrl(id, 'changed', '#supervisor'));
  const { data, error } = decision === 'apply'
    ? await db.rpc('studio_apply_project_review', { review })
    : await db.rpc('studio_review_task', { task: review, transition: 'close' });
  redirect(projectUrl(id, error || !data ? 'changed' : decision === 'apply' ? 'applied' : 'dismissed', '#supervisor'));
}

export async function projectSignoff(form: FormData) {
  const { db, owner } = await requireMember();
  const id = projectId(form);
  const action = value(form, 'action');
  const note = value(form, 'note');
  if (!['request', 'record'].includes(action) || (action === 'record' && (!owner || !note || note.length > 800))) {
    redirect(projectUrl(id, 'invalid', '#sign-off'));
  }
  const { data, error } = await db.rpc('studio_project_signoff', { project: id, action, note });
  redirect(projectUrl(id, error || !data ? 'signoff-blocked' : action === 'record' ? 'signed' : 'signoff-requested', '#sign-off'));
}

const drawingIssueUrl = (id: string, notice: string) => `/projects/${id}?drawing=${notice}#drawing-issues`;

export async function recordDrawingIssue(form: FormData) {
  const { db } = await requireMember();
  const id = projectId(form);
  const drawing_ref = value(form, 'drawing_ref');
  const revision = value(form, 'revision');
  const issued_on = value(form, 'issued_on');
  const email_subject = value(form, 'email_subject') || null;
  const issue_purpose = value(form, 'issue_purpose') || 'general';
  const survey_room = issue_purpose === 'construction' ? value(form, 'survey_room') : null;
  if (issue_purpose === 'construction' && (!survey_room || survey_room.length > 80 || value(form, 'survey_checked') !== 'yes')) {
    redirect(drawingIssueUrl(id, 'survey-required'));
  }
  if (!['general', 'concept', 'construction'].includes(issue_purpose) || !drawing_ref || drawing_ref.length > 120 || !revision || revision.length > 32 ||
      !studioDate(issued_on) || issued_on > londonTime().date || (email_subject?.length ?? 0) > 180) {
    redirect(drawingIssueUrl(id, 'invalid'));
  }
  const { error } = await db.from('studio_drawing_issues').insert({ project_id: id, drawing_ref, revision, issued_on, email_subject, issue_purpose, survey_room });
  redirect(drawingIssueUrl(id, error?.code === '23505' ? 'duplicate'
    : error?.code === '23514' && issue_purpose === 'construction' ? 'survey-required' : error ? 'failed' : 'recorded'));
}

export async function voidDrawingIssue(form: FormData) {
  const { db, owner } = await requireMember();
  const id = projectId(form);
  const issue = value(form, 'issue');
  if (!owner || !isEnquiryId(issue)) redirect(drawingIssueUrl(id, 'invalid'));
  const { data, error } = await db.rpc('studio_void_drawing_issue', { project: id, issue });
  redirect(drawingIssueUrl(id, error || !data ? 'failed' : 'voided'));
}

const decisionUrl = (project: string, notice: string, id?: string) =>
  `/projects/${project}?decisionNotice=${notice}#${id ? `decision-${id}` : 'decisions'}`;

export async function saveProjectDecision(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const id = value(form, 'decision_id');
  const version = revision(form);
  const editing = value(form, 'operation') === 'edit';
  const title = value(form, 'title');
  const detail = value(form, 'detail');
  const kind = value(form, 'kind');
  const drawing_issue_id = value(form, 'drawing_issue_id') || null;
  const needed_by = value(form, 'needed_by') || null;
  const cost_impact_pence = decisionCostPence(value(form, 'cost_impact'));
  const programme = value(form, 'programme_days');
  if (!isEnquiryId(id) || (editing && !version) || !Object.hasOwn(decisionKinds, kind) || !title || title.length > 160 ||
      !detail || detail.length > 2000 || (drawing_issue_id && !isEnquiryId(drawing_issue_id)) || (needed_by && !studioDate(needed_by)) ||
      cost_impact_pence === undefined || (programme && !/^[+-]?\d{1,4}$/.test(programme))) {
    redirect(decisionUrl(project, 'invalid'));
  }
  const decision = {
    title, detail, kind, drawing_issue_id, needed_by, cost_impact_pence, programme_days: programme ? Number(programme) : null,
    blocks_work: form.get('blocks_work') === 'yes'
  };
  if (editing) {
    const { data, error } = await db.from('studio_project_decisions').update(decision)
      .eq('project_id', project).eq('id', id).eq('version', version).eq('status', 'open').select('id').maybeSingle();
    redirect(decisionUrl(project, error ? (error.code === '23514' ? 'drawing' : 'failed') : data ? 'saved' : 'changed', data?.id));
  }
  const { error } = await db.from('studio_project_decisions').insert({ ...decision, project_id: project, id });
  if (error?.code === '23505') redirect(decisionUrl(project, 'duplicate', id));
  redirect(decisionUrl(project, error ? (error.code === '23514' ? 'drawing' : 'failed') : 'created', error ? undefined : id));
}

export async function resolveProjectDecision(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(decisionUrl(project, 'owner'));
  const id = value(form, 'decision_id');
  const version = revision(form);
  const outcome = value(form, 'outcome');
  const evidence = value(form, 'evidence');
  const date = value(form, 'outcome_on');
  if (!isEnquiryId(id) || !version || !Object.hasOwn(decisionOutcomes, outcome) || !evidence || evidence.length > 1000 ||
      !studioDate(date) || date > londonTime().date) {
    redirect(decisionUrl(project, 'outcome'));
  }
  const { data, error } = await db.rpc('studio_resolve_project_decision', {
    project, decision: id, prior_version: version, outcome, decision_date: date, evidence
  });
  redirect(decisionUrl(project, error ? (error.code === '23514' ? 'drawing' : 'failed') : data ? 'closed' : 'changed'));
}
