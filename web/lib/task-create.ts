import type { SupabaseClient } from '@supabase/supabase-js';
import { lanes, team, type Agent, type Lane } from './studio.ts';

export interface TaskDraft {
  title: string;
  detail: string;
  lane: Lane;
  agent: Agent;
  due_at?: string | null;
  source_ref?: string | null;
  source_enquiry_id?: string | null;
  context_project_id?: string;
  context_room_id?: string | null;
}

/** Trims and checks a task before a hand form or the chat can save it. */
export function taskDraft(input: TaskDraft): TaskDraft | null {
  const title = input.title.trim();
  const detail = input.detail.trim();
  if (!title || title.length > 160 || !detail || detail.length > 8000) return null;
  if (!lanes.includes(input.lane) || !Object.hasOwn(team, input.agent)) return null;
  return { ...input, title, detail };
}

/** The one insert for a task made by hand, from quick add, or from the chat. */
export async function saveTask(db: SupabaseClient, draft: TaskDraft) {
  const { data, error } = await db.from('studio_tasks').insert(draft).select('id').single();
  return { id: (data as { id: string } | null)?.id ?? null, error };
}
