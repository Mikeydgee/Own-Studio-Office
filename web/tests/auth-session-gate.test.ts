import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSessionActive } from '../lib/auth-session-gate.ts';

const db = (result: { data?: unknown; error?: unknown } | Error, calls: string[] = []) => ({
  rpc: async (name: string) => {
    calls.push(name);
    if (result instanceof Error) throw result;
    return { data: result.data ?? null, error: result.error ?? null };
  }
});

test('active session check fails closed for missing claims, errors and non-true results', async () => {
  const calls: string[] = [];
  for (const sessionId of [undefined, null, '', '   ', 42]) {
    assert.equal(await checkSessionActive(db({ data: true }, calls), sessionId), false);
  }
  assert.deepEqual(calls, [], 'invalid session claim is refused before the RPC');

  const rpcError = new Error('rpc unavailable');
  const errors: unknown[] = [];
  assert.equal(await checkSessionActive(db({ error: rpcError }), 'session-id', {
    onError: (error) => errors.push(error)
  }), false);
  assert.deepEqual(errors, [rpcError]);

  const thrown = new Error('network down');
  const thrownErrors: unknown[] = [];
  assert.equal(await checkSessionActive(db(thrown), 'session-id', {
    onError: (error) => thrownErrors.push(error)
  }), false);
  assert.deepEqual(thrownErrors, [thrown]);

  for (const data of [false, null, undefined, 'true', 1, {}]) {
    let denied = 0;
    const result = await checkSessionActive(db({ data }), 'session-id', {
      onDenied: () => { denied += 1; }
    });
    assert.equal(result, false, `result ${String(data)} is not an active session`);
    if (data === false) assert.equal(denied, 1);
  }

  assert.equal(await checkSessionActive(db({ data: true }), 'session-id'), true);
});

test('session logging failures cannot turn a denial into access', async () => {
  const throwingHook = () => { throw new Error('log store down'); };
  assert.equal(await checkSessionActive(db({ data: false }), 'session-id', {
    onDenied: throwingHook,
    onError: throwingHook
  }), false);
  assert.equal(await checkSessionActive(db({ error: new Error('rpc') }), 'session-id', {
    onDenied: throwingHook,
    onError: throwingHook
  }), false);
});
