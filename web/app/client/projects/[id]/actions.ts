'use server';

import { redirect } from 'next/navigation';
import { isUuid } from '../../../../lib/client-portal';
import { stableClientPath } from '../../../../lib/client-viewer';
import { formRevision } from '../../../../lib/record-revision';
import { clientViewerSession } from '../access';

const value = (form: FormData, field: string) => String(form.get(field) ?? '').trim();
const resultPath = (project: string, status: string, anchor = 'client-decisions') =>
  `${stableClientPath(project)}?status=${status}#${anchor}`;

async function projectForm(form: FormData) {
  const project = value(form, 'project');
  if (!isUuid(project)) redirect('/client/projects');
  const db = await clientViewerSession(stableClientPath(project));
  return { project, db };
}

export async function respondReview(form: FormData) {
  const { project, db } = await projectForm(form);
  const review = value(form, 'review');
  const revision = formRevision(form.get('revision'));
  const decision = value(form, 'decision');
  if (!isUuid(review) || revision === null || !['accepted','declined'].includes(decision)) redirect(resultPath(project,'review-changed'));
  const { data, error } = await db.rpc('studio_client_respond_review', {
    p_project: project, p_review: review, p_revision: revision, p_outcome: decision
  });
  if (!error && data === true) await db.rpc('studio_project_workflow_sync', { p_project: project });
  redirect(resultPath(project, error || data !== true ? 'review-changed' : 'review-recorded'));
}

export async function requestVariation(form: FormData) {
  const { project, db } = await projectForm(form);
  const review = value(form, 'review');
  const revision = formRevision(form.get('revision'));
  const note = value(form, 'note');
  if (!isUuid(review) || revision === null || !note || note.length > 1200) redirect(resultPath(project,'change-invalid'));
  const { data, error } = await db.rpc('studio_client_request_variation', {
    p_project: project,p_review: review,p_revision: revision,p_note: note
  });
  redirect(resultPath(project,error || !data ? 'review-changed' : 'change-requested'));
}

export async function sendPrivateFeedback(form: FormData) {
  const { project, db } = await projectForm(form);
  const note = value(form, 'note');
  if (!note || note.length > 1200) redirect(resultPath(project,'feedback-invalid','client-feedback'));
  const { data, error } = await db.rpc('studio_client_submit_feedback', { p_project: project, p_body: note });
  redirect(resultPath(project,error || !data ? 'feedback-invalid' : 'feedback-saved','client-feedback'));
}

export async function acceptHandover(form: FormData) {
  const { project, db } = await projectForm(form);
  const revision = formRevision(form.get('revision'));
  if (revision === null || value(form,'confirm') !== 'yes') redirect(resultPath(project,'handover-invalid','client-handover'));
  const { data, error } = await db.rpc('studio_client_accept_handover',{p_project:project,p_revision:revision});
  if (!error && data === true) await db.rpc('studio_project_workflow_sync', { p_project: project });
  redirect(resultPath(project,error || data !== true ? 'handover-invalid' : 'handover-signed','client-handover'));
}
