import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  defaultHandoffPayload, groupHandoffs, handoffCarries, handoffChainState, handoffFilterMatches,
  handoffHopState, handoffMaxHops, handoffNeedsReason, handoffOutgoingState, handoffPayloadFacts,
  handoffPrimaryAction, handoffReasonState, handoffRoute, handoffSummary, handoffTaskLinks,
  handoffTaskLookup, handoffWhen, parseHandoff, validateHandoff, type Handoff
} from '../lib/handoffs.ts';

const base = {
  from: 'pam' as const,
  to: 'michael',
  subject: 'Measured plan needed',
  message: 'Please review the measurements before Meredith quotes the room.',
  payload: { room: 'Main bedroom', width_mm: 3200 },
  reason: null
};

test('a handoff goes to Michael without an exception reason', () => {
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
    ...base, to: 'meredith', reason: 'Meredith owns the measured plan and must price the bespoke joinery.'
  });
  assert.equal(direct.ok, true);
  if (direct.ok) assert.equal(direct.value.reason, 'Meredith owns the measured plan and must price the bespoke joinery.');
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
    summary: 'Measured plan reviewed.', nextAction: 'Ask Meredith to quote.', missing: [], draft: '',
    handoff: {
      to: 'meredith', subject: 'Price the joinery',
      message: 'Use the measured plan and return a supplier quote.', data: { room: 'Main bedroom' },
      reason: 'Meredith owns supplier quotes and the measured plan.'
    }
  });
  assert.deepEqual(parseHandoff(output, 'pam', 'Fallback'), {
    to: 'meredith', subject: 'Price the joinery',
    message: 'Use the measured plan and return a supplier quote.',
    data: { room: 'Main bedroom' },
    reason: 'Meredith owns supplier quotes and the measured plan.'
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

const makeHop = (overrides: Partial<Handoff> = {}): Handoff => ({
  id: 'h1', chain_id: 'chain-1', parent_id: null, source_task_id: 'task-source', task_id: 'task-receive',
  hop: 1, from_agent: 'pam', to_agent: 'michael', subject: 'Measured plan', message: 'Please check.',
  payload: { room: 'Main bedroom', width_mm: 3200 }, exception_reason: null, sensitive: false,
  status: 'queued', created_by: null, created_at: '2026-12-13T10:01:00Z', accepted_at: null, completed_at: null,
  ...overrides
});

test('the routing rule is visible on every hop in plain words', () => {
  const through = handoffRoute(makeHop());
  assert.equal(through.kind, 'through-michael');
  assert.equal(through.label, 'Through Michael');
  assert.equal(through.ruleBroken, false);
  assert.match(through.rule, /default route/);

  const fromMichael = handoffRoute(makeHop({ from_agent: 'michael', to_agent: 'meredith' }));
  assert.equal(fromMichael.kind, 'from-michael');
  assert.equal(fromMichael.ruleBroken, false);
  assert.match(fromMichael.rule, /no exception reason/);

  const direct = handoffRoute(makeHop({
    to_agent: 'meredith', exception_reason: '  Meredith owns the measured plan and the supplier quote.  '
  }));
  assert.equal(direct.kind, 'direct-exception');
  assert.equal(direct.label, 'Direct exception');
  assert.equal(direct.exceptionReason, 'Meredith owns the measured plan and the supplier quote.');
  assert.equal(direct.ruleBroken, false);
  assert.match(direct.rule, /Recorded reason: Meredith owns/);

  const broken = handoffRoute(makeHop({ to_agent: 'meredith', exception_reason: null }));
  assert.equal(broken.ruleBroken, true);
  assert.match(broken.rule, /no exception reason is recorded/);

  const noted = handoffRoute(makeHop({ exception_reason: 'Escalating because the client is waiting.' }));
  assert.equal(noted.kind, 'through-michael');
  assert.equal(noted.exceptionReason, 'Escalating because the client is waiting.');
});

test('the exception reason check matches the 8 to 400 character rule and validateHandoff', () => {
  assert.deepEqual(handoffReasonState('', true), {
    ok: false, state: 'missing', length: 0,
    message: 'Add a one-line exception reason of 8 to 400 characters.'
  });
  const optional = handoffReasonState('   ', false);
  assert.equal(optional.ok, true);
  assert.equal(optional.state, 'optional');
  assert.equal(handoffReasonState('urgent', true).state, 'short');
  assert.equal(handoffReasonState('1234567', true).ok, false);
  const shortest = handoffReasonState(' 12345678 ', true);
  assert.equal(shortest.ok, true);
  assert.equal(shortest.length, 8);
  assert.equal(handoffReasonState('x'.repeat(400), true).ok, true);
  assert.equal(handoffReasonState('x'.repeat(401), true).state, 'long');
  assert.equal(handoffReasonState('bad\u0000reason', true).state, 'control');

  const samples = ['', '   ', 'urgent', '1234567', '12345678', '  a real reason  ', 'x'.repeat(400), 'x'.repeat(401), 'bad\u0007reason'];
  for (const reason of samples) {
    assert.equal(
      handoffReasonState(reason, true).ok,
      validateHandoff({ ...base, to: 'meredith', reason }).ok,
      `required direct reason ${JSON.stringify(reason)}`
    );
    assert.equal(
      handoffReasonState(reason, false).ok,
      validateHandoff({ ...base, to: 'michael', reason }).ok,
      `optional reason ${JSON.stringify(reason)}`
    );
  }
});

test('shared data becomes short readable facts instead of a JSON wall', () => {
  const payload = {
    room: 'Main bedroom', width_mm: 3200, nested: { a: 1, b: 2 }, list: [1, 2, 3], missing: null,
    long: 'x'.repeat(100)
  };
  const summary = handoffPayloadFacts(payload, 4);
  assert.equal(summary.empty, false);
  assert.equal(summary.total, 6);
  assert.equal(summary.more, 2);
  assert.deepEqual(summary.facts, [
    { key: 'room', value: 'Main bedroom' },
    { key: 'width_mm', value: '3200' },
    { key: 'nested', value: '2 fields' },
    { key: 'list', value: '3 items' }
  ]);
  assert.equal(handoffCarries(payload), 'room: Main bedroom · width_mm: 3200 · nested: 2 fields · +3 more');
  assert.equal(handoffCarries({ long: 'x'.repeat(100) }, 4), `long: ${'x'.repeat(71)}…`);
  assert.equal(handoffCarries({}), 'No shared data');
  assert.equal(handoffCarries(['not', 'an', 'object']), 'No shared data');
  assert.equal(handoffPayloadFacts({}).empty, true);
});

test('each hop says who must act next and marks a missing task as blocked', () => {
  const queued = handoffHopState(makeHop({ to_agent: 'meredith' }), 'found');
  assert.equal(queued.status, 'queued');
  assert.equal(queued.statusLabel, 'Queued');
  assert.equal(queued.holder, 'meredith');
  assert.match(queued.nextStep, /Meredith must start this task/);
  assert.equal(queued.blockedReason, null);

  const accepted = handoffHopState(makeHop({ to_agent: 'meredith', status: 'accepted' }), 'found');
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.holder, 'meredith');
  assert.match(accepted.nextStep, /Meredith is working/);

  const completed = handoffHopState(makeHop({ to_agent: 'meredith', status: 'completed' }), 'found');
  assert.equal(completed.status, 'completed');
  assert.equal(completed.holder, null);
  assert.match(completed.nextStep, /No one is waiting/);

  const removed = handoffHopState(makeHop({ task_id: null }), 'none');
  assert.equal(removed.status, 'blocked');
  assert.equal(removed.statusLabel, 'Blocked');
  assert.equal(removed.holder, null);
  assert.match(removed.blockedReason ?? '', /receiving task was removed/);
  assert.match(removed.nextStep, /Send the handoff again/);

  const missing = handoffHopState(makeHop(), 'missing');
  assert.equal(missing.status, 'blocked');
  assert.match(missing.blockedReason ?? '', /not available/);

  const unavailable = handoffHopState(makeHop(), 'unavailable');
  assert.equal(unavailable.status, 'queued');

  const completedRemoved = handoffHopState(makeHop({ status: 'completed', task_id: null }), 'none');
  assert.equal(completedRemoved.status, 'completed');
  assert.match(completedRemoved.nextStep, /was removed/);

  const lookup = { tasks: { 'task-receive': { id: 'task-receive', title: 'Next task', status: 'queued', agent: 'michael' as const, due_at: null } } };
  assert.equal(handoffTaskLookup(makeHop(), lookup), 'found');
  assert.equal(handoffTaskLookup(makeHop(), { tasks: {} }), 'missing');
  assert.equal(handoffTaskLookup(makeHop(), { tasks: {}, unavailable: true }), 'unavailable');
  assert.equal(handoffTaskLookup(makeHop({ task_id: null }), { tasks: {}, unavailable: true }), 'none');
  assert.equal(handoffTaskLookup(makeHop()), 'found');
});

test('a chain becomes one route card with route, holder, next step and owner-only state', () => {
  const rows = [
    makeHop({ id: 'a', hop: 1, from_agent: 'pam', to_agent: 'michael', status: 'accepted', task_id: 'task-michael' }),
    makeHop({
      id: 'b', hop: 2, from_agent: 'michael', to_agent: 'meredith', status: 'queued', task_id: 'task-2',
      subject: 'Price the joinery', payload: { quote: 1200, note: 'Price the joinery' }
    })
  ];
  const state = handoffChainState(rows);
  assert.equal(state.chainId, 'chain-1');
  assert.equal(state.subject, 'Price the joinery');
  assert.deepEqual(state.route, ['pam', 'michael', 'meredith']);
  assert.equal(state.from, 'pam');
  assert.equal(state.to, 'meredith');
  assert.equal(state.hops, 2);
  assert.equal(state.status, 'queued');
  assert.equal(state.statusLabel, 'Queued');
  assert.equal(state.holder, 'meredith');
  assert.equal(state.waitingOn, 'Meredith');
  assert.match(state.nextStep, /Meredith must start/);
  assert.equal(state.carries, 'quote: 1200 · note: Price the joinery');
  assert.equal(state.open, true);
  assert.equal(state.direct, false);
  assert.equal(state.hasException, false);
  assert.equal(state.ownerOnly, false);
  assert.equal(state.finance, false);
  assert.equal(state.payloadKeys, 2);
  assert.equal(state.updatedAt, '2026-12-13T10:01:00Z');
  assert.throws(() => handoffChainState([]));

  const withTasks = handoffChainState(rows, { tasks: {
    'task-michael': { id: 'task-michael', title: 'Check plan', status: 'queued', agent: 'michael', due_at: null },
    'task-2': { id: 'task-2', title: 'Price joinery', status: 'queued', agent: 'meredith', due_at: null }
  } });
  assert.equal(withTasks.status, 'queued');
  const missingTask = handoffChainState(rows, { tasks: {} });
  assert.equal(missingTask.status, 'blocked');
  assert.equal(missingTask.waitingOn, 'Blocked');
  assert.match(missingTask.blockedReason ?? '', /not available/);
  const removedTask = handoffChainState([makeHop({ status: 'queued', task_id: null })]);
  assert.equal(removedTask.status, 'blocked');

  const direct = handoffChainState([makeHop({
    to_agent: 'meredith', exception_reason: 'Meredith owns the measured plan and the supplier quote.'
  })]);
  assert.equal(direct.direct, true);
  assert.equal(direct.hasException, true);

  const finance = handoffChainState([makeHop({ from_agent: 'michael', to_agent: 'oscar', sensitive: true, task_id: 'task-finance' })]);
  assert.equal(finance.ownerOnly, true);
  assert.equal(finance.finance, true);
  const sensitive = handoffChainState([makeHop({ sensitive: true })]);
  assert.equal(sensitive.ownerOnly, true);
  assert.equal(sensitive.finance, false);
  const finished = handoffChainState([makeHop({ status: 'completed' })]);
  assert.equal(finished.open, false);
  assert.equal(finished.waitingOn, 'Nobody');
  assert.match(finished.nextStep, /No one is waiting/);
});

test('outgoing handoffs are blocked while drafting, while one is open and at eight hops', () => {
  const running = handoffOutgoingState({ id: 'task-source', status: 'running', agent: 'pam' }, []);
  assert.equal(running.canSend, false);
  assert.match(running.reason ?? '', /draft/);

  const open = makeHop({ source_task_id: 'task-source', task_id: 'task-next', to_agent: 'meredith' });
  const blocked = handoffOutgoingState({ id: 'task-source', status: 'review', agent: 'meredith' }, [open]);
  assert.equal(blocked.canSend, false);
  assert.equal(blocked.openRecipient, 'meredith');
  assert.match(blocked.reason ?? '', /already has an open handoff with Meredith/);
  assert.equal(blocked.atHopLimit, false);

  const incomingOpen = handoffOutgoingState({ id: 'task-next', status: 'review', agent: 'meredith' }, [open]);
  assert.equal(incomingOpen.canSend, true);
  assert.equal(incomingOpen.reason, null);

  const eight = Array.from({ length: 8 }, (_, index) => makeHop({
    id: `hop-${index + 1}`, hop: index + 1, source_task_id: `t${index}`, task_id: `t${index + 1}`,
    from_agent: index % 2 === 0 ? 'pam' : 'michael', to_agent: index % 2 === 0 ? 'michael' : 'pam', status: 'completed'
  }));
  const full = handoffOutgoingState({ id: 't8', status: 'review', agent: 'pam' }, eight);
  assert.equal(full.canSend, false);
  assert.equal(full.atHopLimit, true);
  assert.match(full.reason ?? '', /8-hop limit/);
  const below = handoffOutgoingState({ id: 't8', status: 'review', agent: 'pam' }, eight.slice(0, 7));
  assert.equal(below.canSend, true);
});

test('hop times show the Europe/London clock all year', () => {
  assert.equal(handoffWhen('2026-12-13T10:01:00Z'), '13 Dec 2026, 10:01');
  assert.equal(handoffWhen('2026-07-01T09:05:00Z'), '1 Jul 2026, 10:05');
  assert.equal(handoffWhen(null), 'Time not recorded');
  assert.equal(handoffWhen('not a date'), 'Time not recorded');
});

test('task links open the right tasks on Today and skip the task on screen', () => {
  const row = makeHop({ source_task_id: 'source-1', task_id: 'receive-1' });
  assert.deepEqual(handoffTaskLinks(row), [
    { href: '/?task=receive-1#review', label: 'Open receiving task in Today', kind: 'receiving' },
    { href: '/?task=source-1#review', label: 'Open source task in Today', kind: 'source' }
  ]);
  assert.equal(handoffPrimaryAction(row)?.kind, 'receiving');
  assert.deepEqual(handoffTaskLinks(row, 'source-1'), [
    { href: '/?task=receive-1#review', label: 'Open receiving task in Today', kind: 'receiving' }
  ]);
  assert.deepEqual(handoffTaskLinks(row, 'receive-1'), [
    { href: '/?task=source-1#review', label: 'Open source task in Today', kind: 'source' }
  ]);
  const removed = makeHop({ source_task_id: 'source-1', task_id: null });
  assert.equal(handoffPrimaryAction(removed)?.kind, 'source');
  assert.equal(handoffPrimaryAction(makeHop({ source_task_id: null, task_id: null })), null);
});

test('figures filter chains by open, route through Michael and direct exceptions', () => {
  const through = [makeHop({ status: 'queued', from_agent: 'pam', to_agent: 'michael' })];
  const direct = [makeHop({ status: 'completed', from_agent: 'pam', to_agent: 'meredith', exception_reason: 'Meredith owns the measured plan and the supplier quote.' })];
  const fromMichael = [makeHop({ status: 'completed', from_agent: 'michael', to_agent: 'pam' })];
  for (const rows of [through, direct, fromMichael]) assert.equal(handoffFilterMatches(rows, 'all'), true);
  assert.equal(handoffFilterMatches(through, 'open'), true);
  assert.equal(handoffFilterMatches(direct, 'open'), false);
  assert.equal(handoffFilterMatches(through, 'through-michael'), true);
  assert.equal(handoffFilterMatches(fromMichael, 'through-michael'), false);
  assert.equal(handoffFilterMatches(direct, 'direct'), true);
  assert.equal(handoffFilterMatches(through, 'direct'), false);
});
