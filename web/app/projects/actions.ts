'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { getEnquiry } from '../../lib/enquiries';
import { modelConfigured } from '../../lib/config';
import { fields, isField, projectTypes, projectValue, type Field, type Project } from '../../lib/project';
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

export interface NewProjectState {
  error?: string;
  values?: {
    title: string; project_type: string; client_name: string; client_company: string;
    source_brief: string; ask_supervisor: boolean;
  };
}

const newProjectValues = (form: FormData): NonNullable<NewProjectState['values']> => ({
  title: value(form, 'title'),
  project_type: value(form, 'project_type'),
  client_name: value(form, 'client_name'),
  client_company: value(form, 'client_company'),
  source_brief: value(form, 'source_brief'),
  ask_supervisor: form.get('ask_supervisor') === 'yes'
});

/** Staff and owners create a project. Errors keep the typed values. */
export async function createProject(_previous: NewProjectState | undefined, form: FormData): Promise<NewProjectState> {
  const { db } = await requireMember();
  const values = newProjectValues(form);
  const { title, project_type, source_brief, client_name, client_company } = values;
  const enquiryId = value(form, 'enquiry');
  if (!title || title.length > 160 || !projectTypes.includes(project_type as Project['project_type'])
      || (source_brief?.length ?? 0) > 8000 || (client_name?.length ?? 0) > 160
      || (client_company?.length ?? 0) > 160 || (enquiryId && !isEnquiryId(enquiryId))) {
    return { error: 'Add a project title and type. Keep the brief under 8,000 characters and the names under 160 characters.', values };
  }

  let enquiry;
  if (enquiryId) {
    try { enquiry = await getEnquiry(enquiryId); } catch {
      return { error: 'The source enquiry could not be read. Try again when the enquiry feed is available.', values };
    }
    if (!enquiry) return { error: 'The source enquiry could not be found. Check the reference and try again.', values };
  }
  const { data, error } = await db.from('studio_projects').insert({
    title, project_type, source_brief: source_brief || null, source_ref: enquiry?.reference ?? null, client_name, client_company
  }).select('id').single();
  if (error || !data) return { error: 'The project could not be saved. Refresh and try again.', values };

  // Link the source enquiry when it already has a pipeline row. The reference
  // is always saved, so Enquiries still finds the project by reference.
  if (enquiry) {
    try { await db.rpc('studio_set_project_enquiry', { project: data.id, enquiry: enquiry.id }); }
    catch { /* best effort: the reference link still works when the enquiry has no pipeline row yet */ }
  }

  let notice = 'created';
  if (source_brief && modelConfigured() && values.ask_supervisor) {
    notice = await enqueue(db, data.id, title, project_type);
  }
  refreshProject(data.id);
  redirect(projectUrl(data.id, notice));
}

async function enqueue(db: Awaited<ReturnType<typeof requireMember>>['db'], id: string, title: string, type: string) {
  const { error } = await db.from('studio_tasks').insert({
    title: `Review brief: ${title}`.slice(0, 160), detail: 'Review the supplied project brief and propose evidence-backed facts.',
    lane: type === 'Residential' ? 'Home' : type, agent: 'meredith', project_id: id
  });
  if (error?.code === '23505') return 'already-queued';
  return error ? 'queue-failed' : 'queued';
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
  for (const key of ['title', 'project_type', 'status', 'current_stage', 'progress', 'open_snags',
    'source_brief', 'renders_url', ...(Object.keys(fields) as Field[])]) {
    values[key] = value(form, key);
  }
  return values;
}

export async function saveProject(_previous: EditProjectState | undefined, form: FormData): Promise<EditProjectState> {
  const { db } = await requireMember();
  const id = projectId(form);
  const values = editProjectValues(form);
  const { title, project_type, source_brief, renders_url, status, current_stage, progress, open_snags } = values;
  const boundedInt = (input: string, max: number, optional = false) => {
    if (!input && optional) return null;
    if (!/^\d+$/.test(input)) return undefined;
    const number = Number(input);
    return number <= max ? number : undefined;
  };
  const stage = boundedInt(current_stage, 6);
  const percent = boundedInt(progress, 100);
  const snags = boundedInt(open_snags, 10000, true);
  if (!title || title.length > 160 || !projectTypes.includes(project_type as Project['project_type'])
      || (source_brief?.length ?? 0) > 8000
      || (renders_url && (renders_url.length > 2048 || !/^https:\/\/[^\s]+$/.test(renders_url)))
      || !['active', 'paused'].includes(status) || stage === undefined || percent === undefined || snags === undefined) {
    return {
      error: 'Check the title, type, stage, progress, snag count, 3D renders link and field lengths before saving.', values
    };
  }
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
  values?: { drawing_ref: string; revision: string; issued_on: string; email_subject: string };
}

export async function recordDrawingIssue(_previous: DrawingIssueState | undefined, form: FormData): Promise<DrawingIssueState> {
  const { db } = await requireMember();
  const id = projectId(form);
  const values = {
    drawing_ref: value(form, 'drawing_ref'), revision: value(form, 'revision'),
    issued_on: value(form, 'issued_on'), email_subject: value(form, 'email_subject')
  };
  const { drawing_ref, revision: rev, issued_on, email_subject } = values;
  if (!drawing_ref || drawing_ref.length > 120 || !rev || rev.length > 32 ||
      !studioDate(issued_on) || issued_on > londonTime().date || email_subject.length > 180) {
    return { error: 'Add a drawing reference, revision and a date emailed on or before today (up to 120, 32 and 180 characters).', values };
  }
  const { data, error } = await db.from('studio_drawing_issues')
    .insert({ project_id: id, drawing_ref, revision: rev, issued_on, email_subject: email_subject || null })
    .select('id').single();
  if (error?.code === '23505') {
    return { error: 'This revision is already recorded for that drawing. An owner can mark an incorrect entry as recorded in error first.', values };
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
