import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  answeredThisMonth, categoriseQuestion, containsEmail, emailedThisMonth, groupAnswers, publicAnswerHref,
  publicQuestionText, questionCheck, questionDate, questionEmailPreview, questionReplySubject, questionReplyText,
  replyStateView, suggestAnswer, type KnowledgeNote, type StudioQuestion
} from '../lib/questions.ts';

const knowledge: KnowledgeNote[] = [
  { title: 'Fees and payment', body: 'The first consultation is paid. We confirm the fee in writing before the meeting.\n\nFurniture and building work are separate from the design fee.' },
  { title: 'Response times', body: 'We reply to new enquiries within two working days. An eDesign room takes two to three weeks.' }
];

test('questions are sorted into useful plain-English categories', () => {
  assert.equal(categoriseQuestion('Do you charge for the first consultation?'), 'pricing');
  assert.equal(categoriseQuestion('How long does an eDesign room take?'), 'timing');
  assert.equal(categoriseQuestion('Can you work with furniture we already own?'), 'services');
  assert.equal(categoriseQuestion('What is your cancellation policy?'), 'policies');
  assert.equal(categoriseQuestion('What happens after handover?'), 'aftercare');
});

test('drafts use approved studio text and past answers, never customer details', () => {
  const draft = suggestAnswer('Do you charge for the first consultation?', 'pricing', knowledge,
    [{ question: 'Can I pay in stages?', answer: 'Yes. The design fee is paid in stages.' }]);
  assert.equal(draft.matched, true);
  assert.ok(draft.text.includes('The first consultation is paid.'));
  assert.ok(draft.text.includes('paid in stages'));
  assert.deepEqual(draft.sources, ['a past answer', 'Fees and payment']);
  assert.ok(!draft.text.includes('@'));
  assert.ok(!draft.text.includes('Alex'));
});

test('an unrelated past answer is not reused just because it mentions the topic', () => {
  const draft = suggestAnswer('How long does an eDesign room take?', 'timing', knowledge, [
    { question: 'Do you take on small projects?', answer: 'Yes. A single room is welcome.' }
  ]);
  assert.ok(!draft.text.includes('single room'));
  assert.ok(draft.text.includes('eDesign room takes two to three weeks'));
});

test('a question with no approved source gets a careful holding draft', () => {
  const draft = suggestAnswer('Do you install garden lighting?', 'general', knowledge, []);
  assert.equal(draft.matched, false);
  assert.deepEqual(draft.sources, []);
  assert.ok(draft.text.includes('I will check the details'));
});

test('public question text removes email addresses', () => {
  assert.equal(publicQuestionText('Can you email me at alex@example.com?'), 'Can you email me at [email removed]?');
  assert.equal(containsEmail('alex@example.com'), true);
  assert.equal(containsEmail('No address here'), false);
});

test('question dates and Today counts read from London dates', () => {
  assert.equal(questionDate('2026-12-11T09:00:00Z', '2026-12-11'), 'Today');
  assert.equal(questionDate('2026-12-10T09:00:00Z', '2026-12-11'), 'Yesterday');
  assert.equal(questionDate('2026-12-08T09:00:00Z', '2026-12-11'), '3 days ago');
  const rows = [
    { status: 'answered', answered_at: '2026-12-02T10:00:00Z' },
    { status: 'answered', answered_at: '2026-11-02T10:00:00Z' },
    { status: 'waiting', answered_at: null }
  ] as unknown as StudioQuestion[];
  assert.equal(answeredThisMonth(rows, '2026-12-11'), 1);
});

const questionRow = (over: Partial<StudioQuestion> = {}): StudioQuestion => ({
  id: '50000000-0000-4000-8000-000000000001',
  question: 'Do you charge for the first consultation?',
  public_question: null,
  asker_name: 'Alex Sample',
  asker_email: 'alex@example.com',
  source: 'email',
  category: 'pricing',
  status: 'answered',
  answer: 'Yes. The first consultation is paid.',
  answered_at: '2026-12-11T09:00:00Z',
  reply_status: 'not_sent',
  reply_sent_at: null,
  created_at: '2026-12-09T09:20:00Z',
  updated_at: '2026-12-11T09:00:00Z',
  ...over
});

test('question replies name the recipient, the reply state and the email count', () => {
  assert.equal(questionReplySubject(questionRow()), 'Re: Do you charge for the first consultation?');
  assert.equal(questionReplyText(questionRow({ reply_status: 'queued' })),
    'The reply is in the approved email queue.');
  assert.equal(questionReplyText(questionRow({ reply_status: 'sent' })),
    'The reply was emailed to the customer.');
  assert.equal(questionReplyText(questionRow({ reply_status: 'attention' })),
    'The reply needs attention. Check the email queue before trying again.');
  assert.equal(questionReplyText(questionRow({ reply_status: 'not_sent' })),
    'The answer is public. The customer has not been emailed yet.');
  assert.equal(questionReplyText(questionRow({ asker_email: null, reply_status: 'no_email' })),
    'No email address was given. The answer can still be published.');
  assert.equal(emailedThisMonth([
    questionRow({ reply_status: 'sent', reply_sent_at: '2026-12-10T09:00:00Z' }),
    questionRow({ reply_status: 'sent', reply_sent_at: '2026-11-10T09:00:00Z' }),
    questionRow({ reply_status: 'queued', reply_sent_at: null })
  ], '2026-12-11'), 1);
});

test('public answers group in a stable category order', () => {
  const groups = groupAnswers([
    { id: '1', question: 'A', answer: 'B', category: 'pricing', answered_on: '2026-12-01' },
    { id: '2', question: 'C', answer: 'D', category: 'services', answered_on: '2026-12-02' }
  ]);
  assert.deepEqual(groups.map((group) => group.category), ['services', 'pricing']);
  assert.equal(publicAnswerHref('abc 123'), '/answers#answer-abc%20123');
});

test('suggested answers name their approved Knowledge sources and flag a gap', () => {
  const notes: KnowledgeNote[] = [
    { id: 'doc-fees', title: 'Fees and payment', kind: 'terms', revision: 2,
      body: 'The first consultation is paid. We confirm the fee in writing before the meeting.' },
    { id: 'doc-timing', title: 'Response times', kind: 'process', revision: 1,
      body: 'We reply to new enquiries within two working days.' }
  ];
  const draft = suggestAnswer('Do you charge for the first consultation?', 'pricing', notes, []);
  assert.equal(draft.matched, true);
  assert.equal(draft.knowledgeCovered, true);
  assert.deepEqual(draft.knowledgeSources, ['Fees and payment']);
  assert.equal(draft.pastSource, null);
  assert.equal(draft.evidence.length, 1);
  assert.equal(draft.evidence[0].kind, 'knowledge');
  assert.equal(draft.evidence[0].documentId, 'doc-fees');
  assert.ok(draft.evidence[0].meta?.includes('Version 2'));
  assert.ok(draft.evidence[0].detail.includes('first consultation is paid'));

  const gap = suggestAnswer('Do you install garden lighting?', 'general', notes, []);
  assert.equal(gap.matched, false);
  assert.equal(gap.knowledgeCovered, false);
  assert.deepEqual(gap.evidence, []);
  assert.equal(gap.sources.length, 0);
});

test('a past approved answer is shown as evidence and still counts as a Knowledge gap', () => {
  const draft = suggestAnswer('Can I pay in stages?', 'pricing', [],
    [{ question: 'Can I pay in stages?', answer: 'Yes. The design fee is paid in stages.' }]);
  assert.equal(draft.matched, true);
  assert.equal(draft.knowledgeCovered, false);
  assert.equal(draft.pastSource, 'Can I pay in stages?');
  assert.deepEqual(draft.sources, ['a past answer']);
  assert.equal(draft.evidence[0].kind, 'past_answer');
  assert.ok(draft.evidence[0].label.includes('Earlier approved answer'));
});

const waitingRow = (over: Partial<StudioQuestion> = {}) => questionRow({
  status: 'waiting', answer: null, answered_at: null, ...over
});

test('question check lists what a waiting question needs next and flags Knowledge gaps', () => {
  const gapDraft = suggestAnswer('Do you install garden lighting?', 'general', knowledge, []);
  const check = questionCheck(waitingRow({ question: 'Do you install garden lighting?' }), gapDraft);
  assert.equal(check.knowledgeGap, true);
  assert.equal(check.knowledgeUnavailable, false);
  assert.equal(check.privacyBlocked, false);
  assert.equal(check.hasEmail, true);
  assert.ok(check.needs.some((need) => need.key === 'wording' && need.tone === 'warn'));
  assert.ok(check.needs.some((need) => need.key === 'privacy' && need.tone === 'ok'));
  assert.ok(check.needs.some((need) => need.key === 'email' && need.tone === 'info'));
  assert.ok(check.needs.some((need) => need.key === 'knowledge' && need.tone === 'warn'));
  assert.ok(check.nextStep.includes('Iris'));

  const noEmail = questionCheck(waitingRow({ asker_email: null }), gapDraft);
  assert.equal(noEmail.hasEmail, false);
  assert.ok(noEmail.needs.some((need) => need.key === 'email' && need.label === 'Public answer only'));
  assert.ok(noEmail.nextStep.startsWith('Write the wording'));

  const down = questionCheck(waitingRow({ question: 'Do you install garden lighting?' }), gapDraft, { knowledgeUnavailable: true });
  assert.equal(down.knowledgeUnavailable, true);
  assert.equal(down.knowledgeGap, false);
  assert.ok(down.needs.some((need) => need.key === 'wording' && need.tone === 'warn'));
});

test('privacy check blocks public email addresses and notices a stripped address', () => {
  const row = waitingRow({ question: 'Can you reply to alex@example.com about timing?' });
  const gap = suggestAnswer('Can you reply about timing?', 'timing', [], []);
  const blocked = questionCheck(row, gap, { publicText: 'Can you reply to alex@example.com about timing?' });
  assert.equal(blocked.privacyBlocked, true);
  assert.equal(blocked.publicSafe, false);
  assert.ok(blocked.needs.some((need) => need.key === 'privacy' && need.tone === 'warn'));
  assert.ok(blocked.nextStep.includes('Remove the email address'));

  const stripped = questionCheck(row, gap, { publicText: publicQuestionText(row.question) });
  assert.equal(stripped.privacyBlocked, false);
  assert.equal(stripped.publicSafe, true);
  assert.equal(stripped.emailStripped, true);
  assert.equal(stripped.publicText, 'Can you reply to [email removed] about timing?');

  const draft = suggestAnswer('Do you charge for the first consultation?', 'pricing', knowledge, []);
  const matched = questionCheck(waitingRow(), draft, { publicText: 'Do you charge for the first consultation?' });
  assert.equal(matched.knowledgeGap, false);
  assert.ok(matched.nextStep.startsWith('Check the draft'));
});

test('the exact email preview matches what approval queues and blocks unsafe wording', () => {
  const ready = questionEmailPreview({
    question: waitingRow({ asker_email: ' Alex@Example.com ' }),
    publicQuestion: 'Do you charge for the first consultation?',
    answer: 'Yes. The first consultation is paid.', subject: ' Re: consultation fees ', send: true
  });
  assert.deepEqual(ready, {
    to: 'alex@example.com', subject: 'Re: consultation fees',
    body: 'Yes. The first consultation is paid.', ready: true, reason: null
  });

  const noAddress = questionEmailPreview({
    question: waitingRow({ asker_email: null }), publicQuestion: 'Do you charge?',
    answer: 'Yes.', subject: 'Re: fees', send: true
  });
  assert.equal(noAddress.to, null);
  assert.equal(noAddress.ready, false);
  assert.ok(noAddress.reason?.includes('No email address'));

  const turnedOff = questionEmailPreview({
    question: waitingRow(), publicQuestion: 'Do you charge?', answer: 'Yes.', subject: 'Re: fees', send: false
  });
  assert.equal(turnedOff.ready, false);
  assert.ok(turnedOff.reason?.includes('turned off'));

  const unsafe = questionEmailPreview({
    question: waitingRow(), publicQuestion: 'Email alex@example.com', answer: 'Yes.', subject: 'Re: fees', send: true
  });
  assert.equal(unsafe.ready, false);
  assert.ok(unsafe.reason?.includes('Remove the email address'));

  const noSubject = questionEmailPreview({
    question: waitingRow(), publicQuestion: 'Do you charge?', answer: 'Yes.', subject: '   ', send: true
  });
  assert.equal(noSubject.ready, false);
  assert.ok(noSubject.reason?.includes('subject'));
});

test('reply states follow the approved email queue and point to the right place', () => {
  const noEmail = replyStateView(questionRow({ asker_email: null, reply_status: 'no_email' }), '2026-12-11');
  assert.equal(noEmail.status, 'no_email');
  assert.equal(noEmail.href, null);

  const queued = replyStateView(questionRow({ reply_status: 'queued' }), '2026-12-11');
  assert.equal(queued.label, 'Email queued');
  assert.equal(queued.href, null);

  const sent = replyStateView(questionRow({ reply_status: 'sent', reply_sent_at: '2026-12-10T09:00:00Z' }), '2026-12-11');
  assert.equal(sent.label, 'Email sent');
  assert.ok(sent.detail.includes('Yesterday'));

  const attention = replyStateView(questionRow({ reply_status: 'attention' }), '2026-12-11');
  assert.equal(attention.label, 'Needs attention');
  assert.equal(attention.href, '/?filter=review#work-queue');
  assert.equal(replyStateView(questionRow({ reply_status: 'attention' }), '2026-12-11', true).href,
    '/preview?filter=review#work-queue');

  const notSent = replyStateView(questionRow({ reply_status: 'not_sent' }), '2026-12-11');
  assert.equal(notSent.label, 'Not emailed');
  assert.ok(notSent.nextStep.includes('public only'));
});

test('monthly question counts use Europe/London dates', () => {
  assert.equal(answeredThisMonth([
    questionRow({ answered_at: '2026-07-31T23:30:00Z' }),
    questionRow({ answered_at: '2026-07-15T10:00:00Z' })
  ], '2026-08-10'), 1);
  assert.equal(emailedThisMonth([
    questionRow({ reply_status: 'sent', reply_sent_at: '2026-07-31T23:30:00Z' })
  ], '2026-08-10'), 1);
});
