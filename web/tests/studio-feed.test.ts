import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chatMessage, chatNeedsInput, type ChatMessageRow } from '../lib/chat.ts';
import {
  handoffMapGroups, handoffRequestSummary, handoffRouteNames, handoffStepView,
  type Handoff, type HandoffMapTasks
} from '../lib/handoffs.ts';
import { internalChatBody, isInternalTask } from '../lib/internal-message.ts';
import {
  buildStudioFeed, type FeedEvent, type FeedHandoff, type FeedMail, type FeedQuestion, type FeedTask
} from '../lib/studio-feed.ts';

test('an internal message is a handoff or a chat task for Michael', () => {
  assert.equal(isInternalTask({ agent: 'michael', source_ref: 'handoff' }), true);
  assert.equal(isInternalTask({ agent: 'michael', source_ref: 'chat:abc' }), true);
  assert.equal(isInternalTask({ agent: 'michael', source_ref: 'handoff', source_email: 'sue@example.com' }), false);
  assert.equal(isInternalTask({ agent: 'pam', source_ref: 'handoff' }), false);
  assert.equal(isInternalTask({ agent: 'michael', source_ref: null }), false);
  assert.equal(isInternalTask({ agent: 'michael', source_ref: 'growth' }), false);
});

test('the internal message uses the draft, then the summary and next action', () => {
  assert.equal(internalChatBody({ draft: '  John, Pam replied.  ', summary: 'Summary', nextAction: 'Next' }), 'John, Pam replied.');
  assert.equal(internalChatBody({ draft: '', summary: 'Summary', nextAction: 'Next' }), 'Summary\n\nNext');
  assert.equal(internalChatBody(null), '');
  assert.equal(internalChatBody({ draft: 'x'.repeat(5000), summary: '', nextAction: '' }).length, 4000);
});

test('a chat message needs input only until the owner reads it', () => {
  const row: ChatMessageRow = {
    id: 'm', author: 'michael', body: 'Please approve the invoice.', state: 'sent', attachments: [],
    created_at: '2026-12-14T10:00:00Z', needs_input: true, owner_read_at: null, task_id: 'task-1'
  };
  const message = chatMessage(row);
  assert.equal(message.needs_input, true);
  assert.equal(message.task_id, 'task-1');
  assert.equal(chatMessage({ ...row, owner_read_at: '2026-12-14T10:01:00Z' }).needs_input, false);
  assert.equal(chatMessage({ ...row, author: 'owner' }).needs_input, false);
  assert.equal(chatNeedsInput([message, chatMessage({ ...row, id: 'two' })]), 2);
  assert.equal(chatNeedsInput([chatMessage({ ...row, needs_input: false })]), 0);
});

const task = (over: Partial<FeedTask> = {}): FeedTask => ({
  id: 'task-1', title: 'Client record and invoice', agent: 'michael', status: 'review',
  source_ref: 'handoff', created_at: '2026-12-14T09:00:00Z', ...over
});

const handoff = (over: Partial<FeedHandoff> = {}): FeedHandoff => ({
  id: 'h1', from_agent: 'pam', to_agent: 'michael', subject: 'Invoice and client record',
  message: 'Please set up the client and the £340 invoice.', status: 'accepted',
  created_at: '2026-12-14T10:00:00Z', task_id: 'task-1', ...over
});

test('the feed says what each handoff waits on', () => {
  const handoffs: FeedHandoff[] = [
    handoff({ id: 'a', created_at: '2026-12-14T10:00:00Z' }),
    handoff({
      id: 'b', created_at: '2026-12-14T09:00:00Z', task_id: 'task-2',
      from_agent: 'michael', to_agent: 'pam', status: 'queued'
    })
  ];
  const tasks = [
    task({ id: 'task-1', status: 'review' }),
    task({ id: 'task-2', title: 'Create the client', agent: 'pam', status: 'queued' })
  ];
  const feed = buildStudioFeed({ handoffs, tasks, questions: [], mail: [], events: [] });
  assert.deepEqual(feed.items.map((item) => item.state), ['Waiting for your review', 'Queued for Pam']);
  assert.deepEqual(feed.items.map((item) => item.who), ['Pam → Michael', 'Michael → Pam']);
  assert.deepEqual(feed.blockers, { review: 1, queue: 1, failed: 0, questions: 0, mail: 0 });
  assert.equal(feed.items[0].href, '/?task=task-1#review');
});

test('the feed keeps one row per handoff and email, and names the holder', () => {
  const question: FeedQuestion = {
    id: 'q1', task_id: 'task-1', asked_by: 'pam', question: 'Which ceiling height did the client confirm?',
    status: 'waiting', answer: null, asked_at: '2026-12-14T11:00:00Z', answered_at: null
  };
  const mail: FeedMail = {
    id: 'm1', task_id: 'task-1', recipient: 'sue@example.com', subject: 'Your quote',
    status: 'attention', failure_reason: 'The provider rejected the address.',
    approved_at: '2026-12-14T08:00:00Z', sent_at: null
  };
  const events: FeedEvent[] = [
    { id: 'e1', task_id: 'task-1', action: 'Handoff sent', detail: '', at: '2026-12-14T10:00:00Z' },
    { id: 'e2', task_id: 'task-1', action: 'Review ready', detail: '', at: '2026-12-14T09:30:00Z' },
    { id: 'e3', task_id: 'task-1', action: 'Question for Michael', detail: '', at: '2026-12-14T11:00:00Z' }
  ];
  const feed = buildStudioFeed({
    handoffs: [handoff()], tasks: [task()], questions: [question], mail: [mail], events,
    waitingQuestions: 1, attentionMail: 1
  });
  assert.deepEqual(feed.items.map((item) => item.id), ['question:q1', 'handoff:h1', 'event:e2', 'mail:m1']);
  assert.equal(feed.items[0].state, 'Waiting on Michael');
  assert.equal(feed.items[1].text, 'Please set up the client and the £340 invoice.');
  assert.equal(feed.items[3].tone, 'alert');
  assert.deepEqual(feed.blockers, { review: 1, queue: 0, failed: 0, questions: 1, mail: 1 });
});

const hop = (over: Partial<Handoff> = {}): Handoff => ({
  id: 'h1', chain_id: 'chain', parent_id: null, source_task_id: 'root', task_id: 'pam-task', hop: 1,
  from_agent: 'michael', to_agent: 'pam', subject: 'Create the client', message: 'Message', payload: {},
  exception_reason: null, sensitive: false, status: 'accepted', created_by: null,
  created_at: '2026-12-14T10:00:00Z', accepted_at: null, completed_at: null, ...over
});

test('a closed request row says the route and what it waits on', () => {
  const tasks: HandoffMapTasks = {
    'pam-task': { id: 'pam-task', title: 'Create the client', status: 'review', agent: 'pam' }
  };
  const [group] = handoffMapGroups([hop()], tasks);
  assert.deepEqual(handoffRequestSummary(group, [], tasks), {
    tone: 'action', label: 'Waiting for your review', route: 'Michael → Pam', steps: 1,
    title: 'Create the client', origin: 'Create the client'
  });
  assert.deepEqual(handoffRouteNames([
    { from_agent: 'pam', to_agent: 'michael' },
    { from_agent: 'michael', to_agent: 'oscar' }
  ]), ['Pam', 'Michael', 'Oscar']);
  assert.deepEqual(handoffStepView({ to_agent: 'oscar', status: 'queued' }, { status: 'queued' }), {
    tone: 'waiting', label: 'Queued for Oscar'
  });
  assert.equal(handoffStepView({ to_agent: 'michael', status: 'accepted' }, { status: 'done' }).tone, 'done');
});

test('the handoff page is a short list and the reply is in prime view', async () => {
  const [handoffs, review, mail, feed] = await Promise.all([
    readFile(new URL('../app/handoffs/view.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/task-review.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/task-mail.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/studio-feed.tsx', import.meta.url), 'utf8')
  ]);
  assert.match(handoffs, /handoff-request/);
  assert.match(handoffs, /handoff-step/);
  assert.doesNotMatch(handoffs, /<HandoffMap|<HandoffThread|handoff-guide|handoff-figures/);
  assert.match(review, /Suggested email response/);
  assert.match(review, /Internal message · not an email/);
  assert.ok(review.indexOf('Suggested email response') < review.indexOf('review-columns'));
  assert.match(mail, /internal && !mail/);
  assert.match(feed, /\/api\/studio-feed/);
  assert.match(feed, /setInterval\(load, 5000\)/);
});

test('the chat carries internal messages and marks the button', async () => {
  const [chat, actions, worker, route] = await Promise.all([
    readFile(new URL('../app/michael-chat/chat.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/api/michael-chat/route.ts', import.meta.url), 'utf8')
  ]);
  assert.match(chat, /michael-launcher-alert/);
  assert.match(chat, /markChatRead\(\)/);
  assert.match(actions, /sendTaskDraftToChat/);
  assert.match(actions, /owner_read_at/);
  assert.match(worker, /isInternalTask\(task\)/);
  assert.match(worker, /deliverInternalMessage/);
  assert.match(route, /needsInput: chatNeedsInput\(messages\)/);
});
