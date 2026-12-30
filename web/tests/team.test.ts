import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  actorName, buildTeamThreads, filterTeamMessages, messageNeedsJohn, teamFactLines, teamOrderTitle,
  unreadTeamCount, type TeamData, type TeamMessage, type TeamTaskInfo
} from '../lib/team.ts';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 10, minute)).toISOString();
const tasks: Record<string, TeamTaskInfo> = {
  a: { id: 'a', title: 'Price the joinery', status: 'review', agent: 'meredith', project_id: null, project: 'Garden room' },
  b: { id: 'b', title: 'Check the plan', status: 'done', agent: 'pam', project_id: null, project: null }
};
const msg = (over: Partial<TeamMessage>): TeamMessage => ({
  id: crypto.randomUUID(), task_id: 'a', thread_id: 'thread-a', kind: 'handoff', from_actor: 'pam', to_actor: 'meredith',
  subject: 'Price the joinery', body: 'Please price the joinery.', facts: {}, source: 'handoff', created_at: at(1), ...over
});

test('team names show the new display names and keep internal agent keys', () => {
  assert.equal(actorName('michael'), 'Robin Banks');
  assert.equal(actorName('pam'), 'Ella Vator');
  assert.equal(actorName('meredith'), 'Holly Daze');
  assert.equal(actorName('oscar'), 'Justin Thyme');
  assert.equal(actorName('nick'), 'Kent C Strait');
  assert.equal(actorName('iris'), 'Pat Mabaq');
  assert.equal(actorName('owner'), 'John');
  assert.equal(actorName('all'), 'All agents');
});

test('filters find messages by agent, kind, search, date, project task and unread state', () => {
  const messages = [
    msg({ id: 'h1', task_id: 'b', thread_id: 'thread-b', from_actor: 'michael', to_actor: 'pam', kind: 'handoff', body: 'Check the plan', created_at: at(2) }),
    msg({ id: 'd1', kind: 'decision', from_actor: 'meredith', to_actor: null, body: 'Joinery costs twelve hundred.', facts: { nextAction: 'Send the quote' }, created_at: at(3) }),
    msg({ id: 'o1', task_id: 'a', kind: 'order', from_actor: 'owner', to_actor: 'meredith', body: 'Price the oak joinery', created_at: at(5) }),
    msg({ id: 's1', task_id: 'a', kind: 'status', from_actor: 'meredith', to_actor: null, body: 'Finished this step.', created_at: at(6) })
  ];
  assert.deepEqual(filterTeamMessages(messages, { agent: 'meredith' }, tasks, []).map((m) => m.id), ['d1', 'o1', 's1']);
  assert.deepEqual(filterTeamMessages(messages, { kind: 'order' }, tasks, []).map((m) => m.id), ['o1']);
  assert.deepEqual(filterTeamMessages(messages, { search: 'twelve' }, tasks, []).map((m) => m.id), ['d1']);
  assert.deepEqual(filterTeamMessages(messages, { threadId: 'thread-b' }, tasks, []).map((m) => m.id), ['h1']);
  assert.deepEqual(filterTeamMessages(messages, { from: '2026-12-16' }, tasks, []).map((m) => m.id), ['h1', 'd1', 'o1', 's1']);
  assert.deepEqual(filterTeamMessages(messages, { agent: 'owner', unreadOnly: true }, tasks, []), []);
  const before = at(4);
  assert.deepEqual(filterTeamMessages(messages, { unreadOnly: true, readAt: before }, tasks, []).map((m) => m.id), ['s1']);
  assert.equal(unreadTeamCount(messages, before), 1);
  assert.equal(unreadTeamCount(messages, null), 3);
});

test('needs-you marks review, failed and waiting-question tasks only', () => {
  const handoff = msg({ id: 'h', task_id: 'a', kind: 'handoff' });
  assert.equal(messageNeedsJohn(handoff, tasks, []), true);
  assert.equal(messageNeedsJohn({ ...handoff, task_id: 'b' }, tasks, []), false);
  assert.equal(messageNeedsJohn({ ...handoff, kind: 'question' }, tasks, ['a']), true);
  assert.equal(messageNeedsJohn({ ...handoff, kind: 'question' }, tasks, []), false);
  const failed = { ...tasks.a, status: 'failed' };
  assert.equal(messageNeedsJohn(handoff, { a: failed }, []), true);
});

test('threads group a handoff chain under one title and keep its project and waiting state', () => {
  const messages = [
    msg({ id: '1', task_id: 'b', thread_id: 'chain', from_actor: 'pam', to_actor: 'michael', body: 'Check the plan', created_at: at(1) }),
    msg({ id: '2', task_id: 'a', thread_id: 'chain', from_actor: 'michael', to_actor: 'meredith', body: 'Price the joinery', created_at: at(2) }),
    msg({ id: '3', task_id: 'a', thread_id: 'chain', from_actor: 'meredith', to_actor: null, kind: 'decision', body: 'Done', created_at: at(3) })
  ];
  const threads = buildTeamThreads(messages, tasks, []);
  assert.equal(threads.length, 1);
  assert.equal(threads[0].title, 'Check the plan');
  assert.equal(threads[0].count, 3);
  assert.equal(threads[0].needsJohn, true);
  assert.deepEqual(threads[0].projects, ['Garden room']);
  assert.deepEqual(teamFactLines({ nextAction: 'Send the quote', missing: ['cost', 'date'], handoffTo: 'meredith', draft: '' }),
    ['Next step: Send the quote', 'Missing: cost; date', 'Hands on to Holly Daze']);
  assert.equal(teamOrderTitle('  Fix the oak quote\nMore detail'), 'Fix the oak quote');
});

test('team reads and writes keep the owner check before any service-role call', async () => {
  const action = await readFile(new URL('../app/team/actions.ts', import.meta.url), 'utf8');
  const send = action.slice(action.indexOf('export async function sendTeamMessage'));
  assert.ok(send.indexOf("if (!owner) return { ok: false, error: 'The Team room is for the studio owner.' };") > -1);
  assert.ok(send.indexOf('systemClient()') > send.indexOf('if (!owner)'));
  const read = action.slice(action.indexOf('export async function markTeamRead'));
  assert.ok(read.indexOf('if (!owner)') > -1 && read.indexOf('systemClient()') > read.indexOf('if (!owner)'));
  const route = await readFile(new URL('../app/api/team/messages/route.ts', import.meta.url), 'utf8');
  assert.ok(route.indexOf('authSessionActive') < route.indexOf('readTeam(db)'));
  assert.ok(route.indexOf("member?.role !== 'owner'") > -1 && route.indexOf("member?.role !== 'owner'") < route.indexOf('readTeam(db)'));
  const page = await readFile(new URL('../app/team/page.tsx', import.meta.url), 'utf8');
  assert.ok(page.indexOf("if (!owner) redirect('/')") > -1);
  const migration = await readFile(new URL('../supabase/migrations/20261216170000_team_chat.sql', import.meta.url), 'utf8');
  assert.match(migration, /studio_team_messages_owner_read/);
  assert.match(migration, /role = 'owner'/);
  assert.match(migration, /team_messages_append_only/);
  assert.doesNotMatch(migration, /grant insert[\s\S]*studio_team_messages[\s\S]*to authenticated/);
});
