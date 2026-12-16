import { chatBodyLimit } from './chat.ts';
import type { StudioDraft } from './draft.ts';

/**
 * An internal message is a note from an agent to Robin Banks (the studio
 * coordinator) that has no outside customer as its recipient. A handoff to
 * Robin Banks, a task John made from the chat, and an issue he reported from the
 * feed are all internal. Anything with a customer email address is not.
 */
export function isInternalTask(task: { agent: string; source_email?: string | null; source_ref?: string | null }) {
  if (task.agent !== 'michael') return false;
  if (task.source_email && task.source_email.trim()) return false;
  const ref = (task.source_ref ?? '').trim();
  return ref === 'handoff' || ref === 'feed' || ref.startsWith('chat:') || ref.startsWith('team:');
}

/** The words for the chat. The draft is used first, with the summary as a fallback. */
export function internalChatBody(sections: Pick<StudioDraft, 'draft' | 'summary' | 'nextAction'> | null | undefined) {
  if (!sections) return '';
  const draft = sections.draft.trim();
  const fallback = [sections.summary.trim(), sections.nextAction.trim()].filter(Boolean).join('\n\n');
  return (draft || fallback).slice(0, chatBodyLimit);
}
