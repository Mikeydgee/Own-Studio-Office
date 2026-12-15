import { requireMember } from '../../lib/access';
import { loadChatState } from '../../lib/michael-chat';
import type { ChatMessage } from '../../lib/chat';
import { MichaelChat } from './chat';

/** The owner's chat sits in the shell on every page. */
export async function MichaelChatPanel() {
  const { owner } = await requireMember();
  if (!owner) return null;
  let messages: ChatMessage[] = [];
  let needsInput = 0;
  try {
    const state = await loadChatState();
    messages = state.messages;
    needsInput = state.needsInput;
  } catch {
    // The chat still opens; the next poll fills it.
  }
  return <MichaelChat initial={messages} initialNeedsInput={needsInput} />;
}
