import type { Task } from './studio.ts';

type DraftTaskContext = Pick<Task, 'work_goal' | 'done_when' | 'context_criteria_needs_redraft' | 'resume_question_id'>;

export function taskDraftCriteria(task: DraftTaskContext) {
  const goal = task.work_goal?.trim() || null;
  const doneWhen = task.done_when?.trim() || null;
  return {
    requestedCriteria: goal || doneWhen ? { goal, doneWhen } : null,
    reviewOnly: Boolean(task.context_criteria_needs_redraft || task.resume_question_id)
  };
}
