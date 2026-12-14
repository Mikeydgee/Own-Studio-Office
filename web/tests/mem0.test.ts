import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mem0AddRequest, mem0AgentId, mem0AppId, mem0FactId, mem0FactLimit, mem0SearchRequest,
  mem0Settings, readMem0Add, readMem0Facts, recallFacts, saveFact
} from '../lib/mem0.ts';

const settings = mem0Settings({ MEM0_API_KEY: 'm0-test-key-123456' });
assert.ok(settings);

test('Mem0 is on only with a key and the Mem0 host', () => {
  assert.equal(settings?.baseUrl, 'https://api.mem0.ai');
  assert.ok(mem0Settings({ OWN_DESK_AGENT_STORE_MEM0_API_KEY: 'm0-other-key-1234' }));
  assert.equal(mem0Settings({}), null);
  assert.equal(mem0Settings({ MEM0_API_KEY: '' }), null);
  assert.equal(mem0Settings({
    MEM0_API_KEY: 'm0-test-key-123456', OWN_DESK_AGENT_STORE_MEM0_BASE_URL: 'https://example.com'
  }), null);
  assert.equal(mem0Settings({
    MEM0_API_KEY: 'm0-test-key-123456', OWN_DESK_AGENT_STORE_MEM0_BASE_URL: 'http://api.mem0.ai'
  }), null);
});

test('a fact is stored verbatim, once, for this owner and Michael', () => {
  const request = mem0AddRequest(settings!, 'owner-1', 'John wants oak in the snug.', 'reply-1');
  assert.equal(request.url, 'https://api.mem0.ai/v3/memories/add/');
  assert.equal(request.headers.Authorization, 'Token m0-test-key-123456');
  assert.deepEqual(request.body, {
    messages: [{ role: 'user', content: 'John wants oak in the snug.' }],
    user_id: 'owner-1',
    agent_id: mem0AgentId,
    app_id: mem0AppId,
    infer: false,
    metadata: { kind: 'fact', source: 'chat', message_id: 'reply-1' }
  });
});

test('recall searches this owner, this agent and this app, and nothing else', () => {
  const request = mem0SearchRequest(settings!, 'owner-1', '  Which oak did I choose?  ');
  assert.ok(request);
  assert.equal(request.url, 'https://api.mem0.ai/v3/memories/search/');
  assert.deepEqual(request.body, {
    query: 'Which oak did I choose?',
    top_k: mem0FactLimit,
    filters: {
      AND: [
        { user_id: 'owner-1' },
        { agent_id: 'michael' },
        { app_id: 'own-studio-desk' }
      ]
    }
  });
  assert.equal(mem0SearchRequest(settings!, 'owner-1', '   '), null);
});

test('recall keeps strong facts, drops questions and removes repeats', () => {
  const facts = readMem0Facts({
    results: [
      { memory: 'John wants oak.', score: 0.8, metadata: { kind: 'fact' } },
      { memory: 'A weak match.', score: 0.1, metadata: { kind: 'fact' } },
      { memory: 'Which day suits?', score: 0.9, metadata: { kind: 'question' } },
      { memory: 'john wants OAK.', score: 0.7 },
      { data: { memory: 'The fitting is Friday.' }, score: 0.6 }
    ]
  });
  assert.deepEqual(facts, ['John wants oak.', 'The fitting is Friday.']);
});

test('recall accepts a bare list and keeps at most six facts', () => {
  const many = Array.from({ length: 9 }, (_, index) => ({ memory: `Fact ${index}`, score: 0.9 }));
  assert.equal(readMem0Facts(many).length, mem0FactLimit);
  assert.deepEqual(readMem0Facts(null), []);
});

test('a saved fact returns its Mem0 id', () => {
  assert.deepEqual(readMem0Add({
    status: 'SUCCEEDED', results: [{ id: 'mem-1', data: { memory: 'John wants oak.' } }]
  }), { ok: true, id: 'mem-1' });
  assert.deepEqual(readMem0Add({ status: 'FAILED', results: [] }), { ok: false, id: null });
});

test('a real HTTP call sends the scoped body and reads the reply', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({
      results: [{ memory: 'John wants oak.', score: 0.9, metadata: { kind: 'fact' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  assert.deepEqual(await recallFacts(settings!, 'owner-1', 'oak', fetcher), {
    ok: true, facts: ['John wants oak.']
  });
  assert.equal(calls[0].url, 'https://api.mem0.ai/v3/memories/search/');
  assert.match(String(calls[0].init.body), /"top_k":6/);
  assert.match(String(calls[0].init.body), /"user_id":"owner-1"/);
});

test('the same fact with other punctuation is recognised', () => {
  assert.equal(mem0FactId({ results: [
    { id: 'mem-1', memory: 'John wants oak.', metadata: { kind: 'fact' } }
  ] }, 'john wants OAK'), 'mem-1');
  assert.equal(mem0FactId({ results: [
    { id: 'mem-2', memory: 'John wants oak in the snug.', metadata: { kind: 'fact' } }
  ] }, 'John wants oak'), null);
  assert.equal(mem0FactId({ results: [
    { id: 'q-1', memory: 'John wants oak.', metadata: { kind: 'question' } }
  ] }, 'John wants oak'), null);
});

test('a failed Mem0 call never throws, invents facts or adds a copy', async () => {
  const failed = (async () => new Response('down', { status: 503 })) as typeof fetch;
  assert.deepEqual(await recallFacts(settings!, 'owner-1', 'oak', failed), { ok: false, facts: [] });
  let calls = 0;
  const counted = (async () => {
    calls += 1;
    return new Response('down', { status: 503 });
  }) as typeof fetch;
  assert.deepEqual(await saveFact(settings!, 'owner-1', 'A fact', 'reply-1', counted), {
    ok: false, id: null
  });
  assert.equal(calls, 1);
});

test('a fact Mem0 already has is not added again', async () => {
  let calls = 0;
  const fetcher = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ results: [
      { id: 'mem-old', memory: 'A fact.', score: 0.99, metadata: { kind: 'fact' } }
    ] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  assert.deepEqual(await saveFact(settings!, 'owner-1', 'A fact', 'reply-1', fetcher), {
    ok: true, id: 'mem-old'
  });
  assert.equal(calls, 1);
});

test('a saved fact searches first and comes back from the add response', async () => {
  const bodies: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    if (url.endsWith('/search/')) {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({
      status: 'SUCCEEDED', results: [{ id: 'mem-2', data: { memory: 'A fact' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  assert.deepEqual(await saveFact(settings!, 'owner-1', 'A fact', 'reply-1', fetcher), {
    ok: true, id: 'mem-2'
  });
  assert.equal(bodies.length, 2);
  assert.match(bodies[1], /"infer":false/);
});
