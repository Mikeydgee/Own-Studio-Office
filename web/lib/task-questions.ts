import { team, type Agent } from './studio.ts';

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

/** Michael's answer is stored exactly as he sends it, with line breaks allowed. */
export function parseTaskAnswer(value: string): string | null {
  const answer = value.trim();
  if (answer.length < taskAnswerMin || answer.length > taskAnswerMax || hasControl(answer, true)) return null;
  return answer;
}

export function taskQuestionState(question: Pick<TaskQuestion, 'status'>) {
  return question.status === 'waiting'
    ? { label: 'With Michael for information', tone: 'waiting' as const }
    : { label: 'Michael answered', tone: 'answered' as const };
}

/** Say who holds the request, and whether it has come back. */
export function taskQuestionLabel(question: Pick<TaskQuestion, 'status' | 'asked_by'>) {
  const askedBy = team[question.asked_by].name;
  return question.status === 'waiting' ? 'With Michael for information' : `Back with ${askedBy}`;
}

/** A compact route for the separate map leg. */
export function taskQuestionRoute(question: Pick<TaskQuestion, 'status' | 'asked_by'>) {
  const askedBy = team[question.asked_by].name;
  return question.status === 'waiting' ? `${askedBy} → Michael` : `${askedBy} → Michael → ${askedBy}`;
}

/** Keep the latest question for each task. Rows should be newest first. */
export function latestTaskQuestions(rows: TaskQuestion[]) {
  const latest: Record<string, TaskQuestion> = {};
  for (const row of rows) {
    if (!latest[row.task_id]) latest[row.task_id] = row;
  }
  return latest;
}
