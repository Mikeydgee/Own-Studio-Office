import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { sendSlackFailureAlerts } = await import('../lib/slack-alerts.ts');
hooks.deregister();

interface FakeData {
  turns?: unknown[];
  sends?: unknown[];
  channels?: unknown[];
}

function fakeDb(data: FakeData) {
  const updates: { table: string; values: Record<string, unknown>; ids: string[] }[] = [];
  const from = (table: string) => {
    let mode: 'select' | 'update' = 'select';
    let values: Record<string, unknown> = {};
    let ids: string[] = [];
    const builder = {
      select() { return builder; },
      eq() { return builder; },
      is() { return builder; },
      order() { return builder; },
      limit() { return builder; },
      update(next: Record<string, unknown>) { mode = 'update'; values = next; return builder; },
      in(column: string, list: string[]) { if (column === 'id') ids = list; return builder; },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        if (mode === 'update') {
          updates.push({ table, values, ids });
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        }
        const rows = table === 'studio_chat_turns' ? data.turns ?? []
          : table === 'studio_messages' ? data.sends ?? []
          : table === 'studio_channels' ? data.channels ?? [] : null;
        if (rows === null) throw new Error(`Unexpected table ${table}`);
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      }
    };
    return builder;
  };
  return { db: { from } as never, updates };
}

test('failed turns and Slack sends are emailed once and marked', async () => {
  let sent: { subject: string; text: string; idempotencyKey: string } | null = null;
  const { db, updates } = fakeDb({
    turns: [{ id: 't1', agent: 'michael', channel_id: 'c1', error: 'Model timeout' }],
    sends: [{ id: 'm1', channel_id: 'c2', author_kind: 'member', author_agent: null, slack_error: 'not_in_channel' }],
    channels: [{ id: 'c1', slug: 'michael' }, { id: 'c2', slug: 'nick' }]
  });
  const count = await sendSlackFailureAlerts({
    db, origin: 'https://desk.example.com',
    deliver: async (message) => { sent = message as typeof sent; return true; }
  });
  assert.equal(count, 2);
  assert.ok(sent);
  const message = sent as { subject: string; text: string; idempotencyKey: string };
  assert.match(message.subject, /2 failed replies or Slack sends/);
  assert.match(message.text, /could not prepare a reply in #michael/);
  assert.match(message.text, /A Desk message in #nick could not be sent to Slack/);
  assert.equal(message.idempotencyKey, 'studio-slack-alert/t1');
  assert.equal(updates.length, 2);
  const turnUpdate = updates.find((item) => item.table === 'studio_chat_turns')!;
  const sendUpdate = updates.find((item) => item.table === 'studio_messages')!;
  assert.deepEqual(turnUpdate.ids, ['t1']);
  assert.deepEqual(sendUpdate.ids, ['m1']);
  assert.equal(typeof turnUpdate.values.alerted_at, 'string');
  assert.equal(typeof sendUpdate.values.slack_alerted_at, 'string');
});

test('no alert email is sent when there is no failure', async () => {
  const { db, updates } = fakeDb({ turns: [], sends: [], channels: [] });
  let called = false;
  assert.equal(await sendSlackFailureAlerts({
    db, deliver: async () => { called = true; return true; }
  }), 0);
  assert.equal(called, false);
  assert.equal(updates.length, 0);
});

test('a refused alert email leaves the failures unmarked for the next run', async () => {
  const { db, updates } = fakeDb({
    turns: [{ id: 't1', agent: 'michael', channel_id: 'c1', error: 'Model timeout' }],
    sends: [], channels: [{ id: 'c1', slug: 'michael' }]
  });
  await assert.rejects(sendSlackFailureAlerts({ db, deliver: async () => false }), /was not accepted/);
  assert.equal(updates.length, 0);
});
