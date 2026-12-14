'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { londonToday } from '../../lib/growth';
import { isQuickAddKind, quickAddFollowup, quickAddLead, quickAddNote, quickAddTask } from '../../lib/quick-add';
import { saveTask } from '../../lib/task-create';

export type QuickAddState = { ok?: string; error?: string };

export async function quickAdd(_state: QuickAddState, form: FormData): Promise<QuickAddState> {
  const { db, owner } = await requireMember();
  const kind = String(form.get('kind') ?? '');
  const field = (key: string) => String(form.get(key) ?? '');
  if (!isQuickAddKind(kind)) return { error: 'Choose what to add.' };
  if ((kind === 'lead' || kind === 'followup') && !owner) {
    return { error: 'Only the owner can add leads and follow-ups.' };
  }
  const today = londonToday();

  if (kind === 'task') {
    const row = quickAddTask({ title: field('title'), detail: field('detail'), dueOn: field('due_on') }, today);
    if (!row) return { error: 'Add a short title for the task.' };
    const { id, error } = await saveTask(db, row);
    if (error || !id) return { error: 'The task could not be saved. Try again.' };
    startAgentWorkNow(id);
  }

  if (kind === 'note') {
    const row = quickAddNote({
      body: field('body'), projectId: field('project'), name: field('customer_name'), email: field('customer_email')
    });
    if (!row) return { error: 'Write a note first. Check any email address.' };
    const { error } = await db.rpc('studio_add_note', {
      note_body: row.body, note_project: row.project_id,
      note_name: row.customer_name, note_email: row.customer_email
    });
    if (error) return { error: 'The note could not be saved. Try again.' };
  }

  if (kind === 'lead') {
    const row = quickAddLead({
      name: field('name'), contact: field('customer_name'), value: field('value'),
      channel: field('channel'), nextStep: field('next_step'), nextOn: field('next_on')
    }, today);
    if (!row) return { error: 'Add a name and a channel. Check the value.' };
    const { error } = await db.rpc('studio_create_opportunity', {
      op_name: row.name, op_channel: row.channel, op_stage: 'new', op_value_pence: row.value_pence,
      op_contact: row.contact_name, op_next_step: row.next_step, op_next_on: row.next_on,
      op_source: row.source_note
    });
    if (error) return { error: 'The lead could not be saved. Try again.' };
  }

  if (kind === 'followup') {
    const row = quickAddFollowup({
      name: field('customer_name'), email: field('customer_email'), reason: field('reason'),
      detail: field('detail'), dueOn: field('due_on')
    }, today);
    if (!row) return { error: 'Add a customer, a reason and what to say. Check the email address.' };
    const { data, error } = await db.rpc('studio_create_followup', {
      f_name: row.customer_name, f_email: row.customer_email, f_reason: row.reason,
      f_detail: row.detail, f_due_on: row.due_on
    });
    if (error || !data) return { error: 'The follow-up could not be saved. Try again.' };
  }

  revalidatePath('/', 'layout');
  return { ok: kind };
}
