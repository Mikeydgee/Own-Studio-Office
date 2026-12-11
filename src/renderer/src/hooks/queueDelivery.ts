/** Run one queued delivery and acknowledge it only after the sender resolves.
 * Rejections deliberately leave the queue item untouched for the next retry. */
export async function deliverWithAcknowledgement(
  send: () => Promise<void>,
  acknowledge: () => void
): Promise<boolean> {
  try {
    await send();
    acknowledge();
    return true;
  } catch {
    return false;
  }
}

/**
 * May the drain type into this agent's terminal right now?
 *
 * The gate used to be `status === 'idle'`, full stop, and that stranded mail
 * indefinitely. `looping` is not a terminal state the agent recovers from on its
 * own — it is the circuit breaker's PIN, re-asserted on every beat for as long
 * as the agent is `constrained` or `stopped`. The PTY-quiescence fallback only
 * un-pins `working`, so a breaker-armed agent never returned to `idle` and its
 * queue never drained. Observed live: an agent over its token cap sat pinned
 * while a nudge enqueued two seconds after the message landed went undelivered
 * for minutes, until something outside the app woke it.
 *
 * That is self-defeating, because the breaker STEERS by mailing the agent it
 * armed ("stop, write a plan, send it to god"). Under the old gate the one
 * message meant to unwedge a wedged agent was exactly the message that could
 * never arrive.
 *
 * So a pinned agent is deliverable once its terminal has been silent for
 * `quiesceMs` — the same evidence the idle fallback already trusts to decide a
 * turn is over. The pin stays on the avatar and the badge; it just stops
 * doubling as a delivery lock.
 *
 * Everything else still holds the prompt:
 *   - `working` / `thinking`: mid-turn. The quiescence fallback flips a genuinely
 *     finished turn to `idle`, and then the ordinary gate applies.
 *   - `waiting` / `blocked`: an interactive prompt is on screen. The drain ends
 *     every delivery with Enter, which would ANSWER it — the same reason the
 *     one-time TUI seed refuses to type at those two statuses.
 *
 * Fails CLOSED on an unknown `ptyQuietMs` (no reading, or a PTY that has never
 * emitted): silence we cannot measure is not evidence of silence.
 */
export function canDeliverToAgent(
  status: string,
  ptyQuietMs: number | null,
  quiesceMs: number
): boolean {
  if (status === 'idle') return true;
  if (status !== 'looping') return false;
  return ptyQuietMs !== null && ptyQuietMs >= quiesceMs;
}

/** The subset of a QueuedMessage this module needs. Kept structural so the
 *  gate is testable without dragging the store (and zustand) into the test. */
export interface DeliveryGateMessage {
  precondition?: 'inbox-nonempty';
}

export type PreconditionVerdict = 'send' | 'drop';

/** Re-check a queued message's delivery-time precondition, immediately before it
 *  is typed into a PTY.
 *
 *  A queue item is decided at enqueue time and delivered an arbitrary interval
 *  later, so some messages describe a world that may no longer exist by the time
 *  their turn comes. The inbox-wake nudge is the motivating case: an agent that
 *  is already awake routinely drains its whole inbox during the same turn the
 *  nudge was queued from, and delivering it afterwards spends a full turn
 *  discovering there is nothing to read.
 *
 *  Returns 'drop', never 'defer': a stale message left at the head of the queue
 *  would block every message behind it forever.
 *
 *  Fails OPEN. If the inbox cannot be read we send, because a spurious nudge
 *  costs one turn whereas a swallowed one can leave real mail unread
 *  indefinitely. */
export async function checkPrecondition(
  message: DeliveryGateMessage,
  readInbox: () => Promise<{ id?: string }[]>
): Promise<PreconditionVerdict> {
  if (message.precondition !== 'inbox-nonempty') return 'send';
  try {
    return (await readInbox()).length > 0 ? 'send' : 'drop';
  } catch {
    return 'send';
  }
}

/* ── Office open: members start a few at a time (owner, 2026-12-08) ─────────────
 * At launch every member has mail waiting, and goes idle within seconds of its
 * terminal starting, so all of them used to begin their first turn at the same
 * moment. On 2026-12-08 thirteen first calls went to Claude at once on one
 * account; first replies took 1 to 7 minutes, Claude Code retried many of them,
 * and Pete was stopped as not reporting. Now a member's first automatic turn
 * after launch waits while START_WAVE_SIZE members already let go are still
 * busy. Michael and the owner's own messages never wait, and nobody waits
 * longer than START_HOLD_MAX_MS. Only the start: after START_WINDOW_MS, or once
 * a member had its first turn, delivery is as before. */

/** How many members may be in their first turn at once at launch. */
export const START_WAVE_SIZE = 4;
/** How long after launch the stagger applies. */
export const START_WINDOW_MS = 10 * 60_000;
/** The longest one member waits for its turn to start. */
export const START_HOLD_MAX_MS = 3 * 60_000;
/** A member just let go counts as started until it shows as busy, for this long:
 *  typing and its status catching up take a few seconds. */
export const START_RELEASE_GRACE_MS = 20_000;

/** Does this member's first automatic turn after launch wait for its place? */
export function startWaveHold(o: {
  /** Time since the window started delivering. */
  sinceLaunchMs: number;
  /** Michael, who hands out the work, never waits. */
  isMichael: boolean;
  /** The next message is the owner's own (sent now, or an owner question). */
  ownerMessage: boolean;
  /** Members already let go that are still busy or were let go just now. */
  running: number;
  /** How long this member has waited so far. */
  heldMs: number;
}): boolean {
  if (o.sinceLaunchMs >= START_WINDOW_MS || o.isMichael || o.ownerMessage) return false;
  return o.running >= START_WAVE_SIZE && o.heldMs < START_HOLD_MAX_MS;
}
