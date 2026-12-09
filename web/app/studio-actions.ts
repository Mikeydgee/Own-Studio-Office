'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { modelConfigured, outboundConfigured } from '../lib/config';
import { getEnquiry } from '../lib/enquiries';
import { isEmail, isEnquiryId, lanes, studioDate, team, type Agent, type Lane } from '../lib/studio';

function value(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}

function taskId(form: FormData) {
  const id = value(form, 'task');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) redirect('/?notice=invalid');
  return id;
}

export async function createTask(form: FormData) {
  const { db, owner } = await requireMember();
  const title = value(form, 'title');
  const detail = value(form, 'detail');
  const lane = value(form, 'lane') as Lane;
  const agent = value(form, 'agent') as Agent;
  const reference = value(form, 'reference');
  const enquiryId = value(form, 'enquiry');
  const due = value(form, 'due');
  const deadline = studioDate(due);
  if (!title || title.length > 160 || !detail || detail.length > 8000 || !lanes.includes(lane) ||
      !Object.hasOwn(team, agent) || (agent === 'oscar' && !owner) || reference.length > 200 ||
      (due && !deadline)) {
    redirect('/?notice=invalid');
  }
  const enquiry = isEnquiryId(enquiryId) ? await getEnquiry(enquiryId).catch(() => null) : null;
  if (enquiryId && !enquiry) redirect('/?notice=invalid');
  const { error } = await db.from('studio_tasks').insert({
    title, detail, lane, agent, due_at: deadline, source_ref: enquiry?.reference || reference || null, source_enquiry_id: enquiry?.id ?? null
  });
  redirect(error ? '/?notice=failed' : '/?notice=created');
}

export async function changeTask(form: FormData) {
  const { db } = await requireMember();
  const transition = value(form, 'transition');
  if (!['close', 'manual', 'draft'].includes(transition) || (transition === 'draft' && !modelConfigured())) {
    redirect('/?notice=invalid');
  }
  const id = taskId(form);
  const { data, error } = await db.rpc('studio_review_task', { task: id, transition });
  redirect(`/?task=${id}&notice=${error || !data ? 'failed' : 'updated'}#review`);
}

export async function modifyTask(form: FormData) {
  const { db } = await requireMember();
  const id = taskId(form);
  const operation = value(form, 'operation');
  const due = value(form, 'due');
  const date = studioDate(due);
  const destination = `/?task=${id}`;
  if (!['edit', 'assign', 'reschedule', 'reopen'].includes(operation) || (due && !date)) {
    redirect(`${destination}&notice=invalid#review`);
  }
  const { data, error } = await db.rpc('studio_modify_task', {
    task: id, operation, changes: { agent: value(form, 'agent'), title: value(form, 'title'),
      detail: value(form, 'detail'), reason: value(form, 'reason'), due: date }
  });
  redirect(`${destination}&notice=${error || !data ? 'failed' : 'updated'}#review`);
}

export async function deleteFinishedTask(form: FormData) {
  const { db, owner } = await requireMember();
  const id = taskId(form);
  if (!owner || form.get('confirm') !== 'delete') redirect('/?notice=denied');
  const { data, error } = await db.rpc('studio_delete_finished_task', { task: id });
  redirect(error || !data ? `/?task=${id}&notice=failed#review` : '/?filter=done&notice=deleted');
}

export async function approveEmail(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner || !outboundConfigured()) redirect('/?notice=denied');
  const recipient = value(form, 'recipient').toLowerCase();
  const subject = value(form, 'subject');
  const body = value(form, 'body');
  if (!isEmail(recipient) || !subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject) ||
      !body || body.length > 10000 || value(form, 'confirmed') !== 'yes') {
    redirect('/?notice=invalid');
  }
  const { error } = await db.from('studio_outbox').insert({
    task_id: taskId(form), recipient, subject, body
  });
  if (error?.code === '23505') redirect('/?notice=duplicate');
  redirect(error ? '/?notice=failed' : '/?notice=approved');
}
