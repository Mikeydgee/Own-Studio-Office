import 'server-only';
import { after } from 'next/server';
import { modelConfigured } from './config.ts';
import { runTask } from './worker.ts';

// A person who queues work should not wait for the next 12-minute cron call.
// Start the task they just queued as soon as the response is sent. Then take one
// more task, because the first run can queue a handoff for another agent. The
// cron stays the fallback if this background run is interrupted.
export function startAgentWorkNow(taskId?: string) {
  if (!modelConfigured()) return;
  after(async () => {
    try {
      if (!await runTask(taskId)) return;
      await runTask();
    } catch (error) {
      console.error('Studio Desk immediate agent start failed', error);
    }
  });
}
