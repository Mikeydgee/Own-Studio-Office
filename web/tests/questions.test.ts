import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  answeredThisMonth, categoriseQuestion, containsEmail, emailedThisMonth, groupAnswers, publicQuestionText,
  questionDate, questionReplySubject, questionReplyText, suggestAnswer, type KnowledgeNote, type StudioQuestion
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
});
