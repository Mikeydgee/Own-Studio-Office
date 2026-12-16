import type { SupabaseClient } from '@supabase/supabase-js';
import { chatTaskDraft, type ChatAttachment } from './chat.ts';
import type { Agent } from './studio.ts';
import { saveTask } from './task-create.ts';
import type { WorkContext } from './studio-work-context.ts';

export interface ChatTaskSource {
  id: string;
  body: string;
  attachments: ChatAttachment[];
  scope?: WorkContext | null;
}

export type ChatTaskResult =
  | { ok: true; task: string; created: boolean }
  | { ok: false; error: string };

/** One message makes one task, even when the owner presses Create twice. */
export async function createChatTask(
  db: SupabaseClient, message: ChatTaskSource, agent: Agent
): Promise<ChatTaskResult> {
  const source = `chat:${message.id}`;
  const draft = chatTaskDraft(message.body, message.attachments, agent, source);
  if (!draft) return { ok: false, error: 'This message has nothing to turn into a task.' };

  const { data: existing, error: existingError } = await db.from('studio_tasks')
    .select('id').eq('source_ref', source).limit(1).maybeSingle();
  if (existingError) return { ok: false, error: 'The task list could not be checked. Try again.' };
  if (existing) return { ok: true, task: existing.id as string, created: false };

  if (message.scope) {
    draft.context_project_id = message.scope.projectId;
    draft.context_room_id = message.scope.roomId;
  }
  const { id: created, error } = await saveTask(db, draft);
  if (error) {
    // A second press can pass the check above at the same time. The unique
    // index on chat source refs stops the extra row, so return the first one.
    if (error.code === '23505') {
      const { data: raced } = await db.from('studio_tasks')
        .select('id').eq('source_ref', source).maybeSingle();
      if (raced) return { ok: true, task: raced.id as string, created: false };
    }
    return { ok: false, error: 'The task could not be created. Try again.' };
  }
  if (!created) return { ok: false, error: 'The task could not be created. Try again.' };
  return { ok: true, task: created, created: true };
}
