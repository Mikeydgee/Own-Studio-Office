import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dueGroups, followupAutomaticNext, followupBuckets, followupContactedText, followupDraft, followupDueText,
  followupFigures, followupMessageText, followupNextStep, followupOrigin, followupQuoteLabel, followupRecordLink,
  followupSnoozeReturn, followupSnoozedText, followupStateOf, followupWhen, isFollowupId, isFollowupSnoozeDays,
  type Followup
} from '../lib/followups.ts';
import { writingContext, suggestedBody } from '../lib/followup-writing.ts';
import { isEmail } from '../lib/studio.ts';
import { briefingLine, ownerBriefing, type BriefingCounts } from '../lib/briefing.ts';

const row = (over: Partial<Followup>): Followup => ({
  id: over.id ?? '60000000-0000-4000-8000-000000000001',
  customer_name: 'Sample customer',
  customer_email: null,
  reason: 'reply',
  detail: 'Asked about the first consultation.',
  due_on: '2026-12-09',
  status: 'open',
  source: 'manual',
  source_id: null,
  last_contact_on: null,
  snoozed_until: null,
  closed_on: null,
  created_at: '2026-12-09T09:00:00Z',
  updated_at: '2026-12-09T09:00:00Z',
  ...over
});

test('follow-ups split into due, upcoming, contacted, snoozed and closed buckets', () => {
  const rows = [
    row({ id: 'due-late', due_on: '2026-12-05' }),
    row({ id: 'due-today', due_on: '2026-12-11' }),
    row({ id: 'future', due_on: '2026-12-18' }),
    row({ id: 'contacted', status: 'contacted', last_contact_on: '2026-12-10' }),
    row({ id: 'snoozed', status: 'snoozed', snoozed_until: '2026-12-20' }),
    row({ id: 'closed', status: 'closed', closed_on: '2026-12-02' })
  ];
  const buckets = followupBuckets(rows, '2026-12-11');
  assert.deepEqual(buckets.due.map((item) => item.id), ['due-late', 'due-today']);
  assert.deepEqual(buckets.upcoming.map((item) => item.id), ['future']);
  assert.deepEqual(buckets.contacted.map((item) => item.id), ['contacted']);
  assert.deepEqual(buckets.snoozed.map((item) => item.id), ['snoozed']);
  assert.deepEqual(buckets.closed.map((item) => item.id), ['closed']);
});

test('follow-up figures count each reason and the contacted and snoozed totals', () => {
  const rows = [
    row({ id: 'a', reason: 'reply' }),
    row({ id: 'b', reason: 'reply', due_on: '2026-12-10' }),
    row({ id: 'c', reason: 'check_in' }),
    row({ id: 'd', reason: 'quiet' }),
    row({ id: 'e', reason: 'quiet', due_on: '2026-12-19' }),
    row({ id: 'f', reason: 'reply', status: 'contacted', last_contact_on: '2026-12-10' }),
    row({ id: 'g', reason: 'reply', status: 'snoozed', snoozed_until: '2026-12-20' }),
    row({ id: 'h', reason: 'referral' })
  ];
  assert.deepEqual(followupFigures(rows, '2026-12-11'), {
    due: 5, reply: 2, checkIn: 1, quiet: 1, referral: 1, contacted: 1, snoozed: 1, upcoming: 1
  });
});

test('follow-up dates read in plain English', () => {
  assert.equal(followupDueText('2026-12-11', '2026-12-11'), 'Due today');
  assert.equal(followupDueText('2026-12-10', '2026-12-11'), '1 day overdue');
  assert.equal(followupDueText('2026-12-05', '2026-12-11'), '6 days overdue');
  assert.equal(followupDueText('2026-12-12', '2026-12-11'), 'Due tomorrow');
  assert.equal(followupDueText('2026-12-18', '2026-12-11'), 'Due in 7 days');
  assert.equal(followupContactedText('2026-12-10', '2026-12-11'), 'Contacted yesterday');
  assert.equal(followupContactedText('2026-12-08', '2026-12-11'), 'Contacted 3 days ago');
  assert.equal(followupSnoozedText('2026-12-12', '2026-12-11'), 'Back tomorrow');
  assert.equal(followupSnoozedText('2026-12-20', '2026-12-11'), 'Back in 9 days');
  assert.equal(followupWhen('2026-12-11T09:00:00Z', '2026-12-11'), 'Today');
});

test('due groups keep the reason order and explain why each person is listed', () => {
  const groups = dueGroups([
    row({ id: 'quiet', reason: 'quiet' }),
    row({ id: 'reply', reason: 'reply' }),
    row({ id: 'check', reason: 'check_in' }),
    row({ id: 'review', reason: 'referral' })
  ]);
  assert.deepEqual(groups.map((group) => group.reason), ['reply', 'check_in', 'quiet', 'referral']);
  assert.deepEqual(groups.map((group) => group.items.map((item) => item.id)), [['reply'], ['check'], ['quiet'], ['review']]);
  assert.equal(groups[0].why, 'They are waiting for your reply.');
  assert.equal(groups[1].why, 'A friendly check-in is due after a past job.');
  assert.equal(groups[2].why, 'They asked, then went quiet. A gentle nudge may help.');
  assert.equal(groups[3].why, 'A happy client may be ready to leave a review.');
});

test('review asks and message drafts use plain words', () => {
  const checkIn = followupDraft(row({ reason: 'check_in', customer_name: 'Grace Sample' }));
  assert.equal(checkIn.subject, 'A quick hello from Own.');
  assert.match(checkIn.body, /Hello Grace,/);
  assert.match(checkIn.body, /Own\. Interior Design/);
  assert.match(followupDraft(row({ reason: 'referral', customer_name: 'Grace Sample' })).body, /review/);
  assert.match(followupDraft(row({ reason: 'reply', customer_name: 'Nina Sample' })).body, /thank you for getting in touch/i);
  assert.equal(followupMessageText(row({ message_status: 'queued' })),
    'A message is in the approved email queue.');
  assert.equal(followupMessageText(row({ message_status: 'sent', message_sent_at: null })),
    'A message was emailed to the customer.');
  assert.equal(followupMessageText(row({ message_status: 'attention' })),
    'The message needs attention. Check the email queue before trying again.');
  assert.equal(followupMessageText(row({ message_status: 'none' })), null);
});

test('follow-up guards accept only real ids and the offered snooze lengths', () => {
  assert.equal(isFollowupId('60000000-0000-4000-8000-000000000001'), true);
  assert.equal(isFollowupId('sample-lead'), false);
  assert.equal(isFollowupId(''), false);
  assert.equal(isFollowupSnoozeDays(7), true);
  assert.equal(isFollowupSnoozeDays(14), true);
  assert.equal(isFollowupSnoozeDays(30), true);
  assert.equal(isFollowupSnoozeDays(0), false);
  assert.equal(isFollowupSnoozeDays(90), false);
});

test('the owner briefing names customers to follow up before growth work', () => {
  const counts: BriefingCounts = {
    reviewTasks: 1, reviewTitle: 'Review the bedroom brief', pendingDocuments: 0, pendingTemplates: 0,
    waitingQuestions: 2, dueFollowups: 5, openOpportunities: 3, openPipelinePence: 6_850_000,
    dueOpportunities: 2, liveCampaigns: 2, siteIdeas: 0, sentThisWeek: 4, completedThisWeek: 6
  };
  assert.deepEqual(ownerBriefing(counts).map((item) => item.key), ['review', 'questions', 'followups', 'growth']);
  assert.equal(ownerBriefing(counts)[2].detail,
    '5 customers are waiting on a word from you today. A short message keeps them close.');
  assert.equal(briefingLine(counts),
    'You have 1 work decision, 2 customer questions to answer, 5 customers to follow up and 2 leads to follow up.');
  assert.equal(ownerBriefing({ ...counts, dueFollowups: 0 }).some((item) => item.key === 'followups'), false);
});

test('follow-up states map to the section a card belongs in', () => {
  assert.equal(followupStateOf(row({ due_on: '2026-12-11' }), '2026-12-11'), 'due');
  assert.equal(followupStateOf(row({ due_on: '2026-12-10' }), '2026-12-11'), 'due');
  assert.equal(followupStateOf(row({ due_on: '2026-12-12' }), '2026-12-11'), 'upcoming');
  assert.equal(followupStateOf(row({ status: 'snoozed', snoozed_until: '2026-12-20' }), '2026-12-11'), 'snoozed');
  assert.equal(followupStateOf(row({ status: 'contacted', last_contact_on: '2026-12-10' }), '2026-12-11'), 'contacted');
  assert.equal(followupStateOf(row({ status: 'closed', closed_on: '2026-12-02' }), '2026-12-11'), 'closed');
});

test('automatic entries name their source and rule in plain words', () => {
  const checkIn = followupOrigin(row({ source: 'project', source_id: 'p1', reason: 'check_in' }));
  const review = followupOrigin(row({ source: 'project', source_id: 'p1', reason: 'referral' }));
  assert.equal(checkIn.automatic, true);
  assert.equal(checkIn.label, 'From a finished project · Six-week check-in');
  assert.match(checkIn.detail, /six weeks \(42 days\)/);
  assert.equal(review.label, 'From a finished project · Review ask (eight weeks)');
  assert.match(review.detail, /56 days \(eight weeks\)/);
  assert.match(review.detail, /separate entry from the six-week check-in/);

  const reply = followupOrigin(row({ source: 'enquiry', source_id: 'e1', reason: 'reply' }));
  assert.equal(reply.label, 'From a new enquiry · Waiting for a reply');
  assert.match(reply.detail, /Won and Lost enquiries never make one/);

  const quote = followupOrigin(row({
    source: 'enquiry', source_id: 'e1', reason: 'quiet',
    detail: 'The £24,000 quote (version 2, valid until 5 January) went out on 6 December. There has been no reply for 5 days. A short call may help.'
  }));
  assert.equal(quote.label, 'From a new enquiry · Quote follow-up');
  const brief = followupOrigin(row({
    source: 'enquiry', source_id: 'e1', reason: 'quiet',
    detail: 'The brief went out on 8 December. There has been no reply for 3 days. A short nudge may help.'
  }));
  assert.equal(brief.label, 'From a new enquiry · Brief follow-up');

  const manual = followupOrigin(row({ source: 'manual' }));
  assert.equal(manual.automatic, false);
  assert.equal(manual.label, 'Added manually');
  assert.match(manual.detail, /never change or remove manual entries/);
});

test('the named quote is shown as a short chip when a nudge is about a quote', () => {
  assert.equal(followupQuoteLabel('The £24,000 quote (version 2, valid until 5 January) went out on 6 December. There has been no reply for 5 days. A short call may help.'),
    '£24,000 quote · version 2 · valid until 5 January');
  assert.equal(followupQuoteLabel('The £1,731 quote went out on 6 December. There has been no reply for 5 days. A short call may help.'),
    '£1,731 quote');
  assert.equal(followupQuoteLabel('The quote went out on 6 December. There has been no reply for 5 days. A short call may help.'), 'Quote');
  assert.equal(followupQuoteLabel('The brief went out on 8 December. There has been no reply for 3 days. A short nudge may help.'), null);
  assert.equal(followupQuoteLabel('Asked about fees.'), null);
});

test('each state gives one next step and what happens automatically next', () => {
  const due = row({ reason: 'reply', due_on: '2026-12-11' });
  assert.equal(followupNextStep(due, 'due', '2026-12-11'), 'Reply personally today, or mark as contacted if you spoke by phone.');
  assert.equal(followupNextStep(row({ reason: 'check_in' }), 'due', '2026-12-11'),
    'Send a short check-in, or mark as contacted if you already spoke.');
  assert.equal(followupNextStep(row({ reason: 'quiet' }), 'due', '2026-12-11'),
    'Send a gentle nudge, or mark as contacted if you spoke.');
  assert.equal(followupNextStep(row({ reason: 'referral' }), 'due', '2026-12-11'),
    'Ask for a short review, or mark as contacted if you spoke.');
  assert.equal(followupNextStep(row({ due_on: '2026-12-18' }), 'upcoming', '2026-12-11'),
    'No action needed yet — due in 7 days. You can write early if you wish.');
  assert.equal(followupNextStep(row({ status: 'snoozed', snoozed_until: '2026-12-20' }), 'snoozed', '2026-12-11'),
    'Back in the due list on 20 Dec. Resume now if it cannot wait.');
  assert.equal(followupNextStep(row({ status: 'contacted', last_contact_on: '2026-12-10' }), 'contacted', '2026-12-11'),
    'No reply is needed automatically. Close the thread when you are done.');
  assert.equal(followupNextStep(row({ status: 'closed', closed_on: '2026-12-02' }), 'closed', '2026-12-11'),
    'Nothing to do. The thread is kept for your records.');

  assert.equal(followupAutomaticNext(due, 'due'), 'Stays in People waiting on you until you act. Nothing sends by itself.');
  assert.equal(followupAutomaticNext(row({ due_on: '2026-12-18' }), 'upcoming'), 'Moves to People waiting on you on 18 Dec.');
  assert.equal(followupAutomaticNext(row({ snoozed_until: '2026-12-20' }), 'snoozed'), 'Comes back to People waiting on you on 20 Dec.');
  assert.equal(followupAutomaticNext(row({ status: 'contacted' }), 'contacted'), 'Stays in Recently contacted. No more automatic messages are created.');
  assert.equal(followupAutomaticNext(row({ status: 'closed' }), 'closed'), 'Stays closed. Automatic entries never duplicate or reopen.');
});

test('snooze return dates and record links are accurate', () => {
  assert.equal(followupSnoozeReturn('2026-12-11', 7), '18 Dec');
  assert.equal(followupSnoozeReturn('2026-12-11', 14), '25 Dec');
  assert.equal(followupSnoozeReturn('2026-12-11', 30), '10 Jan');
  assert.deepEqual(followupRecordLink({ source: 'project', source_id: '70000000-0000-4000-8000-000000000001' }),
    { href: '/projects/70000000-0000-4000-8000-000000000001', label: 'Open the project' });
  assert.deepEqual(followupRecordLink({ source: 'enquiry', source_id: '80000000-0000-4000-8000-000000000001' }, true),
    { href: '/preview?view=enquiries', label: 'Open the enquiry' });
  assert.equal(followupRecordLink({ source: 'manual', source_id: null }), null);
});

test('AI sees only the reason and filtered note and cannot replace the greeting or signature', () => {
  const item = { ...row({}), detail: 'Kitchen plan a@example.com https://example.com' };
  assert.deepEqual(JSON.parse(writingContext(item)), { reason: item.reason, note: 'Kitchen plan [omitted] [omitted]' });
  const template = followupDraft(item).body;
  const body = suggestedBody(template, 'How is the kitchen working for you?');
  assert.ok(body?.startsWith('Hello Sample,'));
  assert.ok(body?.includes('With best wishes,'));
  assert.ok(body?.endsWith(template.slice(template.lastIndexOf('\n\n'))));
  for (const bad of ['', 'www.example.com', 'foo@example.com', 'Hi\nBcc: somebody', '<script>', 'a'.repeat(801)])
    assert.equal(suggestedBody(template, bad), null);
});

test('a single recipient cannot add mail headers or extra addresses', () => {
  assert.equal(isEmail('hello+design@example.co.uk'), true);
  for (const bad of ['a@example.com?bcc=other', 'a,b@example.com', 'a\u0000@example.com'])
    assert.equal(isEmail(bad), false);
});
