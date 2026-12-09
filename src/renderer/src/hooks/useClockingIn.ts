import { useEffect, useState } from 'react';
import { ACTION_CLOCKING_IN, type Agent } from '@/store/store';
import { clockingIn } from '@/shell/clockingIn';

/** When each member was first seen clocking in, shared by the floor, the
 *  member panel and the opening card, so all stop saying so at the same moment
 *  (owner 2026-12-08: a panel showed Idle with "Clocking in" long after the
 *  floor had moved on; ship review 2026-12-09: the opening card kept its own). */
export const firstSeen = new Map<string, number>();

/** The office floor's opening: who is still clocking in, refreshed while
 *  anyone is, so the dark desks and the card that explains them agree. Pass
 *  `since` to read when each was first seen. */
export function useClockingIn(agents: ReadonlyArray<Pick<Agent, 'id' | 'action'>>, since?: Map<string, number>): Set<string> {
  const [, tick] = useState(0);
  const out = clockingIn(agents, since ?? firstSeen, Date.now(), ACTION_CLOCKING_IN);
  const waiting = out.size > 0;
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => tick((n) => n + 1), 5000);
    return () => window.clearInterval(id);
  }, [waiting]);
  return out;
}
