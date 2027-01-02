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

function ownerDb(options: {
  stored?: string | null; chat?: string | null; owner?: string | null; insertError?: boolean; missing?: boolean;
} = {}) {
  const queries: string[] = [];
  const inserted: Record<string, unknown>[] = [];
  let stored = options.stored ?? null;
  let chat = options.chat ?? null;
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
          if (table === 'studio_memory_scope') {
            return {
              data: !options.missing && stored ? { owner_user_id: stored } : null,
              error: options.missing ? { message: 'missing table' } : null
            };
          }
          if (table === 'studio_chat_messages') return { data: chat ? { owner_user_id: chat } : null, error: null };
          return { data: options.owner ? { user_id: options.owner } : null, error: null };
        },
        async insert(row: Record<string, unknown>) {
          inserted.push(row);
          if (options.missing || options.insertError) return { error: { message: 'no' } };
          if (stored) return { error: { code: '23505', message: 'duplicate' } };
          stored = String(row.owner_user_id);
          return { error: null };
        }
      };
      return builder;
    }
  } as unknown as Parameters<typeof deskMemoryOwnerId>[0];
  return { db, queries, inserted, setChat(next: string | null) { chat = next; } };
}

test('the desk memory owner is stored once and another owner chat cannot switch it', async () => {
  const { db, queries, inserted, setChat } = ownerDb({ chat: 'owner-a', owner: 'owner-b' });
  assert.equal(await deskMemoryOwnerId(db), 'owner-a');
  assert.deepEqual(inserted, [{ singleton: true, owner_user_id: 'owner-a' }]);
  setChat('owner-c');
  const before = queries.length;
  assert.equal(await deskMemoryOwnerId(db), 'owner-a');
  assert.deepEqual(queries.slice(before), ['studio_memory_scope']);
});

test('a stored desk memory owner is used without reading chat or members', async () => {
  const { db, queries } = ownerDb({ stored: 'owner-fixed', chat: 'owner-other', owner: 'owner-b' });
  assert.equal(await deskMemoryOwnerId(db), 'owner-fixed');
  assert.deepEqual(queries, ['studio_memory_scope']);
});

test('the desk memory owner falls back to the first enabled owner in a stable order', async () => {
  const { db, inserted } = ownerDb({ chat: null, owner: 'owner-b' });
  assert.equal(await deskMemoryOwnerId(db), 'owner-b');
  assert.deepEqual(inserted, [{ singleton: true, owner_user_id: 'owner-b' }]);
});

test('a scope that cannot be stored is not replaced by the current chat owner', async () => {
  const { db } = ownerDb({ chat: 'owner-a', owner: 'owner-b', insertError: true });
  assert.equal(await deskMemoryOwnerId(db), null);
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
