import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  deleteFact, mem0AddRequest, mem0AppId, mem0DefaultAgent, mem0DeleteRequest, mem0FactId, mem0FactLimit,
  mem0SearchRequest, mem0Settings, readMem0Add, readMem0Hits, recallFacts, saveFact, type Mem0Context
} from '../lib/mem0.ts';

const settings = mem0Settings({ MEM0_API_KEY: 'm0-test-key-123456' });
assert.ok(settings);

const context: Mem0Context = {
  agent: 'pam', area: 'customer', subject: 'Harts', subjectId: null, approval: 'none',
  source: 'task', sourceId: null
};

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

test('a shared fact is stored once with its writer and context', () => {
  const request = mem0AddRequest(settings!, 'owner-1', 'John wants oak in the snug.', 'reply-1', context);
  assert.equal(request.url, 'https://api.mem0.ai/v3/memories/add/');
  assert.equal(request.headers.Authorization, 'Token m0-test-key-123456');
  assert.equal(request.body.agent_id, 'pam');
  assert.equal(request.body.app_id, mem0AppId);
  assert.deepEqual(request.body.messages, [{ role: 'user', content: 'John wants oak in the snug.' }]);
  assert.deepEqual(request.body.metadata, {
    kind: 'fact', source: 'task', agent: 'pam', area: 'customer', subject: 'Harts',
    approval: 'none', message_id: 'reply-1'
  });
});

test('recall searches the whole desk, not one agent', () => {
  const request = mem0SearchRequest(settings!, 'owner-1', '  Which oak did I choose?  ');
  assert.ok(request);
  assert.equal(request.url, 'https://api.mem0.ai/v3/memories/search/');
  assert.deepEqual(request.body, {
    query: 'Which oak did I choose?',
    top_k: mem0FactLimit,
    filters: {
      AND: [
        { user_id: 'owner-1' },
        { app_id: 'own-studio-desk' }
      ]
    }
  });
  assert.equal(mem0SearchRequest(settings!, 'owner-1', '   '), null);
});

test('project recall can ask for more candidates before local filtering', () => {
  const request = mem0SearchRequest(settings!, 'owner-1', 'oak', 32);
  assert.equal(request?.body.top_k, 32);
  assert.equal(mem0SearchRequest(settings!, 'owner-1', 'oak', 500)?.body.top_k, 50);
  const many = Array.from({ length: 12 }, (_, index) => ({
    memory: `Fact ${index}`, score: 0.9, metadata: { kind: 'fact' }
  }));
  assert.equal(readMem0Hits(many, 10).length, 10);
});

test('recall keeps strong facts, drops questions and returns their context', () => {
  const facts = readMem0Hits({
    results: [
      {
        memory: 'John wants oak.', score: 0.8,
        metadata: { kind: 'fact', agent: 'pam', area: 'customer', subject: 'Harts', approval: 'none' }
      },
      { memory: 'A weak match.', score: 0.1, metadata: { kind: 'fact' } },
      { memory: 'Which day suits?', score: 0.9, metadata: { kind: 'question' } },
      { memory: 'john wants OAK.', score: 0.7, agent_id: 'michael' },
      { data: { memory: 'The fitting is Friday.' }, score: 0.6 }
    ]
  });
  assert.deepEqual(facts.map((fact) => fact.text), ['John wants oak.', 'The fitting is Friday.']);
  assert.equal(facts[0].agent, 'pam');
  assert.equal(facts[0].area, 'customer');
  assert.equal(facts[0].subject, 'Harts');
  assert.equal(facts[1].agent, mem0DefaultAgent);
  assert.equal(facts[1].area, 'general');
});

test('recall accepts a bare list and keeps the cap', () => {
  const many = Array.from({ length: 10 }, (_, index) => ({
    memory: `Fact ${index}`, score: 0.9, metadata: { kind: 'fact' }
  }));
  assert.equal(readMem0Hits(many).length, mem0FactLimit);
  assert.deepEqual(readMem0Hits(null), []);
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

test('a saved fact returns its Mem0 id', () => {
  assert.deepEqual(readMem0Add({
    status: 'SUCCEEDED', results: [{ id: 'mem-1', data: { memory: 'John wants oak.' } }]
  }), { ok: true, id: 'mem-1' });
  assert.deepEqual(readMem0Add({ status: 'FAILED', results: [] }), { ok: false, id: null });
});

test('a real HTTP call sends the shared scope and reads the reply', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({
      results: [{
        memory: 'John wants oak.', score: 0.9,
        metadata: { kind: 'fact', agent: 'pam', area: 'customer' }
      }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  const result = await recallFacts(settings!, 'owner-1', 'oak', fetcher);
  assert.equal(result.ok, true);
  assert.deepEqual(result.facts[0], {
    text: 'John wants oak.', agent: 'pam', area: 'customer', subject: null,
    subjectId: null, approval: 'none', score: 0.9
  });
  assert.equal(calls[0].url, 'https://api.mem0.ai/v3/memories/search/');
  assert.match(String(calls[0].init.body), /"top_k":8/);
  assert.match(String(calls[0].init.body), /"user_id":"owner-1"/);
  assert.doesNotMatch(String(calls[0].init.body), /"agent_id"/);
});

test('a failed Mem0 call never throws, invents facts or adds a copy', async () => {
  const failed = (async () => new Response('down', { status: 503 })) as typeof fetch;
  assert.deepEqual(await recallFacts(settings!, 'owner-1', 'oak', failed), { ok: false, facts: [] });
  let calls = 0;
  const counted = (async () => {
    calls += 1;
    return new Response('down', { status: 503 });
  }) as typeof fetch;
  assert.deepEqual(await saveFact(settings!, 'owner-1', 'A fact', 'reply-1', context, counted), {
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
  assert.deepEqual(await saveFact(settings!, 'owner-1', 'A fact', 'reply-1', context, fetcher), {
    ok: true, id: 'mem-old'
  });
  assert.equal(calls, 1);
});

test('an undone fact is deleted from Mem0 by its id', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ message: 'Memory deleted successfully!' }), { status: 200 });
  }) as typeof fetch;
  assert.deepEqual(await deleteFact(settings!, 'mem-1', fetcher), { ok: true });
  assert.equal(calls[0].url, 'https://api.mem0.ai/v1/memories/mem-1/');
  assert.equal(calls[0].init.method, 'DELETE');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Token m0-test-key-123456');
  const missing = (async () => new Response('not found', { status: 404 })) as typeof fetch;
  assert.deepEqual(await deleteFact(settings!, 'mem-2', missing), { ok: true });
  const failed = (async () => new Response('down', { status: 503 })) as typeof fetch;
  assert.deepEqual(await deleteFact(settings!, 'mem-3', failed), { ok: false });
  assert.equal(mem0DeleteRequest(settings!, 'bad id/../x'), null);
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
  assert.deepEqual(await saveFact(settings!, 'owner-1', 'A fact', 'reply-1', context, fetcher), {
    ok: true, id: 'mem-2'
  });
  assert.equal(bodies.length, 2);
  assert.match(bodies[1], /"infer":false/);
  assert.match(bodies[1], /"agent_id":"pam"/);
  assert.match(bodies[1], /"subject":"Harts"/);
});
