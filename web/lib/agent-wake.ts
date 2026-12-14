import 'server-only';
import { after } from 'next/server';
import { modelConfigured } from './config.ts';
import { runTask } from './worker.ts';

// A person who queues work should not wait for the next 12-minute cron call.
// Start queued tasks as soon as the response is sent. The second step picks up
// a handoff created by the first run. The cron stays the fallback if this
// background run is interrupted.
export function startAgentWorkNow() {
  if (!modelConfigured()) return;
  after(async () => {
    for (let step = 0; step < 2; step += 1) {
      try {
        if (!await runTask()) break;
      } catch (error) {
        console.error('Studio Desk immediate agent start failed', error);
        break;
      }
    }
  });
}
