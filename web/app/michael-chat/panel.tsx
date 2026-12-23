import { requireMember } from '../../lib/access';
import { MichaelChat } from './chat';

/**
 * PERF-13: the chat panel does not read messages or the work-context picker
 * during the page render. The client loads both after the page is on screen.
 */
export async function MichaelChatPanel({ presentation, draftScope, messageId }: {
  presentation?: 'inline'; draftScope?: string; messageId?: string;
} = {}) {
  const { owner } = await requireMember();
  if (!owner) return null;
  return <MichaelChat initial={[]} presentation={presentation}
    draftScope={draftScope} messageId={messageId} />;
}
