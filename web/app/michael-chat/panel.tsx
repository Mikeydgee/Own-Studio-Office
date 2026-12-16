import { requireMember } from '../../lib/access';
import { loadChatState } from '../../lib/michael-chat';
import type { ChatMessage } from '../../lib/chat';
import { MichaelChat } from './chat';

/** The owner's chat sits in the shell on every page. */
export async function MichaelChatPanel({ presentation, draftScope, messageId }: {
  presentation?: 'inline'; draftScope?: string; messageId?: string;
} = {}) {
  const { owner } = await requireMember();
  if (!owner) return null;
  let messages: ChatMessage[] = [];
  let needsInput = 0;
  let unavailable = false;
  try {
    const state = await loadChatState();
    messages = state.messages;
    needsInput = state.needsInput;
  } catch {
    // Keep the distinction between a real empty conversation and a failed read.
    unavailable = true;
  }
  return <MichaelChat initial={messages} initialNeedsInput={needsInput} presentation={presentation}
    draftScope={draftScope} messageId={messageId} initialUnavailable={unavailable} />;
}
