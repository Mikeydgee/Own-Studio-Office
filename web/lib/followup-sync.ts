import 'server-only';
import { planAutomaticFollowups, refreshAutomaticFollowups } from './followup-plan';
import type { FollowupRepository } from './followup-data';
import { londonToday } from './growth';

/**
 * Runs on the Follow-ups page and in the scheduled worker. It only adds the
 * entries that are missing, so repeated runs and closed entries are safe.
 */
export async function syncFollowups(repo: FollowupRepository, today = londonToday(), strict = false) {
  try {
    const [board, sources] = await Promise.all([repo.load(), repo.loadSources()]);
    if (board.unavailable) throw new Error('Follow-up board unavailable');
    const rows = planAutomaticFollowups(sources, board.rows, today);
    const refreshes = refreshAutomaticFollowups(sources, board.rows, today);
    let changed = rows.length ? await repo.addAutomatic(rows) : 0;
    for (const refresh of refreshes) {
      if (await repo.updateAutomatic(refresh.id, { detail: refresh.detail, due_on: refresh.due_on })) {
        changed += 1;
      }
    }
    return changed;
  } catch (error) {
    if (strict) throw error;
    // Automatic entries never stop the owner opening the page.
    return 0;
  }
}
