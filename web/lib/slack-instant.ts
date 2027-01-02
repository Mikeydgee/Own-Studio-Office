/** State of the reply turns queued for one inbound Slack message. */
export interface SlackTurnState {
  queued: boolean;
  running: boolean;
}

/** State of the agent replies to one inbound Slack message. */
export interface SlackOutboundState {
  pending: boolean;
  replied: boolean;
  attempts: number;
}

export interface SlackInstantSteps {
  turnState: (messageId: string) => Promise<SlackTurnState>;
  makeReply: () => Promise<boolean>;
  outboundState: (messageId: string) => Promise<SlackOutboundState>;
  postOutbound: () => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export type SlackInstantOutcome = 'sent' | 'idle' | 'queued' | 'timeout';

/**
 * Make the reply for one inbound Slack message and post it back at once.
 * Work stops when the budget runs out or a send fails, so any remaining reply
 * stays queued for the scheduled worker, which is the backup path.
 */
export async function runSlackReplyNow(
  messageId: string,
  steps: SlackInstantSteps,
  options: { budgetMs?: number; reserveMs?: number } = {}
): Promise<SlackInstantOutcome> {
  const budgetMs = options.budgetMs ?? 45_000;
  const reserveMs = options.reserveMs ?? 5_000;
  const sleep = steps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = steps.now ?? Date.now;
  const deadline = now() + budgetMs;
  const remaining = () => deadline - now();

  // 1. Make the agent reply for the turn or turns queued for this message.
  for (;;) {
    if (remaining() <= reserveMs) return 'timeout';
    const state = await steps.turnState(messageId);
    if (state.running) {
      await sleep(400);
      continue;
    }
    if (!state.queued) break;
    const made = await steps.makeReply();
    if (made) continue;
    const after = await steps.turnState(messageId);
    if (after.queued && !after.running) return 'queued';
    if (!after.running) break;
    await sleep(400);
  }

  // 2. Post the replies to Slack. A failed send is left for the worker retry.
  let attemptsBefore: number | null = null;
  for (let sends = 0; sends < 4 && remaining() > 1_000; sends += 1) {
    const out = await steps.outboundState(messageId);
    if (!out.pending) return out.replied ? 'sent' : 'idle';
    if (attemptsBefore !== null && out.attempts > attemptsBefore) return 'queued';
    attemptsBefore = out.attempts;
    if (!(await steps.postOutbound())) await sleep(250);
  }
  return remaining() > 0 ? 'queued' : 'timeout';
}
