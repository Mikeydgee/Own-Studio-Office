import type { SupabaseClient } from '@supabase/supabase-js';
import { team, type Agent, type Status } from './studio.ts';

export const taskQuestionMin = 8;
export const taskQuestionMax = 2_000;
export const taskAnswerMin = 1;
export const taskAnswerMax = 4_000;

export type TaskQuestionStatus = 'waiting' | 'answered';

export interface TaskQuestion {
  id: string;
  task_id: string;
  asked_by: Agent;
  question: string;
  status: TaskQuestionStatus;
  answer: string | null;
  asked_at: string;
  answered_at: string | null;
  asked_by_user?: string | null;
  answered_by?: string | null;
}

function hasControl(value: string, allowLineBreaks = false) {
  return allowLineBreaks
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    : /[\u0000-\u001f\u007f]/.test(value);
}

/** Validate the fact request before the database records it. */
export function parseTaskQuestion(value: string): string | null {
  const question = value.trim();
  if (question.length < taskQuestionMin || question.length > taskQuestionMax || hasControl(question, true)) return null;
  return question;
}

/** Robin Banks's answer is stored exactly as he sends it, with line breaks allowed. */
export function parseTaskAnswer(value: string): string | null {
  const answer = value.trim();
  if (answer.length < taskAnswerMin || answer.length > taskAnswerMax || hasControl(answer, true)) return null;
  return answer;
}

const waitingLabel = 'With Robin Banks for information';

export function taskQuestionState(question: Pick<TaskQuestion, 'status'>) {
  return question.status === 'waiting' ? waitingLabel : 'Robin Banks answered';
}

/** One owner for the rule that pauses a task at its desk. */
export function taskQuestionBlocked(question?: Pick<TaskQuestion, 'status'> | null) {
  return question?.status === 'waiting';
}

/** Say who holds the request, and whether it has come back. */
export function taskQuestionLabel(question: Pick<TaskQuestion, 'status' | 'asked_by'>) {
  const askedBy = team[question.asked_by].name;
  return question.status === 'waiting' ? waitingLabel : `Back with ${askedBy}`;
}

/** A compact route for the separate map leg. */
export function taskQuestionRoute(question: Pick<TaskQuestion, 'status' | 'asked_by'>) {
  const askedBy = team[question.asked_by].name;
  return question.status === 'waiting' ? `${askedBy} → Robin Banks` : `${askedBy} → Robin Banks → ${askedBy}`;
}

export const taskQuestionColumns = 'id,task_id,asked_by,question,status,answer,asked_at,answered_at';

export interface WaitingTaskQuestion extends TaskQuestion {
  task_title: string;
  task_agent: Agent;
  task_status: Status;
}

/** The one message-level check the send actions share. A read failure is not a pause. */
export async function waitingForFact(db: Pick<SupabaseClient, 'from'>, taskId: string) {
  const { data, error } = await db.from('studio_task_questions')
    .select('id').eq('task_id', taskId).eq('status', 'waiting').maybeSingle();
  return { waiting: Boolean(data), error: Boolean(error) };
}

/**
 * Every waiting question, with its task. The Today page reads only the newest
 * hundred tasks, so this is the one read the owner list can rely on.
 */
export async function readWaitingTaskQuestions(db: SupabaseClient) {
  const { data, error } = await db.rpc('studio_waiting_task_questions');
  return { questions: (data ?? []) as WaitingTaskQuestion[], error: Boolean(error) };
}

/** The database view owns the latest row per task, so no page-level cap can hide one. */
export async function readLatestTaskQuestions(db: SupabaseClient, taskIds: string[]) {
  if (!taskIds.length) return { questions: {} as Record<string, TaskQuestion>, error: false };
  const { data, error } = await db.from('studio_task_questions_latest')
    .select(taskQuestionColumns).in('task_id', taskIds);
  return {
    questions: Object.fromEntries(((data ?? []) as TaskQuestion[]).map((question) => [question.task_id, question])),
    error: Boolean(error)
  };
}

export interface OwnerAnswer {
  id: string;
  question: string;
  answer: string;
  answered_at: string | null;
}

const ownerAnswerQuestionMax = 1_000;
const ownerAnswerTextMax = 2_000;
const ownerAnswerHistoryMax = 20;

/**
 * Every answer John has already given for this task, oldest first, so a
 * continued task never asks the same fact again. The answer named by
 * resume_question_id is returned on its own as well.
 */
export function ownerAnswers(
  rows: readonly Pick<TaskQuestion, 'id' | 'question' | 'status' | 'answer' | 'answered_at'>[],
  resumeId?: string | null
) {
  const answered: OwnerAnswer[] = rows
    .filter((row) => row.status === 'answered' && typeof row.answer === 'string' && row.answer.trim().length > 0)
    .map((row) => ({
      id: row.id,
      question: row.question.trim().slice(0, ownerAnswerQuestionMax),
      answer: (row.answer as string).trim().slice(0, ownerAnswerTextMax),
      answered_at: row.answered_at
    }))
    .sort((a, b) => (a.answered_at ?? '').localeCompare(b.answered_at ?? ''))
    .slice(-ownerAnswerHistoryMax);
  const resumedAnswer = resumeId ? answered.find((row) => row.id === resumeId) ?? null : null;
  return {
    answeredQuestions: answered.map(({ question, answer, answered_at }) => ({ question, answer, answered_at })),
    resumedAnswer
  };
}
