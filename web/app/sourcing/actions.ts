'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { formRevision } from '../../lib/record-revision';
import {
  canAdvanceSourcing, canLinkSourcingDecision, isSourcingDate, isSourcingStatus, priceToPence,
  sourcingToday, type SourcingStatus
} from '../../lib/sourcing';
import { readProductPage, safeProductUrl, shareToken } from '../../lib/sourcing-read';
import { isEnquiryId } from '../../lib/studio';

export interface SourcingFormState {
  error?: string;
  values?: Record<string, string>;
}

function text(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}

function values(form: FormData, keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, text(form, key)]));
}

function base(project?: string) {
  return isEnquiryId(project) ? `/sourcing?project=${project}` : '/sourcing';
}

function back(project: string | undefined, notice: string, hash = 'add') {
  const path = base(project);
  return `${path}${path.includes('?') ? '&' : '?'}notice=${notice}#${hash}`;
}

export async function addSourcingItem(_: SourcingFormState, form: FormData): Promise<SourcingFormState> {
  const { db } = await requireMember();
  const entered = values(form, [
    'project', 'room', 'url', 'title', 'supplier', 'price', 'lead_time',
    'quantity', 'finish', 'needed_on', 'decision_id'
  ]);
  const project = entered.project;
  const room = entered.room;
  const url = safeProductUrl(entered.url);
  const titleInput = entered.title;
  const supplierInput = entered.supplier;
  const leadTime = entered.lead_time;
  const priceInput = entered.price;
  const quantityText = entered.quantity || '1';
  const quantity = Number(quantityText);
  const finish = entered.finish;
  const neededOn = entered.needed_on;
  const decisionId = entered.decision_id;

  if (!isEnquiryId(project) || !room || room.length > 80 || !url) {
    return { error: 'Check the project, room and public HTTPS product link.', values: entered };
  }
  if (titleInput.length > 160 || supplierInput.length > 160 || leadTime.length > 120 || finish.length > 200) {
    return { error: 'One of the text fields is too long. Shorten it and try again.', values: entered };
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) {
    return { error: 'Enter a whole quantity from 1 to 9,999.', values: entered };
  }
  if (neededOn && !isSourcingDate(neededOn)) {
    return { error: 'Enter a valid needed-on-site date.', values: entered };
  }
  if (decisionId && !isEnquiryId(decisionId)) {
    return { error: 'Choose a valid linked decision.', values: entered };
  }
  if (decisionId) {
    const { data } = await db.from('studio_project_decisions').select('id,status')
      .eq('id', decisionId).eq('project_id', project).maybeSingle();
    if (!data || !canLinkSourcingDecision(data.status)) {
      return { error: 'Link an open or approved decision on this project.', values: entered };
    }
  }

  const price = priceInput ? priceToPence(priceInput, 'GBP') : null;
  if (priceInput && price === null) {
    return { error: 'Enter the price in pounds, for example 1250.00.', values: entered };
  }

  let metadata = null;
  try {
    metadata = await readProductPage(url);
  } catch {
    metadata = null;
  }
  const title = titleInput || metadata?.title || '';
  if (!title) {
    return { error: 'The page could not be read. Add the product title by hand and try again.', values: entered };
  }

  const image = metadata?.imageUrl && metadata.imageUrl.length <= 2048 ? metadata.imageUrl : null;
  const { error } = await db.from('studio_sourcing_items').insert({
    project_id: project,
    room,
    title: title.slice(0, 160),
    url,
    image_url: image,
    supplier: (supplierInput || metadata?.supplier || null)?.slice(0, 160) || null,
    price_pence: price ?? metadata?.pricePence ?? null,
    lead_time: leadTime || null,
    quantity,
    finish: finish || null,
    needed_on: neededOn || null,
    decision_id: decisionId || null
  });
  if (error) return { error: 'The product could not be saved. Try again.', values: entered };
  revalidatePath('/sourcing');
  redirect(back(project, 'added', `project-${project}`));
}

export async function setSourcingDecision(form: FormData) {
  const { db } = await requireMember();
  const item = text(form, 'item');
  const project = text(form, 'project');
  const decision = text(form, 'decision');
  const revision = formRevision(form.get('revision'));
  if (!isEnquiryId(item) || !isEnquiryId(project) || revision === null || !['approved', 'declined'].includes(decision)) {
    redirect(back(project, 'invalid'));
  }
  const { data, error } = await db.rpc('studio_sourcing_studio_decide', {
    project, item, expected_revision: revision, decision
  });
  if (error || !data) redirect(back(project, 'invalid', `project-${project}`));
  revalidatePath('/sourcing');
  redirect(back(project, 'updated', `project-${project}`));
}

export async function orderSourcingItem(_: SourcingFormState, form: FormData): Promise<SourcingFormState> {
  const { db } = await requireMember();
  const entered = values(form, ['item', 'project', 'order_ref', 'committed_on', 'expected_on']);
  const item = entered.item;
  const project = entered.project;
  const order = entered.order_ref;
  const revision = formRevision(form.get('revision'));
  const today = sourcingToday();
  const committedOn = entered.committed_on || today;
  const expectedOn = entered.expected_on;

  if (!isEnquiryId(item) || !isEnquiryId(project) || !order || order.length > 120) {
    return { error: 'Add an order reference before you mark this item as ordered.', values: entered };
  }
  if (revision === null) return { error: 'Review the current item details before ordering.', values: entered };
  if (!isSourcingDate(committedOn) || committedOn > today) {
    return { error: 'Enter a valid commitment date that is not in the future.', values: entered };
  }
  if (expectedOn && (!isSourcingDate(expectedOn) || expectedOn < committedOn)) {
    return { error: 'The expected arrival must be on or after the commitment date.', values: entered };
  }

  const { data, error } = await db.from('studio_sourcing_items').update({
    status: 'ordered', order_ref: order, committed_on: committedOn,
    expected_on: expectedOn || null, updated_at: new Date().toISOString()
  }).eq('id', item).eq('project_id', project).eq('status', 'approved')
    .eq('terms_revision', revision).eq('decision_revision', revision)
    .is('voided_at', null).select('id');
  if (error || !data?.length) {
    return { error: 'That item is not ready to order. Refresh and try again.', values: entered };
  }
  revalidatePath('/sourcing');
  redirect(back(project, 'ordered', `project-${project}`));
}

export async function updateSourcingItem(_: SourcingFormState, form: FormData): Promise<SourcingFormState> {
  const { db } = await requireMember();
  const entered = values(form, [
    'item', 'project', 'quantity', 'finish', 'needed_on', 'expected_on',
    'delivery_confirmed_on', 'decision_id'
  ]);
  const item = entered.item;
  const project = entered.project;
  const revision = formRevision(form.get('revision'));
  const quantity = Number(entered.quantity || '1');
  const finish = entered.finish;
  const neededOn = entered.needed_on;
  const expectedOn = entered.expected_on;
  const deliveryConfirmedOn = entered.delivery_confirmed_on;
  const decisionId = entered.decision_id;
  const today = sourcingToday();

  if (!isEnquiryId(item) || !isEnquiryId(project)) {
    return { error: 'That schedule item could not be found.', values: entered };
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) {
    return { error: 'Enter a whole quantity from 1 to 9,999.', values: entered };
  }
  if (finish.length > 200) {
    return { error: 'The finish or sample is too long.', values: entered };
  }
  if (revision === null) return { error: 'Refresh the item before editing its details.', values: entered };
  if ((neededOn && !isSourcingDate(neededOn)) || (expectedOn && !isSourcingDate(expectedOn)) ||
      (deliveryConfirmedOn && !isSourcingDate(deliveryConfirmedOn))) {
    return { error: 'Enter valid dates for the schedule.', values: entered };
  }
  if (deliveryConfirmedOn && deliveryConfirmedOn > today) {
    return { error: 'The delivery confirmation date cannot be in the future.', values: entered };
  }
  if (decisionId && !isEnquiryId(decisionId)) {
    return { error: 'Choose a valid linked decision.', values: entered };
  }
  if (decisionId) {
    const { data } = await db.from('studio_project_decisions').select('id,status')
      .eq('id', decisionId).eq('project_id', project).maybeSingle();
    if (!data || !canLinkSourcingDecision(data.status)) {
      return { error: 'Link an open or approved decision on this project.', values: entered };
    }
  }

  const { data: current, error: readError } = await db.from('studio_sourcing_items')
    .select('committed_on').eq('id', item).eq('project_id', project).is('voided_at', null).maybeSingle();
  if (readError || !current) {
    return { error: 'That schedule item could not be found. Refresh and try again.', values: entered };
  }
  if (current.committed_on && expectedOn && expectedOn < current.committed_on) {
    return { error: 'The expected arrival must be on or after the commitment date.', values: entered };
  }
  if (current.committed_on && deliveryConfirmedOn && deliveryConfirmedOn < current.committed_on) {
    return { error: 'The delivery confirmation must be on or after the commitment date.', values: entered };
  }

  const { data, error } = await db.from('studio_sourcing_items').update({
    quantity,
    finish: finish || null,
    needed_on: neededOn || null,
    expected_on: expectedOn || null,
    delivery_confirmed_on: deliveryConfirmedOn || null,
    decision_id: decisionId || null,
    updated_at: new Date().toISOString()
  }).eq('id', item).eq('project_id', project).eq('terms_revision', revision).is('voided_at', null).select('id');
  if (error || !data?.length) {
    return { error: error?.code === '23514'
      ? 'These changes could not be saved. To change the quantity or finish of an ordered item, ask the owner to void it and add a replacement.'
      : 'The schedule details could not be saved. Refresh and try again.', values: entered };
  }
  revalidatePath('/sourcing');
  redirect(back(project, 'details', `project-${project}`));
}

export async function advanceSourcingItem(form: FormData) {
  const { db } = await requireMember();
  const item = text(form, 'item');
  const project = text(form, 'project');
  const next = text(form, 'next');
  const revision = formRevision(form.get('revision'));
  if (revision === null || !isEnquiryId(item) || !isEnquiryId(project) || !isSourcingStatus(next) ||
      !['sample_ordered', 'delivered', 'installed'].includes(next)) {
    redirect(back(project, 'invalid'));
  }

  const { data: current, error } = await db.from('studio_sourcing_items')
    .select('status').eq('id', item).eq('project_id', project).is('voided_at', null)
    .maybeSingle<{ status: SourcingStatus }>();
  if (error || !current || !canAdvanceSourcing(current.status, next)) {
    redirect(back(project, 'invalid', `project-${project}`));
  }

  const { data, error: updateError } = await db.from('studio_sourcing_items').update({
    status: next, updated_at: new Date().toISOString()
  }).eq('id', item).eq('project_id', project).eq('status', current.status)
    .eq('terms_revision', revision).is('voided_at', null).select('id');
  if (updateError || !data?.length) redirect(back(project, 'invalid', `project-${project}`));
  revalidatePath('/sourcing');
  redirect(back(project, next === 'sample_ordered' ? 'sample' : next, `project-${project}`));
}

export async function voidSourcingItem(_: SourcingFormState, form: FormData): Promise<SourcingFormState> {
  const { db, owner } = await requireMember();
  const entered = values(form, ['item', 'project', 'reason']);
  const item = entered.item;
  const project = entered.project;
  const reason = entered.reason;
  if (!owner) return { error: 'Only a studio owner can void a schedule item.', values: entered };
  if (!isEnquiryId(item) || !isEnquiryId(project) || !reason || reason.length > 500) {
    return { error: 'Add a reason of up to 500 characters.', values: entered };
  }
  const { data, error } = await db.rpc('studio_void_sourcing_item', { item, reason });
  if (error || !data) {
    return { error: 'The item could not be voided. Refresh and try again.', values: entered };
  }
  revalidatePath('/sourcing');
  redirect(back(project, 'voided', `project-${project}`));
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
    // Keep the row for the audit trail. Every token read refuses a revoked link.
    const { error } = await db.from('studio_sourcing_links')
      .update({ revoked_at: new Date().toISOString() }).eq('project_id', project);
    return { message: error ? 'The share link could not be revoked.' : 'Share link revoked.' };
  }
  if (form.get('operation') !== 'publish') return { message: 'Choose create or revoke.' };

  const token = shareToken();
  const { error } = await db.from('studio_sourcing_links').upsert({
    project_id: project,
    token_hash: createHash('sha256').update(token).digest('hex'),
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    revoked_at: null
  });
  return error
    ? { message: 'The share link could not be created.' }
    : { message: 'Share link created for 30 days.', path: `/sourcing/share/${token}` };
}
