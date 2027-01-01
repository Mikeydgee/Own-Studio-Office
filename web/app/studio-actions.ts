'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { startAgentWorkNow } from '../lib/agent-wake';
import { recordApproval } from '../lib/approval-memory';
import { modelConfigured, outboundConfigured } from '../lib/config';
import { getEnquiry } from '../lib/enquiries';
import { isEnquiryId, lanes, studioDate, team, type Agent, type Lane } from '../lib/studio';
import { approveTaskEmail } from '../lib/task-email-approval';
import { parseTaskAnswer, parseTaskQuestion } from '../lib/task-questions';
import { saveTask, taskDraft } from '../lib/task-create';

function value(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}

function isUuid(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function taskId(form: FormData) {
  const id = value(form, 'task');
  if (!isUuid(id)) redirect('/?notice=invalid');
  return id;
}

function questionId(form: FormData) {
  const id = value(form, 'question');
  if (!isUuid(id)) redirect('/?notice=invalid');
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
  const draft = taskDraft({
    title, detail, lane, agent, due_at: deadline,
    source_ref: enquiry?.reference || reference || null,
    source_enquiry_id: enquiry?.id ?? null
  });
  if (!draft) redirect('/?notice=invalid');
  const { id, error } = await saveTask(db, draft);
  if (!error && id) startAgentWorkNow(id);
  redirect(error || !id ? '/?notice=failed' : '/?notice=created');
}

export async function changeTask(form: FormData) {
  const { db } = await requireMember();
  const id = taskId(form);
  const transition = value(form, 'transition');
  if (!['close', 'manual', 'draft'].includes(transition) || (transition === 'draft' && !modelConfigured())) {
    redirect(`/?task=${id}&notice=invalid#review`);
  }
  const { data, error } = await db.rpc('studio_review_task', { task: id, transition });
  if (!error && data && transition === 'draft') startAgentWorkNow(id);
  redirect(`/?task=${id}&notice=${error || !data ? 'failed' : 'updated'}#review`);
}

export async function raiseTaskQuestion(form: FormData) {
  const { db } = await requireMember();
  const id = taskId(form);
  const question = parseTaskQuestion(value(form, 'question'));
  if (!question) redirect(`/?task=${id}&notice=invalid#review`);
  const { data, error } = await db.rpc('studio_raise_task_question', { task: id, question });
  redirect(`/?task=${id}&notice=${error || !data ? 'failed' : 'question-sent'}#review`);
}

export async function answerTaskQuestion(form: FormData) {
  const { db, owner } = await requireMember();
  const id = taskId(form);
  const question = questionId(form);
  if (!owner) redirect(`/?task=${id}&notice=denied#review`);
  const { data: source, error: sourceError } = await db.from('studio_task_questions')
    .select('task_id').eq('id', question).maybeSingle();
  if (sourceError || !source || source.task_id !== id) redirect(`/?task=${id}&notice=invalid#review`);
  const answer = parseTaskAnswer(value(form, 'answer'));
  if (!answer) redirect(`/?task=${id}&notice=invalid#review`);
  if (form.get('mode') === 'continue') {
    const { data, error } = await db.rpc('studio_answer_and_continue_task', { task: id, question, answer });
    if (error || !data) redirect(`/?task=${id}&notice=question-continue-refused#task-question`);
    startAgentWorkNow(id);
    redirect(`/?task=${id}&notice=question-continued#review`);
  }
  const { data, error } = await db.rpc('studio_answer_task_question', { question, answer });
  redirect(`/?task=${id}&notice=${error || !data ? 'failed' : 'question-answered'}#review`);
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
  if (!error && data && operation === 'assign') startAgentWorkNow(id);
  redirect(`${destination}&notice=${error || !data ? 'failed' : 'updated'}#review`);
}

export async function deleteFinishedTask(form: FormData) {
  const { db, owner } = await requireMember();
  const id = taskId(form);
  if (!owner || form.get('confirm') !== 'delete') redirect(`/?task=${id}&notice=denied#review`);
  const { data, error } = await db.rpc('studio_delete_finished_task', { task: id });
  redirect(error || !data ? `/?task=${id}&notice=failed#review` : '/?filter=done&notice=deleted');
}

export async function approveEmail(form: FormData) {
  const { db, owner, uid } = await requireMember();
  const id = taskId(form);
  const taskPath = `/?task=${id}`;
  if (!owner || !outboundConfigured()) redirect(`${taskPath}&notice=denied#review`);
  const revision = value(form, 'revision');
  if (!isUuid(revision)) redirect(`${taskPath}&notice=approval-stale#review`);
  const confirmed = value(form, 'confirmed') === 'yes';
  if (!confirmed) redirect(`${taskPath}&notice=invalid#review`);
  const outcome = await approveTaskEmail(db, {
    taskId: id, revision, recipient: value(form, 'recipient'), subject: value(form, 'subject'),
    body: value(form, 'body'), requestedMailbox: value(form, 'mailbox')
  });
  if (outcome === 'blocked') redirect(`/?task=${id}&notice=waiting#review`);
  if (outcome === 'queued') {
    const { data: task } = await db.from('studio_tasks').select('title,agent').eq('id', id).maybeSingle();
    const subject = value(form, 'subject').slice(0, 160);
    const label = (typeof task?.title === 'string' ? task.title.trim().slice(0, 160) : '') || subject;
    const agent = typeof task?.agent === 'string' && Object.hasOwn(team, task.agent) ? task.agent as Agent : 'michael';
    await recordApproval({
      ownerId: uid, agent, area: 'document', subject: label, subjectId: id,
      body: `The owner approved the email draft "${label}" for sending.`
    });
  }
  const notices: Record<string, string> = {
    queued: 'approved', duplicate: 'duplicate', stale: 'approval-stale',
    blocked: 'approval-blocked', invalid: 'invalid', denied: 'denied'
  };
  redirect(`${taskPath}&notice=${notices[outcome] ?? 'failed'}#review`);
}
