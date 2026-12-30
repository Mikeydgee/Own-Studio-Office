import 'server-only';
import { after } from 'next/server';
import { recordSessionTouch } from './session-touch';

/**
 * Record session details after the response when Next gives us a request
 * scope, so the RPC round trip is not on the page's critical path. Outside a
 * request scope, it runs in the background with the same guards.
 */
export function scheduleSessionTouch(db: Parameters<typeof recordSessionTouch>[0]) {
  try {
    after(() => recordSessionTouch(db));
  } catch {
    void recordSessionTouch(db);
  }
}
