import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runSlackReplyNow, type SlackInstantSteps } from '../lib/slack-instant.ts';

function clock() {
  let time = 1_000;
  return {
    now: () => time,
    sleep: async (ms: number) => { time += Math.max(ms, 1); }
  };
}

test('an inbound Slack message gets its reply made and posted at once', async () => {
  const time = clock();
  let queued = true;
  let sent = false;
  let made = 0;
  let posted = 0;
  const steps: SlackInstantSteps = {
    now: time.now, sleep: time.sleep,
    turnState: async () => ({ queued, running: false }),
    makeReply: async () => { made += 1; queued = false; sent = false; return true; },
    outboundState: async () => ({ pending: !sent, replied: made > 0, attempts: 0 }),
    postOutbound: async () => { posted += 1; sent = true; return true; }
  };
  assert.equal(await runSlackReplyNow('m1', steps), 'sent');
  assert.equal(made, 1);
  assert.equal(posted, 1);
});

test('a reply claimed by the worker is posted here once the worker finishes it', async () => {
  const time = clock();
  let polls = 0;
  let replied = false;
  let posted = 0;
  const steps: SlackInstantSteps = {
    now: time.now,
    sleep: async (ms: number) => {
      time.sleep(ms);
      polls += 1;
      if (polls >= 2) replied = true;
    },
    turnState: async () => ({ queued: false, running: !replied }),
    makeReply: async () => { throw new Error('should not claim the turn again'); },
    outboundState: async () => ({ pending: replied && posted === 0, replied, attempts: 0 }),
    postOutbound: async () => { posted += 1; return true; }
  };
  assert.equal(await runSlackReplyNow('m1', steps), 'sent');
  assert.equal(posted, 1);
});

test('a failed reply attempt stops at once and leaves the turn for the worker', async () => {
  const time = clock();
  let posted = 0;
  const steps: SlackInstantSteps = {
    now: time.now, sleep: time.sleep,
    turnState: async () => ({ queued: true, running: false }),
    makeReply: async () => { throw new Error('provider timeout'); },
    outboundState: async () => ({ pending: false, replied: false, attempts: 0 }),
    postOutbound: async () => { posted += 1; return true; }
  };
  await assert.rejects(runSlackReplyNow('m1', steps), /provider timeout/);
  assert.equal(posted, 0);
});

test('a failed Slack send is not retried here and stays queued for the worker', async () => {
  const time = clock();
  let attempts = 0;
  let posted = 0;
  const steps: SlackInstantSteps = {
    now: time.now, sleep: time.sleep,
    turnState: async () => ({ queued: false, running: false }),
    makeReply: async () => false,
    outboundState: async () => ({ pending: true, replied: true, attempts }),
    postOutbound: async () => { posted += 1; attempts += 1; return false; }
  };
  assert.equal(await runSlackReplyNow('m1', steps), 'queued');
  assert.equal(posted, 1);
});

test('a message that mentions several agents gets every reply before it reports sent', async () => {
  const time = clock();
  let queued = 2;
  let made = 0;
  let posted = 0;
  const steps: SlackInstantSteps = {
    now: time.now, sleep: time.sleep,
    turnState: async () => ({ queued: queued > 0, running: false }),
    makeReply: async () => {
      if (queued <= 0) return false;
      queued -= 1;
      made += 1;
      return true;
    },
    outboundState: async () => ({ pending: posted < made, replied: made > 0, attempts: 0 }),
    postOutbound: async () => { posted += 1; return true; }
  };
  assert.equal(await runSlackReplyNow('m1', steps), 'sent');
  assert.equal(made, 2);
  assert.equal(posted, 2);
});

test('no reply is started when the time budget is already spent', async () => {
  let made = 0;
  let posted = 0;
  const steps: SlackInstantSteps = {
    turnState: async () => ({ queued: true, running: false }),
    makeReply: async () => { made += 1; return true; },
    outboundState: async () => ({ pending: true, replied: false, attempts: 0 }),
    postOutbound: async () => { posted += 1; return true; }
  };
  assert.equal(await runSlackReplyNow('m1', steps, { budgetMs: 0 }), 'timeout');
  assert.equal(made, 0);
  assert.equal(posted, 0);
});
