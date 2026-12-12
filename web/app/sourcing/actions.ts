'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { priceToPence, readProductPage, safeProductUrl, shareToken } from '../../lib/sourcing';
import { isEnquiryId } from '../../lib/studio';

function text(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}

function base(project?: string) {
  return isEnquiryId(project) ? `/sourcing?project=${project}` : '/sourcing';
}

function back(project: string | undefined, notice: string, hash = 'add') {
  const path = base(project);
  return `${path}${path.includes('?') ? '&' : '?'}notice=${notice}#${hash}`;
}

export async function addSourcingItem(form: FormData) {
  const { db } = await requireMember();
  const project = text(form, 'project');
  const room = text(form, 'room').slice(0, 80);
  const url = safeProductUrl(text(form, 'url'));
  const titleInput = text(form, 'title').slice(0, 160);
  const supplierInput = text(form, 'supplier').slice(0, 160);
  const leadTime = text(form, 'lead_time').slice(0, 120);
  const priceInput = text(form, 'price');
  if (!isEnquiryId(project) || !room || !url) redirect(back(project, 'invalid'));

  const price = priceInput ? priceToPence(priceInput, 'GBP') : null;
  if (priceInput && price === null) redirect(back(project, 'price'));

  let metadata = null;
  try {
    metadata = await readProductPage(url);
  } catch {
    metadata = null;
  }
  const title = titleInput || metadata?.title || '';
  if (!title) redirect(back(project, 'manual'));

  const image = metadata?.imageUrl && metadata.imageUrl.length <= 2048 ? metadata.imageUrl : null;
  const { error } = await db.from('studio_sourcing_items').insert({
    project_id: project,
    room,
    title,
    url,
    image_url: image,
    supplier: supplierInput || metadata?.supplier || null,
    price_pence: price ?? metadata?.pricePence ?? null,
    lead_time: leadTime || null
  });
  if (error) redirect(back(project, 'failed'));
  revalidatePath('/sourcing');
  redirect(back(project, 'added', `project-${project}`));
}

export async function setSourcingDecision(form: FormData) {
  const { db } = await requireMember();
  const item = text(form, 'item');
  const project = text(form, 'project');
  const decision = text(form, 'decision');
  if (!isEnquiryId(item) || !isEnquiryId(project) || !['approved', 'declined'].includes(decision)) {
    redirect(back(project, 'invalid'));
  }
  const { data, error } = await db.from('studio_sourcing_items').update({
    status: decision, decided_at: new Date().toISOString(), decided_by_name: 'Studio team',
    updated_at: new Date().toISOString()
  }).eq('id', item).eq('project_id', project).eq('status', 'proposed').select('id');
  if (error || !data?.length) redirect(back(project, 'invalid', `project-${project}`));
  revalidatePath('/sourcing');
  redirect(back(project, 'updated', `project-${project}`));
}

export async function orderSourcingItem(form: FormData) {
  const { db } = await requireMember();
  const item = text(form, 'item');
  const project = text(form, 'project');
  const order = text(form, 'order_ref').slice(0, 120);
  if (!isEnquiryId(item) || !isEnquiryId(project) || !order) {
    redirect(back(project, 'order', `project-${project}`));
  }
  const { data, error } = await db.from('studio_sourcing_items').update({
    status: 'ordered', order_ref: order, updated_at: new Date().toISOString()
  }).eq('id', item).eq('project_id', project).eq('status', 'approved').select('id');
  if (error || !data?.length) redirect(back(project, 'order', `project-${project}`));
  revalidatePath('/sourcing');
  redirect(back(project, 'ordered', `project-${project}`));
}

export interface ShareLinkState {
  message?: string;
  path?: string;
}

export async function changeSourcingLink(_: ShareLinkState, form: FormData): Promise<ShareLinkState> {
  const { db, owner } = await requireMember();
  const project = form.get('project');
  if (!owner || !isEnquiryId(project)) return { message: 'The studio owner manages share links.' };

  if (form.get('operation') === 'revoke') {
    const { error } = await db.from('studio_sourcing_links').delete().eq('project_id', project);
    return { message: error ? 'The share link could not be revoked.' : 'Share link revoked.' };
  }
  if (form.get('operation') !== 'publish') return { message: 'Choose create or revoke.' };

  const token = shareToken();
  const { error } = await db.from('studio_sourcing_links').upsert({
    project_id: project,
    token_hash: createHash('sha256').update(token).digest('hex'),
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString()
  });
  return error
    ? { message: 'The share link could not be created.' }
    : { message: 'Share link created for 30 days.', path: `/sourcing/share/${token}` };
}
