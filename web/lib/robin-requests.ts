import type { SupabaseClient } from '@supabase/supabase-js';
import { isEmail, lanes, team, type Agent, type Lane } from './studio.ts';
import { taskDraft } from './task-create.ts';
import { isProjectRecordTask, parseTaskFacts, projectRecordPlan } from './task-project-facts.ts';

export const robinRequestFieldLimit = 8;
export const robinRequestFieldLabelLimit = 120;
export const robinRequestValueLimit = 500;
export const robinRequestLongValueLimit = 2000;
export const robinRequestDetailLimit = 8000;
export const robinRequestActionLimit = 8000;

const fieldKeyPattern = /^[a-z][a-zA-Z0-9_]{0,23}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const singleLineControl = /[\u0000-\u001f\u007f]/;
const multiLineControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const placeholderLimit = 120;

export type RobinRequestKind = 'task' | 'question' | 'intake' | 'next';
export type RobinRequestState = 'open' | 'later' | 'submitted' | 'done';

export interface RobinRequestField {
  key: string;
  label: string;
  required: boolean;
  multiline: boolean;
  placeholder: string | null;
}

export type ParsedRobinRequest =
  | { kind: 'task'; agent: Agent; title: string; detail: string; lane: Lane; fields: RobinRequestField[] }
  | { kind: 'question'; questionId: string; fields: RobinRequestField[] }
  | { kind: 'next'; taskId: string };

/** The card the chat renders under one Robin Banks reply. */
export interface RobinChatRequest {
  replyId: string;
  kind: RobinRequestKind;
  state: RobinRequestState;
  resolution: string | null;
  agent: Agent | null;
  agentName: string | null;
  title: string;
  detail: string;
  lane: Lane | null;
  fields: RobinRequestField[];
  /** The created task, or the task that asked a question. */
  taskId: string | null;
  questionId: string | null;
  /** The waiting task question, for a question card. */
  question: string | null;
  /** Facts John already confirmed on the task, shown on a question card. */
  known: { label: string; value: string }[];
  clientId: string | null;
  projectId: string | null;
}

/** The short form shown when an intake command has no details to save yet. */
export const robinIntakeRequestFields: RobinRequestField[] = [
  { key: 'clientName', label: 'Client name', required: true, multiline: false, placeholder: 'Full name' },
  { key: 'clientEmail', label: 'Client email', required: false, multiline: false, placeholder: 'name@example.com' },
  { key: 'clientCompany', label: 'Company', required: false, multiline: false, placeholder: 'Company name' },
  { key: 'projectTitle', label: 'Project title', required: false, multiline: false, placeholder: 'For example, Maple House kitchen' },
  { key: 'projectType', label: 'Project type', required: false, multiline: false, placeholder: 'Residential, Commercial or eDesign' },
  { key: 'brief', label: 'Project brief', required: false, multiline: true, placeholder: 'What the client wants help with' }
];

const isAgent = (value: unknown): value is Agent => typeof value === 'string' && Object.hasOwn(team, value);
const isLane = (value: unknown): value is Lane => typeof value === 'string' && (lanes as readonly string[]).includes(value);
const text = (value: unknown) => typeof value === 'string' ? value : '';

/** Checks the stored or model-supplied fields. A bad shape returns null. */
export function parseRequestFields(value: unknown): RobinRequestField[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > robinRequestFieldLimit) return null;
  const fields: RobinRequestField[] = [];
  const keys = new Set<string>();
  const allowed = ['key', 'label', 'required', 'multiline', 'placeholder'];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some((name) => !allowed.includes(name))) return null;
    const key = row.key === undefined || row.key === '' ? `field_${index + 1}`
      : typeof row.key === 'string' ? row.key.trim() : null;
    const label = typeof row.label === 'string' ? row.label.replace(/\s+/g, ' ').trim() : '';
    if (!key || !fieldKeyPattern.test(key) || keys.has(key)) return null;
    if (!label || label.length > robinRequestFieldLabelLimit || singleLineControl.test(label)) return null;
    if (row.required !== undefined && typeof row.required !== 'boolean') return null;
    if (row.multiline !== undefined && typeof row.multiline !== 'boolean') return null;
    let placeholder: string | null = null;
    if (row.placeholder !== undefined && row.placeholder !== null) {
      if (typeof row.placeholder !== 'string') return null;
      const clean = row.placeholder.replace(/\s+/g, ' ').trim();
      if (clean) {
        if (clean.length > placeholderLimit || singleLineControl.test(clean)) return null;
        placeholder = clean;
      }
    }
    keys.add(key);
    fields.push({
      key, label, required: row.required !== false,
      multiline: row.multiline === true, placeholder
    });
  }
  return fields;
}

/**
 * The hidden Action JSON can carry one request instead of a decision card:
 * a task routed to an agent, or a question the owner answers in the chat.
 */
export function parseRobinRequestAction(raw: string | null | undefined): ParsedRobinRequest | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > robinRequestActionLimit) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.question !== undefined) {
    const questionId = typeof row.question === 'string' && uuidPattern.test(row.question.trim()) ? row.question.trim() : null;
    const fields = parseRequestFields(row.fields);
    if (!questionId || fields === null) return null;
    return { kind: 'question', questionId, fields };
  }
  if (row.next !== undefined) {
    const taskId = typeof row.next === 'string' && uuidPattern.test(row.next.trim()) ? row.next.trim() : null;
    return taskId ? { kind: 'next', taskId } : null;
  }
  if (row.request === undefined) return null;
  const input = row.request;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const request = input as Record<string, unknown>;
  const agent = isAgent(request.agent) ? request.agent : null;
  const title = typeof request.title === 'string' ? request.title.replace(/\s+/g, ' ').trim() : '';
  const detail = typeof request.detail === 'string' ? request.detail.replace(/\r\n/g, '\n').trim() : '';
  const lane = isLane(request.lane) ? request.lane : 'Studio';
  const fields = parseRequestFields(request.fields);
  if (!agent || !title || title.length > 160 || singleLineControl.test(title) || fields === null) return null;
  const body = detail || title;
  if (!body || body.length > robinRequestDetailLimit || multiLineControl.test(body)) return null;
  return { kind: 'task', agent, title, detail: body, lane, fields };
}

/** Checks the owner's typed answers against the stored fields. */
export function collectRequestValues(
  fields: RobinRequestField[], raw: unknown
): { ok: true; values: Record<string, string> } | { ok: false; error: string } {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const field of fields) {
    const entry = Object.hasOwn(input, field.key) ? input[field.key] : '';
    if (entry !== undefined && entry !== null && typeof entry !== 'string') {
      return { ok: false, error: 'Some answers could not be read. Try again.' };
    }
    const value = text(entry ?? '').replace(/\r\n/g, '\n').trim();
    if (multiLineControl.test(value)) {
      return { ok: false, error: 'Some answers contain characters that cannot be saved. Remove them and try again.' };
    }
    if (!value) {
      if (field.required) missing.push(field.label);
      continue;
    }
    const limit = field.multiline ? robinRequestLongValueLimit : robinRequestValueLimit;
    if (value.length > limit) {
      return { ok: false, error: `Keep ${field.label} under ${limit.toLocaleString('en-GB')} characters.` };
    }
    values[field.key] = value;
  }
  if (missing.length) {
    return { ok: false, error: missing.length === 1 ? `Fill in ${missing[0]}.` : `Fill in these fields: ${missing.join(', ')}.` };
  }
  return { ok: true, values };
}

/** The task brief is the owner's request followed by the answers, one per line. */
export function composeRequestDetail(detail: string, fields: RobinRequestField[], values: Record<string, string>) {
  const base = detail.replace(/\r\n/g, '\n').trim();
  const lines = fields.flatMap((field) => values[field.key] ? [`${field.label}: ${values[field.key]}`] : []);
  return [base, lines.join('\n')].filter(Boolean).join('\n\n');
}

/** A single answer box stores the words as given; several fields keep their labels. */
export function composeQuestionAnswer(fields: RobinRequestField[], values: Record<string, string>) {
  if (fields.length === 1 && fields[0].key === 'answer') return values.answer ?? '';
  return fields.flatMap((field) => values[field.key] ? [`${field.label}: ${values[field.key]}`] : []).join('\n');
}

/** True for a job that is clearly an email or a reply, not any job with the word write. */
export function emailTaskNeedsRecipient(title: string, detail: string): boolean {
  return /\b(e-?mail|reply|replies|respond)\b|\bsend\b[^\n]{0,80}\bto\b|\bwrite\s+to\b/i.test(`${title}\n${detail}`);
}

/**
 * The recipient for an email task comes from the recipient field or, when the
 * owner already gave an address for a clear email job, from the one address in
 * the request. Two different addresses are never guessed between.
 */
export function taskSourceEmail(
  title: string, detail: string, fields: RobinRequestField[], values: Record<string, string>
): { ok: true; email: string | null } | { ok: false; error: string } {
  const recipientField = fields.find((field) => field.key.toLowerCase() === 'recipient');
  if (recipientField) {
    const typed = (values[recipientField.key] ?? '').trim();
    if (typed) {
      const email = typed.toLowerCase();
      if (!isEmail(email)) return { ok: false, error: `Enter a valid email address for ${recipientField.label}.` };
      return { ok: true, email };
    }
  }
  if (!emailTaskNeedsRecipient(title, detail)) {
    return { ok: true, email: null };
  }
  const found = [...new Set(`${detail}\n${title}`.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [])]
    .map((item) => item.toLowerCase()).filter((item) => isEmail(item));
  return { ok: true, email: found.length === 1 ? found[0] : null };
}

export type RobinTaskCreateResult =
  | { ok: true; taskId: string; created: boolean }
  | { ok: false; error: string };

/** One task per reply. The chat source ref makes a second press find the first task. */
export async function createRobinRequestTask(
  db: Pick<SupabaseClient, 'from'>,
  input: { replyId: string; title: string; detail: string; lane: string; agent: string; sourceEmail?: string | null }
): Promise<RobinTaskCreateResult> {
  if (!uuidPattern.test(input.replyId) || !isAgent(input.agent) || !isLane(input.lane)) {
    return { ok: false, error: 'The request could not be checked.' };
  }
  const draft = taskDraft({
    title: input.title, detail: input.detail, lane: input.lane, agent: input.agent, source_ref: `chat:${input.replyId}`
  });
  if (!draft) return { ok: false, error: 'The request needs a title and a short description.' };
  const sourceEmail = input.sourceEmail ? input.sourceEmail.trim().toLowerCase() : '';
  const row = sourceEmail && isEmail(sourceEmail) ? { ...draft, source_email: sourceEmail } : draft;
  const { data: existing, error: existingError } = await db.from('studio_tasks')
    .select('id').eq('source_ref', draft.source_ref).limit(1).maybeSingle();
  if (existingError) return { ok: false, error: 'The task list could not be checked. Try again.' };
  if (existing && typeof existing.id === 'string') return { ok: true, taskId: existing.id, created: false };
  const { data, error } = await db.from('studio_tasks').insert(row).select('id').single();
  if (error || !data || typeof data.id !== 'string') {
    if (error?.code === '23505') {
      const { data: raced } = await db.from('studio_tasks').select('id').eq('source_ref', draft.source_ref).maybeSingle();
      if (raced && typeof raced.id === 'string') return { ok: true, taskId: raced.id, created: false };
    }
    return { ok: false, error: 'The task could not be created. Try again.' };
  }
  return { ok: true, taskId: data.id as string, created: true };
}

const defaultAnswerField: RobinRequestField = { key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null };

type RequestDb = Pick<SupabaseClient, 'from'>;

/**
 * Stores the request card for one reply after checking the live question or
 * task. A request with no missing fields starts the task at once.
 */
export async function stageRobinChatRequest(
  db: RequestDb, replyId: string, ownerId: string, request: ParsedRobinRequest
): Promise<boolean> {
  if (!uuidPattern.test(replyId) || !uuidPattern.test(ownerId)) return false;
  const now = new Date().toISOString();
  if (request.kind === 'question') {
    const { data: question, error } = await db.from('studio_task_questions')
      .select('id,task_id,asked_by,question,status').eq('id', request.questionId).maybeSingle();
    if (error || !question || question.status !== 'waiting' || !isAgent(question.asked_by)) return false;
    const taskId = uuidPattern.test(text(question.task_id)) ? text(question.task_id) : null;
    if (!taskId) return false;
    const { data: task, error: taskError } = await db.from('studio_tasks')
      .select('id,title,agent,status').eq('id', taskId).maybeSingle();
    if (taskError || !task || task.status === 'done') return false;
    const title = text(task.title).replace(/\s+/g, ' ').trim().slice(0, 160) || 'Task question';
    const fields = request.fields.length ? request.fields : [defaultAnswerField];
    const { error: saveError } = await db.from('studio_robin_chat_requests').upsert({
      reply_id: replyId, owner_id: ownerId, kind: 'question', agent: question.asked_by, title,
      detail: null, lane: null, fields, state: 'open', resolution: null,
      task_id: taskId, question_id: request.questionId, client_id: null, project_id: null, updated_at: now
    }, { onConflict: 'reply_id' });
    return !saveError;
  }
  if (request.kind === 'next') {
    const { data: task, error } = await db.from('studio_tasks')
      .select('id,title,detail,status,project_id,confirmed_facts').eq('id', request.taskId).maybeSingle();
    if (error || !task || task.status !== 'review' || task.project_id) return false;
    const plan = projectRecordPlan({
      id: request.taskId, title: text(task.title), detail: text(task.detail), confirmed_facts: task.confirmed_facts
    });
    if (!plan) return false;
    const { data: waiting, error: waitError } = await db.from('studio_task_questions')
      .select('id').eq('task_id', request.taskId).eq('status', 'waiting').limit(1);
    if (waitError || (Array.isArray(waiting) && waiting.length > 0)) return false;
    const title = text(task.title).replace(/\s+/g, ' ').trim().slice(0, 160) || 'Set up the project record';
    const { error: saveError } = await db.from('studio_robin_chat_requests').upsert({
      reply_id: replyId, owner_id: ownerId, kind: 'next', agent: null, title,
      detail: null, lane: null, fields: [], state: 'open', resolution: null,
      task_id: request.taskId, question_id: null, client_id: null, project_id: null, updated_at: now
    }, { onConflict: 'reply_id' });
    return !saveError;
  }
  if (!request.title.trim() || request.title.length > 160 || request.detail.length > robinRequestDetailLimit) return false;
  // A clear email job without a recipient always asks who to write to, even if
  // the model left the field out; the address is never guessed.
  const storedFields = [...request.fields];
  const email = taskSourceEmail(request.title, request.detail, request.fields, {});
  if (email.ok && !email.email && emailTaskNeedsRecipient(request.title, request.detail)
      && !storedFields.some((field) => field.key.toLowerCase() === 'recipient')
      && storedFields.length < robinRequestFieldLimit) {
    storedFields.push({ key: 'recipient', label: 'Who should the email go to?', required: true, multiline: false, placeholder: 'name@example.com' });
  }
  const base = {
    reply_id: replyId, owner_id: ownerId, kind: 'task', agent: request.agent, title: request.title,
    detail: request.detail, lane: request.lane, fields: storedFields, state: 'open', resolution: null,
    task_id: null, question_id: null, client_id: null, project_id: null, updated_at: now
  };
  if (!storedFields.length) {
    const created = await createRobinRequestTask(db, {
      replyId, title: request.title, detail: request.detail, lane: request.lane, agent: request.agent,
      sourceEmail: email.ok ? email.email : null
    });
    if (created.ok) {
      const { error } = await db.from('studio_robin_chat_requests').upsert({
        ...base, state: 'submitted', task_id: created.taskId, resolution: `Sent to ${team[request.agent].name}.`
      }, { onConflict: 'reply_id' });
      return !error;
    }
  }
  // A failed start leaves the card open with Save and submit so John can retry.
  const { error } = await db.from('studio_robin_chat_requests').upsert(base, { onConflict: 'reply_id' });
  return !error;
}

export type RobinProjectCreateResult =
  | { ok: true; projectId: string; title: string; created: boolean; resolution: string }
  | { ok: false; error: string };

/**
 * Creates the project record for a next-step card from the task's confirmed
 * facts only. The browser sends no project values. The task is linked and
 * closed, and every open next-step card for the task is marked done.
 */
export async function createProjectRecordFromTask(
  db: Pick<SupabaseClient, 'from'>,
  input: { taskId: string; ownerId: string; replyId: string }
): Promise<RobinProjectCreateResult> {
  if (!uuidPattern.test(input.taskId) || !uuidPattern.test(input.ownerId) || !uuidPattern.test(input.replyId)) {
    return { ok: false, error: 'This task could not be found. Open the task to check it.' };
  }
  const { data: task, error } = await db.from('studio_tasks')
    .select('id,title,detail,status,project_id,confirmed_facts').eq('id', input.taskId).maybeSingle();
  if (error || !task) return { ok: false, error: 'This task could not be found. Open the task to check it.' };
  const title = text(task.title).replace(/\s+/g, ' ').trim();
  const now = new Date().toISOString();
  if (typeof task.project_id === 'string' && uuidPattern.test(task.project_id)) {
    const resolution = 'Project record already created. Open the project to continue.';
    await db.from('studio_robin_chat_requests')
      .update({ project_id: task.project_id, state: 'done', resolution, updated_at: now })
      .eq('task_id', input.taskId).eq('kind', 'next').in('state', ['open', 'later']);
    return { ok: true, projectId: task.project_id, title, created: false, resolution };
  }
  if (task.status !== 'review') return { ok: false, error: 'This task is no longer open. Open the task to check it.' };
  if (!isProjectRecordTask({ title, detail: text(task.detail) })) {
    return { ok: false, error: 'This task is not a project setup task, so no project record was created.' };
  }
  const facts = parseTaskFacts(task.confirmed_facts);
  if (!facts.length) return { ok: false, error: 'This task has no confirmed facts yet. Open the task to add them.' };
  const prefill = projectRecordPlan({
    id: input.taskId, title, detail: text(task.detail), confirmed_facts: task.confirmed_facts
  });
  if (!prefill) {
    return { ok: false, error: 'The confirmed facts do not give a project title and type yet. Use Edit details first.' };
  }
  const sourceRef = `task:${input.taskId}`;
  const finish = async (projectId: string, created: boolean): Promise<RobinProjectCreateResult> => {
    const { error: linkError } = await db.from('studio_tasks')
      .update({ project_id: projectId, status: 'done', closed_by: input.ownerId, closed_at: now })
      .eq('id', input.taskId).is('project_id', null);
    if (linkError) {
      console.error('Studio Desk project record did not link back to its task');
      return { ok: false, error: 'The project record was created, but it could not be linked to the task. Try again.' };
    }
    const resolution = created ? 'Project record created. Open the project to continue.'
      : 'Project record already created. Open the project to continue.';
    const { error: cardError } = await db.from('studio_robin_chat_requests')
      .update({ project_id: projectId, state: 'done', resolution, updated_at: now })
      .eq('task_id', input.taskId).eq('kind', 'next').in('state', ['open', 'later']);
    if (cardError) console.error('Studio Desk project record cards could not be closed');
    return { ok: true, projectId, title: created ? prefill.title : title, created, resolution };
  };
  const { data: project, error: projectError } = await db.from('studio_projects').insert({
    title: prefill.title, project_type: prefill.project_type, source_ref: sourceRef,
    source_brief: prefill.source_brief || null, client_name: prefill.client_name || null,
    client_company: prefill.client_company || null, location: prefill.location || null,
    description: prefill.description || null
  }).select('id').single();
  if (projectError?.code === '23505') {
    const { data: existing } = await db.from('studio_projects').select('id').eq('source_ref', sourceRef).maybeSingle();
    if (existing && uuidPattern.test(text(existing.id))) return finish(text(existing.id), false);
  }
  if (projectError || !project || typeof project.id !== 'string' || !uuidPattern.test(project.id)) {
    return { ok: false, error: 'The project record could not be created. Try again, or use Edit details first.' };
  }
  return finish(project.id, true);
}

/** True when the owner is asking for the project record of a review task. */
export function isProjectRecordRequest(value: string) {
  return /^\s*create\s+(?:the\s+)?project\s+record[.!]?\s*$/i.test(value);
}

/**
 * Picks the review task that a project-record request refers to from the
 * recent chat text. Two tasks can both be ready, so shared words alone do
 * not decide the match.
 */
export function pickProjectRecordTask(
  tasks: { id: string; title: string; detail?: string | null }[], recentText: string
): { id: string; title: string } | null {
  const eligible = tasks.filter((task) => isProjectRecordTask(task));
  if (eligible.length === 0) return null;
  if (eligible.length === 1) return eligible[0];
  const skip = new Set(['set', 'up', 'the', 'project', 'for', 'and', 'a', 'an', 'of', 'to', 'new',
    'create', 'record', 'plan', 'task', 'make', 'build', 'write', 'draft', 'with', 'on', 'in', 'at']);
  const words = new Set(recentText.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  let best: { id: string; title: string } | null = null;
  let bestScore = 0;
  let tied = false;
  for (const task of eligible) {
    const tokens = [...new Set((task.title.toLowerCase().match(/[a-z0-9]+/g) ?? [])
      .filter((word) => word.length > 1 && !skip.has(word)))];
    const score = tokens.reduce((total, word) => total + (words.has(word) ? 1 : 0), 0);
    if (score > bestScore) { best = task; bestScore = score; tied = false; }
    else if (score > 0 && score === bestScore) tied = true;
  }
  return bestScore > 0 && !tied ? best : null;
}

/** The short intake form for a create-client or create-project command with missing details. */
export async function stageRobinIntakeRequest(db: RequestDb, replyId: string, ownerId: string): Promise<boolean> {
  if (!uuidPattern.test(replyId) || !uuidPattern.test(ownerId)) return false;
  const { error } = await db.from('studio_robin_chat_requests').upsert({
    reply_id: replyId, owner_id: ownerId, kind: 'intake', agent: null, title: 'New client or project',
    detail: null, lane: null, fields: robinIntakeRequestFields, state: 'open', resolution: null,
    task_id: null, question_id: null, client_id: null, project_id: null, updated_at: new Date().toISOString()
  }, { onConflict: 'reply_id' });
  return !error;
}

type RequestMessage = { id: string; author: string; state: string };
type Row = Record<string, unknown>;
const emptyResult = { data: [] as Row[], error: null };
const readState = (value: unknown): RobinRequestState =>
  value === 'later' || value === 'submitted' || value === 'done' ? value : 'open';
const idOrNull = (value: unknown) => uuidPattern.test(text(value)) ? text(value) : null;

/** Adds the stored request card to each sent Robin Banks message. */
export async function readRobinChatRequests<T extends RequestMessage>(
  db: RequestDb, messages: T[]
): Promise<(T & { request?: RobinChatRequest })[]> {
  const eligible = messages
    .filter((message) => message.author === 'michael' && message.state === 'sent' && uuidPattern.test(message.id))
    .map((message) => message.id);
  if (!eligible.length) return messages;
  try {
    const { data, error } = await db.from('studio_robin_chat_requests')
      .select('reply_id,kind,agent,title,detail,lane,fields,state,resolution,task_id,question_id,client_id,project_id')
      .in('reply_id', eligible);
    if (error || !Array.isArray(data) || !data.length) return messages;
    const cards = (data as Row[]).filter((row) => typeof row.reply_id === 'string' && eligible.includes(row.reply_id));
    if (!cards.length) return messages;
    const questionIds = [...new Set(cards
      .filter((row) => row.kind === 'question' && uuidPattern.test(text(row.question_id)))
      .map((row) => text(row.question_id)))];
    const questions = questionIds.length
      ? await db.from('studio_task_questions').select('id,question,status').in('id', questionIds) : emptyResult;
    const questionRows = new Map(((questions.data ?? []) as Row[]).map((row) => [text(row.id), row]));
    // The confirmed facts of each task fill a question card's known list.
    const factTaskIds = [...new Set(cards
      .filter((row) => row.kind === 'question' && uuidPattern.test(text(row.task_id)))
      .map((row) => text(row.task_id)))];
    const factRows = factTaskIds.length
      ? await db.from('studio_tasks').select('id,confirmed_facts').in('id', factTaskIds) : emptyResult;
    // A closed next-step card still shows the project link once the task has one.
    const nextTaskIds = [...new Set(cards
      .filter((row) => row.kind === 'next' && uuidPattern.test(text(row.task_id)))
      .map((row) => text(row.task_id)))];
    const nextRows = nextTaskIds.length
      ? await db.from('studio_tasks').select('id,project_id').in('id', nextTaskIds) : emptyResult;
    const linkedProjects = new Map<string, string>();
    for (const row of (nextRows.data ?? []) as Row[]) {
      const id = text(row.id);
      const linked = idOrNull(row.project_id);
      if (id && linked) linkedProjects.set(id, linked);
    }
    const knownByTask = new Map<string, { label: string; value: string }[]>();
    for (const row of (factRows.data ?? []) as Row[]) {
      const id = text(row.id);
      const list: { label: string; value: string }[] = [];
      if (Array.isArray(row.confirmed_facts)) {
        for (const item of row.confirmed_facts.slice(-40)) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const entry = item as Row;
          const label = text(entry.label).replace(/\s+/g, ' ').trim().slice(0, 120);
          const value = text(entry.value).replace(/\r\n?/g, '\n').trim().slice(0, 2000);
          if (label && value) list.push({ label, value });
        }
      }
      if (id) knownByTask.set(id, list);
    }
    const byReply = new Map<string, RobinChatRequest>();
    for (const row of cards) {
      const replyId = row.reply_id as string;
      const kind: RobinRequestKind | null = row.kind === 'task' || row.kind === 'question' || row.kind === 'intake' || row.kind === 'next'
        ? row.kind : null;
      const title = text(row.title).replace(/\s+/g, ' ').trim();
      const fields = parseRequestFields(row.fields);
      if (!kind || !title || title.length > 160 || fields === null) continue;
      const state = readState(row.state);
      const resolution = typeof row.resolution === 'string' && row.resolution.trim() ? row.resolution.trim().slice(0, 300) : null;
      const taskId = idOrNull(row.task_id);
      const questionId = idOrNull(row.question_id);
      const clientId = idOrNull(row.client_id);
      const projectId = idOrNull(row.project_id);
      const detailRaw = text(row.detail).replace(/\r\n/g, '\n').trim();
      const detail = detailRaw.length <= robinRequestDetailLimit ? detailRaw : '';
      const lane = isLane(row.lane) ? row.lane : null;
      const card = (extra: Partial<RobinChatRequest>): RobinChatRequest => ({
        replyId, kind, state, resolution, agent: null, agentName: null, title, detail, lane: null,
        fields, taskId: null, questionId: null, question: null, known: [], clientId: null, projectId: null, ...extra
      });
      if (kind === 'intake') {
        if (row.agent !== null && row.agent !== undefined) continue;
        byReply.set(replyId, card({ detail: '', clientId, projectId }));
        continue;
      }
      if (kind === 'next') {
        if (!taskId) continue;
        const linked = projectId ?? linkedProjects.get(taskId) ?? null;
        if (linked && (state === 'open' || state === 'later')) {
          byReply.set(replyId, card({
            detail: '', taskId, projectId: linked, state: 'done',
            resolution: 'Project record already created. Open the project to continue.'
          }));
          continue;
        }
        byReply.set(replyId, card({ detail: '', taskId, projectId: linked }));
        continue;
      }
      const agent = isAgent(row.agent) ? row.agent : null;
      if (!agent) continue;
      const agentName = team[agent].name;
      if (kind === 'task') {
        byReply.set(replyId, card({ agent, agentName, lane: lane ?? 'Studio', taskId }));
        continue;
      }
      const questionRow = questionId ? questionRows.get(questionId) : undefined;
      const question = text(questionRow?.question).trim();
      if (!questionId || !taskId || !questionRow || !question) continue;
      const known = knownByTask.get(taskId) ?? [];
      // A question answered on the task closes the open chat card.
      if (questionRow.status !== 'waiting' && (state === 'open' || state === 'later')) {
        byReply.set(replyId, card({ agent, agentName, taskId, questionId, question, known, detail: '',
          state: 'done', resolution: 'Question answered.' }));
        continue;
      }
      byReply.set(replyId, card({ agent, agentName, taskId, questionId, question, known, detail: '' }));
    }
    if (!byReply.size) return messages;
    return messages.map((message) => {
      const request = byReply.get(message.id);
      return request ? { ...message, request } : message;
    });
  } catch {
    return messages;
  }
}
