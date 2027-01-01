'use server';

import { revalidatePath } from 'next/cache';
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

function refreshProject(id: string) {
  revalidatePath('/projects');
  revalidatePath(`/projects/${id}`);
  revalidatePath('/projects/decisions');
}

export interface PortalUpdateState {
  error?: string;
  values?: { title: string; note: string; image_url: string };
}

/** Staff and owners add a client update. Errors keep the typed values. */
export async function addPortalUpdate(_previous: PortalUpdateState | undefined, form: FormData): Promise<PortalUpdateState> {
  const { db } = await requireMember();
  const project = projectId(form);
  const values = { title: value(form, 'title'), note: value(form, 'note'), image_url: value(form, 'image_url') };
  if (!values.title || values.title.length > 160 || !values.note || values.note.length > 2000
      || (values.image_url && !isPortalImageUrl(values.image_url))) {
    return { error: 'Add a title (up to 160 characters), a note (up to 2,000) and a secure https image link, or leave it empty.', values };
  }
  const { error } = await db.from('studio_project_updates').insert({
    project_id: project, title: values.title, note: values.note, image_url: values.image_url || null
  });
  if (error) return { error: 'The update could not be saved. Refresh and try again.', values };
  refreshProject(project);
  redirect(projectUrl(project, 'update'));
}

export async function setUpdateVisibility(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const update = value(form, 'update');
  const visible = value(form, 'visible') === 'yes';
  if (!isUuid(update)) redirect(projectUrl(project, 'invalid'));
  const { error } = await db.from('studio_project_updates').update({ visible })
    .eq('id', update).eq('project_id', project);
  refreshProject(project);
  redirect(projectUrl(project, error ? 'failed' : 'visibility'));
}

export interface PaymentState {
  error?: string;
  values?: { payment_status: string };
}

/** Owner only. Errors keep the selected payment status. */
export async function setProjectPayment(_previous: PaymentState | undefined, form: FormData): Promise<PaymentState> {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const payment = value(form, 'payment_status');
  const values = { payment_status: payment };
  if (!owner) return { error: 'The studio owner sets the client payment status.', values };
  if (!isPaymentStatus(payment)) return { error: 'Choose a payment status.', values };
  const { data, error } = await db.rpc('studio_set_project_payment', { project, payment });
  if (error || !data) return { error: 'The payment status could not be saved. Refresh and try again.', values };
  refreshProject(project);
  redirect(projectUrl(project, 'payment'));
}

export async function setProjectEnquiry(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const enquiry = value(form, 'enquiry') || null;
  if (enquiry && !isUuid(enquiry)) redirect(projectUrl(project, 'invalid'));
  const { data, error } = await db.rpc('studio_set_project_enquiry', { project, enquiry });
  refreshProject(project);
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
  refreshProject(project);
  redirect(projectUrl(project, error ? 'failed' : 'visibility'));
}
