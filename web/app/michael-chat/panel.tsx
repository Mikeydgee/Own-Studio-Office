import { requireMember } from '../../lib/access';
import { MichaelChat } from './chat';

/**
 * PERF-13: the chat panel does not read messages or the work-context picker
 * during the page render. The client loads both after the page is on screen.
 * A question handed over from "Ask Robin" still seeds the inline draft.
 */
export async function MichaelChatPanel({ presentation, draftScope, messageId, initialDraft }: {
  presentation?: 'inline'; draftScope?: string; messageId?: string; initialDraft?: string;
} = {}) {
  const { owner } = await requireMember();
  if (!owner) return null;
  return <MichaelChat initial={[]} presentation={presentation}
    draftScope={draftScope} messageId={messageId} initialDraft={initialDraft} />;
}
