'use server';

import { revalidatePath } from 'next/cache';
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

function refreshProject(id: string) {
  revalidatePath('/projects');
  revalidatePath(`/projects/${id}`);
  revalidatePath('/projects/decisions');
}

/* --------------------------------------------------------------- New project */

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
  refreshProject(id);
  redirect(projectUrl(id, notice));
}

/** Upload, replace or remove the single photo for a project. */
export async function saveProjectImage(form: FormData) {
  const { db } = await requireMember();
  const id = projectId(form);
  const { data: current, error } = await db.from('studio_projects')
    .select('cover_image_path,version,signoff_status').eq('id', id).maybeSingle();
  if (error || !current) redirect(projectUrl(id, error ? 'photo-failed' : 'invalid', '#project-notice'));
  if (current.signoff_status === 'signed') redirect(projectUrl(id, 'photo-failed', '#project-notice'));
  const existing = typeof current.cover_image_path === 'string' ? current.cover_image_path : null;

  if (value(form, 'intent') === 'remove') {
    const { data, error: updateError } = await db.from('studio_projects').update({ cover_image_path: null })
      .eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
    if (updateError) redirect(projectUrl(id, 'photo-failed', '#project-notice'));
    if (!data) redirect(projectUrl(id, 'changed', '#project-notice'));
    await removeProjectPhoto(existing);
    refreshProject(id);
    redirect(projectUrl(id, 'photo-removed', '#project-notice'));
  }

  const uploaded = await storeProjectPhoto(id, form.get('image'));
  if (!uploaded.ok) redirect(projectUrl(id, uploaded.reason === 'invalid' ? 'photo-invalid' : 'photo-failed', '#project-notice'));
  const { data, error: updateError } = await db.from('studio_projects').update({ cover_image_path: uploaded.path })
    .eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
  if (updateError || !data) {
    await removeProjectPhoto(uploaded.path);
    redirect(projectUrl(id, updateError ? 'photo-failed' : 'changed', '#project-notice'));
  }
  if (existing !== uploaded.path) await removeProjectPhoto(existing);
  refreshProject(id);
  redirect(projectUrl(id, 'photo-saved', '#project-notice'));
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
  refreshProject(id);
  redirect(projectUrl(id, notice, '#supervisor'));
}

function revision(form: FormData) {
  const number = Number(value(form, 'version'));
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

/* --------------------------------------------------------- Supervisor answers */

export interface AnswerState {
  error?: string;
  values?: { answer: string };
}

export async function answerProjectQuestion(_previous: AnswerState | undefined, form: FormData): Promise<AnswerState> {
  const { db, owner } = await requireMember();
  const id = projectId(form);
  const field = value(form, 'field');
  const raw = value(form, 'answer');
  const values = { answer: raw };
  if (!owner) return { error: 'A studio owner answers Project Supervisor questions.', values };
  if (!isField(field) || field === 'client_company') {
    return { error: 'Choose the project fact you want to answer.', values };
  }
  const answer = projectValue(field, raw);
  if (!answer?.length) {
    return { error: `Add the ${fields[field].label.toLowerCase()} (up to ${fields[field].max} characters).`, values };
  }

  const { data, error } = await db.from('studio_projects').update({ [field]: answer })
    .eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
  if (error) return { error: 'The answer could not be saved. Try again.', values };
  if (!data) return { error: 'The project changed while you were answering. Refresh the page and try again.', values };
  refreshProject(id);
  redirect(projectUrl(id, 'answered', '#supervisor'));
}

/* ------------------------------------------------------------- Edit project */

export interface EditProjectState {
  error?: string;
  values?: Record<string, string>;
}

/** Every field in the edit form as text, so a validation error keeps typed input. */
function editProjectValues(form: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const key of ['title', 'project_type', 'status', 'current_stage', 'progress', 'open_snags', 'snag_blockers',
    'source_brief', 'renders_url', ...(Object.keys(fields) as Field[])]) {
    values[key] = value(form, key);
  }
  return values;
}

export async function saveProject(_previous: EditProjectState | undefined, form: FormData): Promise<EditProjectState> {
  const { db } = await requireMember();
  const id = projectId(form);
  const values = editProjectValues(form);
  const { title, project_type, source_brief, renders_url, status, current_stage, progress, open_snags, snag_blockers } = values;
  const stage = boundedInt(current_stage, 31);
  const percent = boundedInt(progress, 100);
  const snagCount = boundedInt(open_snags, 10000, true);
  if (!title || title.length > 160 || !projectTypes.includes(project_type as Project['project_type'])
      || (source_brief?.length ?? 0) > 8000
      || (renders_url && (renders_url.length > 2048 || !/^https:\/\/[^\s]+$/.test(renders_url)))
      || !['active', 'paused'].includes(status) || stage === undefined || percent === undefined || snagCount === undefined) {
    return {
      error: 'Check the title, type, stage, progress, 3D renders link and field lengths before saving.', values
    };
  }
  // The checkbox turns the sign-off snag blocker on or off. Keep a recorded count while it stays on.
  const snags = snag_blockers === 'yes' ? (snagCount && snagCount > 0 ? snagCount : 1) : 0;
  const facts = Object.fromEntries((Object.keys(fields) as Field[]).map((key) => [key, projectValue(key, values[key] ?? '')]));
  if (Object.values(facts).some((fact) => fact === undefined)) {
    return { error: 'Check the lengths of the key facts and use one item per line for rooms and team.', values };
  }
  const { data, error } = await db.from('studio_projects').update({
    title, project_type, source_brief: source_brief || null, renders_url: renders_url || null, status,
    current_stage: stage, progress: percent, open_snags: snags, ...facts
  }).eq('id', id).eq('version', revision(form)).select('id').maybeSingle();
  if (error) return { error: 'The project could not be saved. Refresh and try again.', values };
  if (!data) return { error: 'The project changed while you were editing. Refresh the page and try again.', values };
  refreshProject(id);
  redirect(projectUrl(id, 'saved'));
}

function boundedInt(input: string, max: number, optional = false) {
  if (!input && optional) return null;
  if (!/^\d+$/.test(input)) return undefined;
  const number = Number(input);
  return number <= max ? number : undefined;
}

/* ------------------------------------------------------------- Brief review */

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
  refreshProject(id);
  redirect(projectUrl(id, error || !data ? 'changed' : decision === 'apply' ? 'applied' : 'dismissed', '#supervisor'));
}

/* ----------------------------------------------------------------- Sign-off */

export interface SignoffState {
  error?: string;
  values?: { note: string };
}

export async function projectSignoff(_previous: SignoffState | undefined, form: FormData): Promise<SignoffState> {
  const { db, owner } = await requireMember();
  const id = projectId(form);
  const action = value(form, 'action');
  const note = value(form, 'note');
  const values = { note };
  if (!['request', 'record'].includes(action)) return { error: 'Choose request or record sign-off.', values };
  if (action === 'record' && !owner) {
    return { error: 'Only the studio owner records the client approval evidence and completes the project.', values };
  }
  if (action === 'record' && (!note || note.length > 800)) {
    return { error: 'Add the client approval evidence (up to 800 characters).', values };
  }
  const { data, error } = await db.rpc('studio_project_signoff', { project: id, action, note: action === 'record' ? note : '' });
  if (error || !data) {
    return {
      error: action === 'record'
        ? 'Sign-off could not be recorded. Confirm the snag count is zero and sign-off is still pending.'
        : 'Sign-off cannot be requested yet. Confirm the open snag count is zero and the project is at 60% progress or the Client Approval stage.',
      values
    };
  }
  refreshProject(id);
  redirect(projectUrl(id, action === 'record' ? 'signed' : 'signoff-requested', '#sign-off'));
}

/* ----------------------------------------------------------- Drawing issues */

const drawingIssueUrl = (id: string, notice: string) => `/projects/${id}?drawing=${notice}#drawing-issues`;

export interface DrawingIssueState {
  error?: string;
  values?: {
    drawing_ref: string; revision: string; issued_on: string; email_subject: string;
    issue_purpose: string; survey_room: string; survey_checked: boolean;
  };
}

export async function recordDrawingIssue(_previous: DrawingIssueState | undefined, form: FormData): Promise<DrawingIssueState> {
  const { db } = await requireMember();
  const id = projectId(form);
  const values = {
    drawing_ref: value(form, 'drawing_ref'), revision: value(form, 'revision'),
    issued_on: value(form, 'issued_on'), email_subject: value(form, 'email_subject'),
    issue_purpose: value(form, 'issue_purpose') || 'general', survey_room: value(form, 'survey_room'),
    survey_checked: form.get('survey_checked') === 'yes'
  };
  const { drawing_ref, revision: rev, issued_on, email_subject, issue_purpose, survey_room } = values;
  if (!['general', 'concept', 'construction'].includes(issue_purpose)) {
    return { error: 'Choose a valid issue purpose for the drawing.', values };
  }
  if (issue_purpose === 'construction' && (!survey_room || survey_room.length > 80 || !values.survey_checked)) {
    return {
      error: 'Construction issue was not recorded. Name its surveyed room, check the measurements for that room and tick the survey check first.',
      values
    };
  }
  if (!drawing_ref || drawing_ref.length > 120 || !rev || rev.length > 32 ||
      !studioDate(issued_on) || issued_on > londonTime().date || email_subject.length > 180) {
    return { error: 'Add a drawing reference, revision and a date emailed on or before today (up to 120, 32 and 180 characters).', values };
  }
  const { data, error } = await db.from('studio_drawing_issues')
    .insert({
      project_id: id, drawing_ref, revision: rev, issued_on, email_subject: email_subject || null,
      issue_purpose, survey_room: issue_purpose === 'construction' ? survey_room : null
    })
    .select('id').single();
  if (error?.code === '23505') {
    return { error: 'This revision is already recorded for that drawing. An owner can mark an incorrect entry as recorded in error first.', values };
  }
  if (error?.code === '23514' && issue_purpose === 'construction') {
    return {
      error: 'Construction issue was not recorded. Check the surveyed room and its measurements for this room, and resolve any blocking assumptions first.',
      values
    };
  }
  if (error || !data) return { error: 'The drawing issue could not be saved. Refresh the project and try again.', values };
  refreshProject(id);
  redirect(`/projects/${id}?drawing=recorded#drawing-issue-${data.id}`);
}

export async function voidDrawingIssue(form: FormData) {
  const { db, owner } = await requireMember();
  const id = projectId(form);
  const issue = value(form, 'issue');
  if (!owner || !isEnquiryId(issue)) redirect(drawingIssueUrl(id, 'invalid'));
  const { data, error } = await db.rpc('studio_void_drawing_issue', { project: id, issue });
  refreshProject(id);
  redirect(drawingIssueUrl(id, error || !data ? 'failed' : 'voided'));
}

/* ---------------------------------------------------------------- Decisions */

const decisionUrl = (project: string, notice: string, id?: string) =>
  `/projects/${project}?decisionNotice=${notice}#${id ? `decision-${id}` : 'decisions'}`;

export interface DecisionState {
  error?: string;
  values?: {
    title: string; detail: string; kind: string; needed_by: string; drawing_issue_id: string;
    cost_impact: string; programme_days: string; blocks_work: boolean;
  };
}

export async function saveProjectDecision(_previous: DecisionState | undefined, form: FormData): Promise<DecisionState> {
  const { db } = await requireMember();
  const project = projectId(form);
  const values = {
    title: value(form, 'title'), detail: value(form, 'detail'), kind: value(form, 'kind'),
    needed_by: value(form, 'needed_by'), drawing_issue_id: value(form, 'drawing_issue_id'),
    cost_impact: value(form, 'cost_impact'), programme_days: value(form, 'programme_days'),
    blocks_work: form.get('blocks_work') === 'yes'
  };
  const id = value(form, 'decision_id');
  const version = revision(form);
  const editing = value(form, 'operation') === 'edit';
  const { title, detail, kind, drawing_issue_id, needed_by, cost_impact, programme_days } = values;
  const cost_impact_pence = decisionCostPence(value(form, 'cost_impact'));
  if ((id && !isEnquiryId(id)) || (editing && !version) || !Object.hasOwn(decisionKinds, kind) || !title || title.length > 160 ||
      !detail || detail.length > 2000 || (drawing_issue_id && !isEnquiryId(drawing_issue_id)) ||
      (needed_by && !studioDate(needed_by)) || cost_impact_pence === undefined ||
      (programme_days && !/^[+-]?\d{1,4}$/.test(programme_days))) {
    return {
      error: 'Check the title, details, drawing, deadline and impacts. Enter costs in pounds (up to two decimals) and working days as a whole number. Leave impacts blank if unconfirmed.',
      values
    };
  }
  const decision = {
    title, detail, kind, drawing_issue_id: drawing_issue_id || null, needed_by: needed_by || null,
    cost_impact_pence, programme_days: programme_days ? Number(programme_days) : null, blocks_work: values.blocks_work
  };
  if (editing) {
    const { data, error } = await db.from('studio_project_decisions').update(decision)
      .eq('project_id', project).eq('id', id).eq('version', version).eq('status', 'open').select('id').maybeSingle();
    if (error) {
      return {
        error: error.code === '23514'
          ? 'Choose a current drawing issue from this project.' : 'The decision could not be saved. Refresh and try again.',
        values
      };
    }
    if (!data) return { error: 'This decision changed or is no longer open. Refresh the register and check the latest entry.', values };
    refreshProject(project);
    redirect(decisionUrl(project, 'saved', id));
  }
  const { data, error } = await db.from('studio_project_decisions')
    .insert({ ...decision, project_id: project, ...(isEnquiryId(id) ? { id } : {}) }).select('id').single();
  if (error?.code === '23505') {
    return { error: 'This decision has already been saved. Refresh the register to see it.', values };
  }
  if (error || !data) {
    return {
      error: error?.code === '23514'
        ? 'Choose a current drawing issue from this project.' : 'The decision could not be saved. Refresh and try again.',
      values
    };
  }
  refreshProject(project);
  redirect(decisionUrl(project, 'created', data.id));
}

export interface OutcomeState {
  error?: string;
  values?: { outcome: string; outcome_on: string; evidence: string };
}

export async function resolveProjectDecision(_previous: OutcomeState | undefined, form: FormData): Promise<OutcomeState> {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const values = {
    outcome: value(form, 'outcome'), outcome_on: value(form, 'outcome_on'), evidence: value(form, 'evidence')
  };
  const id = value(form, 'decision_id');
  const version = revision(form);
  if (!owner) return { error: 'Only the studio owner records the outcome, its date and the evidence.', values };
  if (!isEnquiryId(id) || !version || !Object.hasOwn(decisionOutcomes, values.outcome) || !values.evidence
      || values.evidence.length > 1000 || !studioDate(values.outcome_on) || values.outcome_on > londonTime().date) {
    return { error: 'Choose an outcome and date on or before today, and add a short evidence note or reason (up to 1,000 characters).', values };
  }
  const { data, error } = await db.rpc('studio_resolve_project_decision', {
    project, decision: id, prior_version: version, outcome: values.outcome,
    decision_date: values.outcome_on, evidence: values.evidence
  });
  if (error) return { error: 'The outcome could not be recorded. Refresh the register and try again.', values };
  if (!data) return { error: 'This decision changed or is no longer open. Refresh the register and check the latest entry.', values };
  refreshProject(project);
  redirect(decisionUrl(project, 'closed'));
}
