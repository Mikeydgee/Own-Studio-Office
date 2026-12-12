'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { isEnquiryId } from '../../lib/studio';
import { isPaymentStatus, isPortalImageUrl, isUuid } from '../../lib/client-portal';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const projectUrl = (project: string, notice: string) => `/projects/${project}?portal=${notice}#client-portal`;

function projectId(form: FormData) {
  const id = value(form, 'project');
  if (!isEnquiryId(id)) redirect('/projects?notice=invalid');
  return id;
}

export async function addPortalUpdate(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const title = value(form, 'title');
  const note = value(form, 'note');
  const image = value(form, 'image_url');
  if (!title || title.length > 160 || !note || note.length > 2000 || (image && !isPortalImageUrl(image))) {
    redirect(projectUrl(project, 'invalid'));
  }
  const { error } = await db.from('studio_project_updates').insert({
    project_id: project, title, note, image_url: image || null
  });
  redirect(projectUrl(project, error ? 'failed' : 'update'));
}

export async function setUpdateVisibility(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const update = value(form, 'update');
  const visible = value(form, 'visible') === 'yes';
  if (!isUuid(update)) redirect(projectUrl(project, 'invalid'));
  const { error } = await db.from('studio_project_updates').update({ visible })
    .eq('id', update).eq('project_id', project);
  redirect(projectUrl(project, error ? 'failed' : 'visibility'));
}

export async function setProjectPayment(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(projectUrl(project, 'owner'));
  const payment = value(form, 'payment_status');
  if (!isPaymentStatus(payment)) redirect(projectUrl(project, 'invalid'));
  const { data, error } = await db.rpc('studio_set_project_payment', { project, payment });
  redirect(projectUrl(project, error || !data ? 'failed' : 'payment'));
}

export async function setProjectEnquiry(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const enquiry = value(form, 'enquiry') || null;
  if (enquiry && !isUuid(enquiry)) redirect(projectUrl(project, 'invalid'));
  const { data, error } = await db.rpc('studio_set_project_enquiry', { project, enquiry });
  redirect(projectUrl(project, error || !data ? 'failed' : 'enquiry'));
}

export async function setDecisionVisibility(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const decision = value(form, 'decision');
  const visible = value(form, 'client_visible') === 'yes';
  if (!isUuid(decision)) redirect(projectUrl(project, 'invalid'));
  const { error } = await db.from('studio_project_decisions').update({ client_visible: visible })
    .eq('id', decision).eq('project_id', project).eq('status', 'open');
  redirect(projectUrl(project, error ? 'failed' : 'visibility'));
}
