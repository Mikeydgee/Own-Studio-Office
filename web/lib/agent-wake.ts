import 'server-only';
import { after } from 'next/server';
import { startNamedTask } from './agent-start.ts';
import { modelConfigured } from './config.ts';
import { runTask } from './worker.ts';

// A person who queues work should not wait for the next 12-minute cron call.
// Start the exact task they queued, then only the handoff that task created.
// Older queued work waits for the cron. The cron stays the fallback if this
// background run is interrupted.
export function startAgentWorkNow(taskId: string) {
  if (!modelConfigured()) return;
  after(async () => {
    try {
      await startNamedTask(runTask, taskId);
    } catch (error) {
      console.error('Studio Desk immediate agent start failed', error);
    }
  });
}
