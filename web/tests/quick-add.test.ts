import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isQuickAddKind, quickAddFollowup, quickAddLead, quickAddNote, quickAddTask
} from '../lib/quick-add.ts';

const today = '2026-12-12';
const projectId = '11111111-1111-1111-1111-111111111111';

test('a quick task defaults to today, Studio and Thai Poe', () => {
  const row = quickAddTask({ title: '  Call   the supplier ', detail: '', dueOn: '' }, today);
  assert.ok(row);
  assert.equal(row.title, 'Call the supplier');
  assert.equal(row.detail, 'Added from quick add.');
  assert.equal(row.lane, 'Studio');
  assert.equal(row.agent, 'angela');
  assert.equal(row.due_at, `${today}T17:00:00Z`);
});

test('a quick task keeps a chosen date and rejects a blank title', () => {
  const row = quickAddTask({ title: 'Send samples', detail: 'Oak and brass', dueOn: '2026-12-20' }, today);
  assert.equal(row?.due_at, '2026-12-20T17:00:00Z');
  assert.equal(row?.detail, 'Oak and brass');
  assert.equal(quickAddTask({ title: '   ', detail: '', dueOn: '' }, today), null);
  assert.equal(quickAddTask({ title: 'x'.repeat(200), detail: '', dueOn: 'nonsense' }, today)?.due_at,
    `${today}T17:00:00Z`);
  assert.equal(quickAddTask({ title: 'x'.repeat(200), detail: '', dueOn: '' }, today)?.title.length, 160);
});

test('a quick lead starts new and only accepts a real channel and value', () => {
  const row = quickAddLead({
    name: ' Kitchen, West Bridgford ', contact: 'Alex Sample', value: '18000',
    channel: 'website', nextStep: 'Send the fee proposal', nextOn: ''
  }, today);
  assert.ok(row);
  assert.equal(row.name, 'Kitchen, West Bridgford');
  assert.equal(row.value_pence, 1_800_000);
  assert.equal(row.channel, 'website');
  assert.equal(row.next_on, today);
  assert.equal(row.contact_name, 'Alex Sample');

  const open = quickAddLead({ name: 'Loft', contact: '', value: '', channel: 'referral', nextStep: '', nextOn: '2027-01-05' }, today);
  assert.equal(open?.value_pence, null);
  assert.equal(open?.next_on, '2027-01-05');
  assert.equal(open?.next_step, null);

  assert.equal(quickAddLead({ name: '', contact: '', value: '', channel: 'website', nextStep: '', nextOn: '' }, today), null);
  assert.equal(quickAddLead({ name: 'Loft', contact: '', value: '', channel: 'carrier pigeon', nextStep: '', nextOn: '' }, today), null);
  assert.equal(quickAddLead({ name: 'Loft', contact: '', value: '18,000', channel: 'website', nextStep: '', nextOn: '' }, today), null);
  assert.equal(quickAddLead({ name: 'Loft', contact: '', value: '99999999', channel: 'website', nextStep: '', nextOn: '' }, today), null);
});

test('a quick follow-up needs a reason and something to say', () => {
  const row = quickAddFollowup({
    name: 'Alex Sample', email: ' ALEX@Example.com ', reason: 'quiet',
    detail: 'Ask whether the quote works, and offer a call.', dueOn: ''
  }, today);
  assert.ok(row);
  assert.equal(row.customer_email, 'alex@example.com');
  assert.equal(row.reason, 'quiet');
  assert.equal(row.due_on, today);
  assert.equal(row.source, 'manual');

  assert.equal(quickAddFollowup({ name: 'Alex', email: '', reason: 'reply', detail: 'x'.repeat(900), dueOn: '' }, today)?.detail.length, 500);
  assert.equal(quickAddFollowup({ name: 'Alex', email: '', reason: 'nudge', detail: 'Hello', dueOn: '' }, today), null);
  assert.equal(quickAddFollowup({ name: 'Alex', email: '', reason: 'reply', detail: '   ', dueOn: '' }, today), null);
  assert.equal(quickAddFollowup({ name: 'Alex', email: 'not-an-email', reason: 'reply', detail: 'Hello', dueOn: '' }, today), null);
  assert.equal(quickAddFollowup({ name: '', email: '', reason: 'reply', detail: 'Hello', dueOn: '' }, today), null);
});

test('a quick note keeps its project only when the id is real', () => {
  const row = quickAddNote({ body: '  Window seat in oak.  ', projectId, name: '', email: '' });
  assert.equal(row?.body, 'Window seat in oak.');
  assert.equal(row?.project_id, projectId);
  assert.equal(row?.customer_name, null);

  assert.equal(quickAddNote({ body: 'Note', projectId: 'not-a-project', name: 'Alex', email: '' })?.project_id, null);
  assert.equal(quickAddNote({ body: '   ', projectId: '', name: '', email: '' }), null);
  assert.equal(quickAddNote({ body: 'Note', projectId: '', name: '', email: 'bad' }), null);
  assert.equal(quickAddNote({ body: 'Note', projectId: '', name: 'Alex', email: 'ALEX@example.com' })?.customer_email, 'alex@example.com');
});

test('only the four known kinds are accepted', () => {
  for (const kind of ['task', 'lead', 'note', 'followup']) assert.equal(isQuickAddKind(kind), true);
  for (const kind of ['', 'project', 'Task', 'quote']) assert.equal(isQuickAddKind(kind), false);
});
