import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { deskMemoryOwnerId } from '../lib/memory-owner.ts';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { syncPendingMemories } = await import('../lib/memory-sync.ts');
hooks.deregister();

function ownerDb(chat: unknown, owner: unknown) {
  const queries: string[] = [];
  const db = {
    from: (table: string) => {
      queries.push(table);
      const builder = {
        select() { return builder; },
        eq() { return builder; },
        not() { return builder; },
        order() { return builder; },
        limit() { return builder; },
        async maybeSingle() {
          return { data: table === 'studio_chat_messages' ? chat : owner, error: null };
        }
      };
      return builder;
    }
  } as unknown as Parameters<typeof deskMemoryOwnerId>[0];
  return { db, queries };
}

test('the desk memory owner is the latest owner chat author', async () => {
  const { db, queries } = ownerDb({ owner_user_id: 'owner-a' }, { user_id: 'owner-b' });
  assert.equal(await deskMemoryOwnerId(db), 'owner-a');
  assert.deepEqual(queries, ['studio_chat_messages']);
});

test('the desk memory owner falls back to the first enabled owner in a stable order', async () => {
  const { db, queries } = ownerDb(null, { user_id: 'owner-b' });
  assert.equal(await deskMemoryOwnerId(db), 'owner-b');
  assert.deepEqual(queries, ['studio_chat_messages', 'studio_members']);
});

function pendingDb(rows: Record<string, unknown>[]) {
  const updates: { values: Record<string, unknown>; id: string }[] = [];
  const db = {
    from: () => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.is = () => builder;
      builder.order = () => builder;
      builder.limit = async (count: number) => ({ data: rows.slice(0, count), error: null });
      builder.update = (values: Record<string, unknown>) => ({
        eq: async (_column: string, id: string) => {
          updates.push({ values, id });
          return { error: null };
        }
      });
      return builder;
    }
  };
  return { db, updates };
}

const settings = { apiKey: 'm0-test-key-123456', baseUrl: 'https://api.mem0.ai' };
const fact = {
  id: 'fact-1', body: 'The owner approved "Welcome" for general use.',
  agent: 'iris', area: 'document', subject: 'Welcome', subject_id: null,
  approval: 'approved', source: 'approval', source_id: null
};

function mem0Fetcher(bodies: string[]) {
  return (async (url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    if (url.endsWith('/search/')) {
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ status: 'SUCCEEDED', results: [{ id: 'mem-1' }] }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  }) as typeof fetch;
}

test('memory sync does nothing without Mem0 and needs an owner when configured', async () => {
  assert.equal(await syncPendingMemories({ settings: null }), 0);
  await assert.rejects(syncPendingMemories({ settings, ownerId: null }), /owner unavailable/);
});

test('memory sync sends pending facts under the shared desk owner', async () => {
  const { db, updates } = pendingDb([fact]);
  const bodies: string[] = [];
  const sent = await syncPendingMemories({
    db: db as never, settings, ownerId: 'owner-shared', fetcher: mem0Fetcher(bodies)
  });
  assert.equal(sent, 1);
  assert.deepEqual(updates, [{ values: { mem0_id: 'mem-1' }, id: 'fact-1' }]);
  assert.match(bodies[0], /"user_id":"owner-shared"/);
  assert.match(bodies[1], /"user_id":"owner-shared"/);
  assert.match(bodies[1], /"source":"approval"/);
});

test('memory sync reports a Mem0 refusal to the worker', async () => {
  const { db, updates } = pendingDb([fact]);
  const down = (async () => new Response('down', { status: 503 })) as typeof fetch;
  await assert.rejects(
    syncPendingMemories({ db: db as never, settings, ownerId: 'owner-shared', fetcher: down }),
    /Agent memory sync failed/
  );
  assert.deepEqual(updates, []);
});
