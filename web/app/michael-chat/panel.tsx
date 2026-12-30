import { requireMember } from '../../lib/access';
import { loadChatState } from '../../lib/michael-chat';
import type { ChatMessage } from '../../lib/chat';
import { MichaelChat } from './chat';
import { studioProjectContextPilot } from '../../lib/studio-project-context';
import { loadWorkContextPicker } from '../../lib/studio-work-context-server';

/** The owner's chat sits in the shell on every page. */
export async function MichaelChatPanel({ presentation, draftScope, messageId, initialDraft }: {
  presentation?: 'inline'; draftScope?: string; messageId?: string; initialDraft?: string;
} = {}) {
  const { db, owner, uid } = await requireMember();
  if (!owner) return null;
  let messages: ChatMessage[] = [];
  let needsInput = 0;
  let unavailable = false;
  const scope = studioProjectContextPilot(process.env.STUDIO_PROJECT_CONTEXT_ENABLED)
    ? loadWorkContextPicker(db, uid).catch(() => undefined) : Promise.resolve(undefined);
  try {
    const state = await loadChatState();
    messages = state.messages;
    needsInput = state.needsInput;
  } catch {
    // Keep the distinction between a real empty conversation and a failed read.
    unavailable = true;
  }
  return <MichaelChat initial={messages} initialNeedsInput={needsInput} presentation={presentation}
    draftScope={draftScope} messageId={messageId} initialDraft={initialDraft} initialUnavailable={unavailable} contextPicker={await scope} />;
}
