import type { SupabaseClient } from '@supabase/supabase-js';
import { chatSearchLimit, chatSearchPattern, chatSearchTerm, type ChatMessage } from './chat.ts';

/** One message by id. A task link uses this when the message is older than the chat on screen. */
export async function readChatMessage(
  db: Pick<SupabaseClient, 'from'>, id: string
): Promise<{ message: ChatMessage | null; error: boolean }> {
  const { data, error } = await db.from('studio_chat_messages')
    .select('id,author,body,state,attachments,created_at').eq('id', id).maybeSingle();
  if (error) return { message: null, error: true };
  return { message: (data as ChatMessage | null) ?? null, error: false };
}

export interface ChatSearch {
  messages: ChatMessage[];
  error: boolean;
}

/**
 * The one reader of the chat search. An empty term reads nothing, so an empty
 * box never shows an old message by accident. Newest match comes first.
 */
export async function readChatSearch(
  db: Pick<SupabaseClient, 'from'>, query: string
): Promise<ChatSearch> {
  const term = chatSearchTerm(query);
  if (!term) return { messages: [], error: false };
  const { data, error } = await db.from('studio_chat_messages')
    .select('id,author,body,state,attachments,created_at')
    .ilike('body', chatSearchPattern(term))
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(chatSearchLimit);
  if (error) return { messages: [], error: true };
  return { messages: (data ?? []) as ChatMessage[], error: false };
}
