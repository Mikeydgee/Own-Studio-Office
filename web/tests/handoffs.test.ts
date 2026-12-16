import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  defaultHandoffPayload, groupHandoffs, handoffGroupTask, handoffMapGroups, handoffMapSections, handoffMaxHops,
  handoffNeedsReason, handoffOutcome, handoffSummary, mergeHandoffQuestions, parseHandoff, validateHandoff,
  type Handoff, type HandoffMapTasks, type HandoffTask
} from '../lib/handoffs.ts';
import type { TaskQuestion, WaitingTaskQuestion } from '../lib/task-questions.ts';

test('the map merge keeps handoff questions and adds one for a waiting task', () => {
  const tasks: HandoffMapTasks = {
    root: { id: 'root', title: 'Root request', status: 'review', agent: 'pam' }
  };
  const answered: TaskQuestion = {
    id: 'answered', task_id: 'root', asked_by: 'pam', question: 'Which fact?', status: 'answered',
    answer: 'The fact.', asked_at: '2026-12-14T10:00:00Z', answered_at: '2026-12-14T11:00:00Z'
  };
  const waiting: WaitingTaskQuestion = {
    id: 'waiting', task_id: 'other', asked_by: 'nick', question: 'Which link?', status: 'waiting',
    answer: null, asked_at: '2026-12-14T12:00:00Z', answered_at: null,
    task_title: 'Another request', task_agent: 'nick', task_status: 'review'
  };
  const merged = mergeHandoffQuestions(tasks, [answered], [waiting]);
  assert.deepEqual(merged.questions.map((question) => question.id), ['answered', 'waiting']);
  assert.equal(merged.tasks.other.title, 'Another request');
  assert.equal(merged.tasks.root.title, 'Root request');
});

test('a task with only a question still gets its own map group', () => {
  const question: TaskQuestion = {
    id: 'question-1', task_id: 'task-1', asked_by: 'pam',
    question: 'What is the finished ceiling height?', status: 'waiting',
    answer: null, asked_at: '2026-12-14T10:00:00Z', answered_at: null
  };
  const tasks: HandoffMapTasks = {
    'task-1': { id: 'task-1', title: 'Bedroom brief', status: 'review', agent: 'pam' }
  };
  const sections = handoffMapSections([], tasks, [question]);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].group.title, 'Bedroom brief');
  assert.equal(sections[0].group.state, 'open');
  assert.deepEqual(sections[0].questions.map((row) => row.id), ['question-1']);
  assert.deepEqual(handoffMapSections([], {}, [question]), []);
});

const base = {
  from: 'pam' as const,
  to: 'michael',
  subject: 'Measured plan needed',
  message: 'Please review the measurements before Holly Daze quotes the room.',
  payload: { room: 'Main bedroom', width_mm: 3200 },
  reason: null
};

test('a handoff goes to Robin Banks without an exception reason', () => {
  const result = validateHandoff(base);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.value, {
    to: 'michael', subject: base.subject, message: base.message, data: base.payload, reason: null
  });
  assert.equal(handoffNeedsReason('pam', 'michael'), false);
  assert.equal(handoffNeedsReason('michael', 'meredith'), false);
  assert.equal(handoffNeedsReason('pam', 'meredith'), true);
});

test('a direct handoff between two agents needs a specific exception reason', () => {
  const missing = validateHandoff({ ...base, to: 'meredith' });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.error, /exception reason/);

  const short = validateHandoff({ ...base, to: 'meredith', reason: 'urgent' });
  assert.equal(short.ok, false);

  const direct = validateHandoff({
    ...base, to: 'meredith', reason: 'Holly Daze owns the measured plan and must price the bespoke joinery.'
  });
  assert.equal(direct.ok, true);
  if (direct.ok) assert.equal(direct.value.reason, 'Holly Daze owns the measured plan and must price the bespoke joinery.');
});

test('handoff validation rejects self-routing, unknown roles and unsafe data', () => {
  assert.equal(validateHandoff({ ...base, to: 'pam', reason: 'A valid reason for this test.' }).ok, false);
  assert.equal(validateHandoff({ ...base, to: 'unknown' }).ok, false);
  assert.equal(validateHandoff({ ...base, subject: 'Bad\nsubject' }).ok, false);
  assert.equal(validateHandoff({ ...base, message: 'Bad\u0000message' }).ok, false);
  assert.equal(validateHandoff({ ...base, payload: ['not', 'an', 'object'] }).ok, false);
  assert.equal(validateHandoff({ ...base, payload: { text: 'x'.repeat(10_001) } }).ok, false);
  assert.equal(validateHandoff({ ...base, subject: '', fallbackSubject: '' }).ok, false);
});

test('the model handoff recommendation is optional and uses the same route rule', () => {
  const output = JSON.stringify({
    summary: 'Measured plan reviewed.', nextAction: 'Ask Holly Daze to quote.', missing: [], draft: '',
    handoff: {
      to: 'meredith', subject: 'Price the joinery',
      message: 'Use the measured plan and return a supplier quote.', data: { room: 'Main bedroom' },
      reason: 'Holly Daze owns supplier quotes and the measured plan.'
    }
  });
  assert.deepEqual(parseHandoff(output, 'pam', 'Fallback'), {
    to: 'meredith', subject: 'Price the joinery',
    message: 'Use the measured plan and return a supplier quote.',
    data: { room: 'Main bedroom' },
    reason: 'Holly Daze owns supplier quotes and the measured plan.'
  });
  assert.equal(parseHandoff(JSON.stringify({ summary: 'Done', nextAction: 'Close', missing: [], draft: '' }), 'pam', 'Fallback'), null);
  assert.equal(parseHandoff(JSON.stringify({
    summary: 'Done', nextAction: 'Close', missing: [], draft: '',
    handoff: { to: 'meredith', subject: 'No reason', message: 'Do this.' }
  }), 'pam', 'Fallback'), null);
  assert.equal(parseHandoff('```json\n' + output + '\n```', 'pam', 'Fallback')?.to, 'meredith');
  assert.equal(parseHandoff('Not JSON', 'pam', 'Fallback'), null);
});

test('a handoff payload starts with the task facts and the summary is capped', () => {
  assert.deepEqual(defaultHandoffPayload({
    id: 'task-1', source_ref: 'ENQ-101', result: 'Short result', draft_sections: null
  }), { task_id: 'task-1', reference: 'ENQ-101', summary: 'Short result' });
  const long = defaultHandoffPayload({ id: 'task-2', result: 'x'.repeat(2500) });
  assert.equal(typeof long.summary, 'string');
  assert.equal(long.summary?.length, 2000);
});

test('handoff chains group in hop order and summarise the route', () => {
  const row = (id: string, chain: string, hop: number, from: Handoff['from_agent'], to: Handoff['to_agent'],
    created: string, status: Handoff['status'] = 'queued'): Handoff => ({
    id, chain_id: chain, parent_id: null, source_task_id: null, task_id: null, hop,
    from_agent: from, to_agent: to, subject: id, message: 'Message', payload: {},
    exception_reason: from !== 'michael' && to !== 'michael' ? 'A specific exception reason.' : null,
    sensitive: false, status, created_by: null, created_at: created, accepted_at: null, completed_at: null
  });
  const rows = [
    row('third', 'chain-a', 3, 'michael', 'oscar', '2026-12-13T10:03:00Z'),
    row('first', 'chain-a', 1, 'pam', 'michael', '2026-12-13T10:01:00Z'),
    row('second', 'chain-a', 2, 'michael', 'meredith', '2026-12-13T10:02:00Z', 'completed'),
    row('other', 'chain-b', 1, 'oscar', 'michael', '2026-12-13T10:04:00Z'),
    row('direct', 'chain-b', 2, 'pam', 'meredith', '2026-12-13T10:05:00Z')
  ];
  const chains = groupHandoffs(rows);
  assert.deepEqual(chains.map((chain) => chain.chainId), ['chain-b', 'chain-a']);
  assert.deepEqual(chains[1].rows.map((item) => item.id), ['first', 'second', 'third']);
  assert.deepEqual(handoffSummary(rows), {
    messages: 5, open: 4, throughMichael: 2, direct: 1, longestChain: 3
  });
  assert.equal(handoffMaxHops, 8);
});

test('a task map groups routes by origin and says what came back', () => {
  const tasks: HandoffMapTasks = {
    root: { id: 'root', title: 'Client record and £340 invoice', status: 'review', agent: 'michael' },
    pam: { id: 'pam-task', title: 'Create Sue Balls as a client', status: 'done', agent: 'pam' },
    michael: { id: 'michael-return', title: 'Check the client record', status: 'done', agent: 'michael' },
    oscar: { id: 'oscar-task', title: 'Draft the £340 invoice', status: 'running', agent: 'oscar' },
    nick: { id: 'nick-task', title: 'Check the portal release', status: 'done', agent: 'nick' }
  };
  const row = (id: string, chain: string, hop: number, source: string, task: string,
    from: Handoff['from_agent'], to: Handoff['to_agent'], status: Handoff['status'],
    created: string): Handoff => ({
    id, chain_id: chain, parent_id: null, source_task_id: source, task_id: task, hop,
    from_agent: from, to_agent: to, subject: id, message: 'Message', payload: { task_id: source },
    exception_reason: null, sensitive: false, status, created_by: null, created_at: created,
    accepted_at: null, completed_at: null
  });

  const rows = [
    row('pam-hop', 'route-a', 1, 'root', 'pam-task', 'michael', 'pam', 'completed', '2026-12-14T09:00:00Z'),
    row('michael-hop', 'route-a', 2, 'pam-task', 'michael-return', 'pam', 'michael', 'completed', '2026-12-14T10:00:00Z'),
    row('oscar-hop', 'route-a', 3, 'michael-return', 'oscar-task', 'michael', 'oscar', 'accepted', '2026-12-14T10:30:00Z'),
    row('nick-hop', 'route-b', 1, 'root', 'nick-task', 'michael', 'nick', 'completed', '2026-12-14T11:00:00Z')
  ];
  const [group] = handoffMapGroups(rows, tasks);
  assert.equal(group.rootTask?.title, 'Client record and £340 invoice');
  assert.equal(group.branches.length, 2);
  assert.equal(group.state, 'segments');
  assert.equal(group.label, '1 of 2 parts complete');
  assert.deepEqual(group.branches.map((branch) => branch.label), ['With Justin Thyme', 'Complete at Kent C Strait']);
  assert.equal(group.branches[0].rows[1].task_id, 'michael-return');
  assert.equal(handoffMapGroups([...rows], {}).length, 1);

  const returned = handoffMapGroups([
    row('back', 'single', 1, 'root', 'michael-return', 'pam', 'michael', 'completed', '2026-12-14T12:00:00Z')
  ], tasks);
  assert.equal(returned[0].label, 'Back in one piece');
  assert.equal(returned[0].branches[0].label, 'Back with Robin Banks');

  const open = handoffMapGroups([
    row('waiting', 'waiting', 1, 'root', 'oscar-task', 'michael', 'oscar', 'queued', '2026-12-14T13:00:00Z')
  ], tasks);
  assert.equal(open[0].label, '1 route still out');
  assert.equal(open[0].branches[0].label, 'Queued for Justin Thyme');
});

test('a question sits on the map group that owns its task, even without a handoff', () => {
  const tasks: HandoffMapTasks = {
    root: { id: 'root', title: 'Root request', status: 'review', agent: 'pam' },
    hop: { id: 'hop-task', title: 'Hop task', status: 'review', agent: 'michael' },
    outsider: { id: 'outsider', title: 'Another request', status: 'review', agent: 'nick' }
  };
  const story: Handoff = {
    id: 'hop', chain_id: 'chain', parent_id: null, source_task_id: 'root', task_id: 'hop-task', hop: 1,
    from_agent: 'pam', to_agent: 'michael', subject: 'Check the plan', message: 'Message', payload: { task_id: 'root' },
    exception_reason: null, sensitive: false, status: 'queued', created_by: null,
    created_at: '2026-12-14T10:00:00Z', accepted_at: null, completed_at: null
  };
  const question = (id: string, task_id: string, status: TaskQuestion['status'] = 'waiting'): TaskQuestion => ({
    id, task_id, asked_by: 'pam', question: 'Which exact fact is missing?', status,
    answer: status === 'answered' ? 'The exact fact.' : null,
    asked_at: '2026-12-14T10:30:00Z', answered_at: status === 'answered' ? '2026-12-14T11:00:00Z' : null
  });

  const sections = handoffMapSections([story], tasks, [
    question('on-hop', 'hop-task'), question('on-outsider', 'outsider')
  ]);
  assert.equal(sections.length, 2);
  assert.deepEqual(sections[0].questions.map((item) => item.id), ['on-hop']);
  // A task with only a question is not dropped: it gets its own group.
  assert.equal(sections[1].group.title, 'Another request');
  assert.deepEqual(sections[1].questions.map((item) => item.id), ['on-outsider']);

  const only = handoffMapSections([], tasks, [question('root-question', 'root')], tasks.root);
  assert.equal(only.length, 1);
  assert.equal(only[0].group.title, 'Root request');
  assert.equal(only[0].group.label, 'With Robin Banks for information');
  assert.deepEqual(only[0].questions.map((item) => item.id), ['root-question']);

  const answered = handoffMapSections([], tasks, [question('answer', 'root', 'answered')], tasks.root);
  assert.equal(answered[0].group.label, 'Answer returned');
});

test('the handoff outcome shows the email, document, internal note or action still needed', () => {
  const base: HandoffTask = { id: 'task-1', title: 'Reply to Sue', status: 'review', agent: 'pam' };
  assert.deepEqual(handoffOutcome(null), { kind: 'none' });
  assert.deepEqual(handoffOutcome({ ...base, status: 'running' }), { kind: 'working', taskId: 'task-1', agent: 'pam' });
  assert.equal(handoffOutcome(base, [{ status: 'waiting' }]).kind, 'action');
  assert.equal(handoffOutcome({ ...base, status: 'failed' }).kind, 'action');
  assert.deepEqual(handoffOutcome({ ...base, draft_sections: { draft: 'Hello Sue' } }), {
    kind: 'email', taskId: 'task-1', recipient: '', subject: 'Reply to Sue', body: 'Hello Sue',
    mailStatus: null, canSend: true
  });
  assert.equal(handoffOutcome({ ...base, draft_sections: { draft: 'Hello Sue' }, mail_status: 'sent' } as HandoffTask).kind, 'email');
  const doneEmail = handoffOutcome({ ...base, draft_sections: { draft: 'Hello Sue', missing: [] }, status: 'done' }, [], false);
  assert.equal(doneEmail.kind === 'email' && doneEmail.canSend, false);
  const missingOutcome = handoffOutcome({ ...base, draft_sections: { missing: ['Ceiling height'] } });
  assert.equal(missingOutcome.kind === 'action' && missingOutcome.label, 'Needs more information');
  assert.equal(handoffOutcome({ ...base, document: { id: 'd1', title: 'Policy', body: '# Policy\nText' } }).kind, 'document');
  assert.equal(handoffOutcome({ ...base, agent: 'iris', result: '# Notes' }).kind, 'document');
  assert.deepEqual(
    handoffOutcome({ ...base, agent: 'michael', source_ref: 'handoff', chat_message_id: 'm1', draft_sections: { draft: 'Note for John' } }),
    { kind: 'internal', taskId: 'task-1', body: 'Note for John', chatMessageId: 'm1' }
  );
  assert.equal(
    handoffOutcome({ ...base, agent: 'michael', source_ref: 'handoff', draft_sections: { draft: 'Note for John' } }).kind,
    'action'
  );
  assert.deepEqual(handoffOutcome({ ...base, status: 'done', result: 'Checked the plan.' }), {
    kind: 'result', taskId: 'task-1', body: 'Checked the plan.'
  });
});

test('the group task is the task at the current end of the newest branch', () => {
  const tasks: HandoffMapTasks = {
    root: { id: 'root', title: 'Root', status: 'done', agent: 'pam' },
    'hop-task': { id: 'hop-task', title: 'Hop', status: 'done', agent: 'michael' }
  };
  const row = (id: string, chain: string, hop: number, source: string, task: string, created: string): Handoff => ({
    id, chain_id: chain, parent_id: null, source_task_id: source, task_id: task, hop,
    from_agent: 'pam', to_agent: 'michael', subject: id, message: 'Message', payload: {},
    exception_reason: null, sensitive: false, status: 'completed', created_by: null,
    created_at: created, accepted_at: null, completed_at: null
  });
  const [group] = handoffMapGroups([
    row('older', 'route-a', 1, 'root', 'older-task', '2026-12-14T09:00:00Z'),
    row('newer', 'route-b', 1, 'root', 'hop-task', '2026-12-14T10:00:00Z')
  ], tasks);
  assert.equal(handoffGroupTask(group, tasks)?.id, 'hop-task');
});
