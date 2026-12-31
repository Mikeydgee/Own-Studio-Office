'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { measurementMillimetres } from '../../../../lib/studio-operations';
import { isEnquiryId, studioDate } from '../../../../lib/studio';

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const outcome = (project: string, notice: string, anchor: string): never =>
  redirect(`/projects/${project}/operations?notice=${notice}#${anchor}`);

function projectId(form: FormData) {
  const id = field(form, 'project');
  if (!isEnquiryId(id)) redirect('/projects');
  return id;
}

export async function captureMeasurement(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const mm = measurementMillimetres(field(form, 'mm'));
  const date = field(form, 'date');
  if (mm === null || !studioDate(date)) outcome(project, 'invalid', 'survey');
  const { data, error } = await db.rpc('studio_capture_survey_measurement', {
    p_project: project, p_room: field(form, 'room'), p_label: field(form, 'label'),
    p_value_mm: mm, p_source_type: field(form, 'source'), p_source_ref: field(form, 'reference'),
    p_surveyed_on: date, p_required: field(form, 'required') === 'yes'
  });
  outcome(project, !error && data ? 'captured' : 'failed', 'survey');
}

export async function verifyMeasurement(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const measurement = field(form, 'measurement');
  if (!owner || !isEnquiryId(measurement)) outcome(project, 'invalid', 'survey');
  const { data, error } = await db.rpc('studio_verify_survey_measurement', {
    p_project: project, p_measurement: measurement, p_note: field(form, 'note')
  });
  outcome(project, !error && data ? 'verified' : 'failed', 'survey');
}

export async function proposeAssumption(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const { data, error } = await db.rpc('studio_propose_survey_assumption', {
    p_project: project, p_title: field(form, 'title'), p_detail: field(form, 'detail'),
    p_blocks: field(form, 'blocks') === 'yes'
  });
  outcome(project, !error && data ? 'assumption' : 'failed', 'assumptions');
}

export async function resolveAssumption(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const assumption = field(form, 'assumption');
  if (!owner || !isEnquiryId(assumption)) outcome(project, 'invalid', 'assumptions');
  const { data, error } = await db.rpc('studio_resolve_survey_assumption', {
    p_project: project, p_assumption: assumption, p_note: field(form, 'note')
  });
  outcome(project, !error && data ? 'resolved' : 'failed', 'assumptions');
}

export async function submitProjectLearning(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  if (field(form, 'redacted') !== 'yes') outcome(project, 'invalid', 'learning');
  const { data, error } = await db.rpc('studio_submit_project_learning', {
    p_project: project, p_title: field(form, 'title'), p_body: field(form, 'body'), p_note: field(form, 'note')
  });
  outcome(project, !error && data ? 'learning' : 'failed', 'learning');
}

export async function recordClientFeedback(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) outcome(project, 'invalid', 'feedback');
  const { data, error } = await db.rpc('studio_record_client_feedback', {
    p_project: project, p_body: field(form, 'body')
  });
  outcome(project, !error && data ? 'feedback' : 'failed', 'feedback');
}

export async function workClientFeedback(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const feedback = field(form, 'feedback');
  const action = field(form, 'action');
  if (!owner || !isEnquiryId(feedback) || !['assign', 'resolve'].includes(action)) outcome(project, 'invalid', 'feedback');
  const { data, error } = await db.rpc('studio_work_client_feedback', {
    p_project: project, p_feedback: feedback, p_action: action, p_note: field(form, 'note') || null
  });
  outcome(project, !error && data ? 'feedback-updated' : 'failed', 'feedback');
}
