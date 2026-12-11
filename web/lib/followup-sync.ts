import 'server-only';
import { planAutomaticFollowups } from './followup-plan';
import type { FollowupRepository } from './followup-data';
import { londonToday } from './growth';

/**
 * Runs on the Follow-ups page and in the scheduled worker. It only adds the
 * entries that are missing, so repeated runs and closed entries are safe.
 */
export async function syncFollowups(repo: FollowupRepository, today = londonToday()) {
  try {
    const [board, sources] = await Promise.all([repo.load(), repo.loadSources()]);
    if (board.unavailable) return 0;
    const rows = planAutomaticFollowups(sources, board.rows, today);
    return rows.length ? await repo.addAutomatic(rows) : 0;
  } catch {
    // Automatic entries never stop the owner opening the page or the worker run.
    return 0;
  }
}
