import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startNamedTask, type TaskStart } from '../lib/agent-start.ts';

test('a named start never asks for the oldest queued task', async () => {
  const calls: (string | undefined)[] = [];
  const run = async (id?: string): Promise<TaskStart> => {
    calls.push(id);
    return { claimed: id ?? 'older-queued', handoff: null };
  };
  const result = await startNamedTask(run, 'new-task');
  assert.deepEqual(calls, ['new-task']);
  assert.equal(result[0].claimed, 'new-task');
});

test('the next start is the handoff the first run queued, not older work', async () => {
  const calls: (string | undefined)[] = [];
  let first = true;
  const run = async (id?: string): Promise<TaskStart> => {
    calls.push(id);
    if (first) {
      first = false;
      return { claimed: 'new-task', handoff: 'handoff-task' };
    }
    return { claimed: 'handoff-task', handoff: null };
  };
  const result = await startNamedTask(run, 'new-task');
  assert.deepEqual(calls, ['new-task', 'handoff-task']);
  assert.deepEqual(result.map((row) => row.claimed), ['new-task', 'handoff-task']);
});

test('a second trigger with the same task starts nothing new', async () => {
  const claimed = new Set<string>();
  const runs: string[] = [];
  const run = async (id?: string): Promise<TaskStart> => {
    runs.push(id ?? 'none');
    if (!id || claimed.has(id)) return { claimed: null, handoff: null };
    claimed.add(id);
    return { claimed: id, handoff: null };
  };
  await startNamedTask(run, 'task-1');
  await startNamedTask(run, 'task-1');
  assert.deepEqual(runs, ['task-1', 'task-1']);
  assert.deepEqual([...claimed], ['task-1']);
});

test('two simultaneous starts for one task let exactly one caller start it', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls: (string | undefined)[] = [];
  let claimed = false;
  const run = async (id?: string): Promise<TaskStart> => {
    calls.push(id);
    await gate;
    if (claimed) return { claimed: null, handoff: null };
    claimed = true;
    return { claimed: id ?? null, handoff: null };
  };
  const first = startNamedTask(run, 'task-1');
  const second = startNamedTask(run, 'task-1');
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal([a[0].claimed, b[0].claimed].filter(Boolean).length, 1);
  assert.equal([a[0].claimed, b[0].claimed].filter((id) => id === 'task-1').length, 1);
  // The old helper asked for the oldest queued task here. The bound helper never does.
  assert.deepEqual(calls.sort(), ['task-1', 'task-1']);
});

test('two simultaneous starts for different tasks each keep their own task', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls: (string | undefined)[] = [];
  const run = async (id?: string): Promise<TaskStart> => {
    calls.push(id);
    await gate;
    return { claimed: id ?? null, handoff: null };
  };
  const first = startNamedTask(run, 'task-1');
  const second = startNamedTask(run, 'task-2');
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual([a[0].claimed, b[0].claimed].sort(), ['task-1', 'task-2']);
  assert.deepEqual(calls.sort(), ['task-1', 'task-2']);
});

test('an automatic handoff chain keeps starting until the last step hands nothing on', async () => {
  const calls: (string | undefined)[] = [];
  const chain: Record<string, string | null> = { a: 'b', b: 'c', c: null };
  const run = async (id?: string): Promise<TaskStart> => {
    calls.push(id);
    return { claimed: id ?? null, handoff: id ? chain[id] ?? null : null };
  };
  const result = await startNamedTask(run, 'a');
  assert.deepEqual(calls, ['a', 'b', 'c']);
  assert.deepEqual(result.map((row) => row.claimed), ['a', 'b', 'c']);
});

test('an automatic handoff chain stops at the hop limit', async () => {
  let count = 0;
  const run = async (id?: string): Promise<TaskStart> => ({ claimed: id ?? null, handoff: `task-${++count}` });
  const result = await startNamedTask(run, 'task-0');
  assert.equal(result.length, 9);
});
