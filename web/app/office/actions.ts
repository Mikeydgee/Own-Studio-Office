'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { validateOfficeTask, type OfficeTaskDraft } from '../../lib/office';

export interface OfficeTaskState {
  error?: string;
  values?: OfficeTaskDraft;
}

/**
 * Add a task assigned to one role from its Office desk. The sender, role and
 * validation are checked here; RLS repeats the owner rule for finance work.
 * A validation error returns the text so the form keeps what was typed.
 */
export async function createOfficeTask(_state: OfficeTaskState, form: FormData): Promise<OfficeTaskState> {
  const { db, owner } = await requireMember();
  const values: OfficeTaskDraft = {
    title: String(form.get('title') ?? ''),
    detail: String(form.get('detail') ?? ''),
    lane: String(form.get('lane') ?? ''),
    due: String(form.get('due') ?? '')
  };
  const checked = validateOfficeTask(String(form.get('agent') ?? ''), values, owner);
  if (!checked.ok) return { error: checked.error, values: checked.values };

  const { error } = await db.from('studio_tasks').insert({
    title: checked.value.title,
    detail: checked.value.detail,
    lane: checked.value.lane,
    agent: checked.value.agent,
    due_at: checked.value.due_at
  });
  if (error) return { error: 'The task could not be saved. Try again.', values };

  revalidatePath('/', 'layout');
  redirect(`/office?desk=${checked.value.agent}&notice=created#office-floor`);
}
