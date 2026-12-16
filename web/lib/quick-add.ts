import { isFollowupReason } from './followups.ts';
import { growthMoneyPence, isGrowthChannel } from './growth.ts';
import { isEnquiryId } from './studio.ts';

export type QuickAddKind = 'task' | 'lead' | 'note' | 'followup';

export const quickAddKinds: { kind: QuickAddKind; label: string; action: string }[] = [
  { kind: 'task', label: 'Task', action: 'Add task' },
  { kind: 'lead', label: 'Lead', action: 'Add lead' },
  { kind: 'note', label: 'Note', action: 'Save note' },
  { kind: 'followup', label: 'Follow-up', action: 'Add follow-up' }
];

export const quickAddConfirmations: Record<QuickAddKind, string> = {
  task: 'Task added to Today.',
  lead: 'Lead added to Growth.',
  note: 'Note saved. It appears on the customer and in search.',
  followup: 'Follow-up added for today.'
};

export function isQuickAddKind(value: string): value is QuickAddKind {
  return Object.hasOwn(quickAddConfirmations, value);
}

const clean = (value: string) => value.trim().replace(/\s+/g, ' ');

const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const dateOnly = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;

/** A task defaults to today, Studio lane and Thai Poe, and is due at 5pm. */
export function quickAddTask(input: { title: string; detail: string; dueOn: string }, today: string) {
  const title = clean(input.title).slice(0, 160);
  if (!title) return null;
  const dueOn = dateOnly(input.dueOn) ?? today;
  return {
    title,
    detail: clean(input.detail).slice(0, 2000) || 'Added from quick add.',
    lane: 'Studio' as const,
    agent: 'angela' as const,
    due_at: `${dueOn}T17:00:00Z`
  };
}

/** A lead starts at the new stage. The value is optional pounds. */
export function quickAddLead(input: {
  name: string; contact: string; value: string; channel: string; nextStep: string; nextOn: string;
}, today: string) {
  const name = clean(input.name).slice(0, 120);
  if (!name || !isGrowthChannel(input.channel)) return null;
  const value = growthMoneyPence(input.value);
  if (value === undefined || (value !== null && value > 100_000_000)) return null;
  return {
    name,
    channel: input.channel,
    value_pence: value,
    contact_name: clean(input.contact).slice(0, 120) || null,
    next_step: clean(input.nextStep).slice(0, 300) || null,
    next_on: dateOnly(input.nextOn) ?? today,
    source_note: 'Quick add'
  };
}

/** A follow-up needs a customer, a reason and a sentence on what to say. */
export function quickAddFollowup(input: {
  name: string; email: string; reason: string; detail: string; dueOn: string;
}, today: string) {
  const customer_name = clean(input.name).slice(0, 120);
  // The follow-up table stores at most 500 characters of detail.
  const detail = clean(input.detail).slice(0, 500);
  if (!customer_name || !detail || !isFollowupReason(input.reason)) return null;
  const email = clean(input.email).toLowerCase();
  if (email && (email.length > 254 || !emailPattern.test(email))) return null;
  return {
    customer_name,
    customer_email: email || null,
    reason: input.reason,
    detail,
    due_on: dateOnly(input.dueOn) ?? today,
    source: 'manual' as const
  };
}

/** A note may point at a project, and may name the customer in front of you. */
export function quickAddNote(input: { body: string; projectId: string; name: string; email: string }) {
  const body = clean(input.body).slice(0, 2000);
  if (!body) return null;
  const email = clean(input.email).toLowerCase();
  if (email && (email.length > 254 || !emailPattern.test(email))) return null;
  return {
    body,
    project_id: input.projectId && isEnquiryId(input.projectId) ? input.projectId : null,
    customer_name: clean(input.name).slice(0, 120) || null,
    customer_email: email || null
  };
}
