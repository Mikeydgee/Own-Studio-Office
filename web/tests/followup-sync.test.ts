import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  automaticFollowupLimit, planAutomaticFollowups, refreshAutomaticFollowups, type EnquirySource,
  type EnquiryStatusRow, type CompletedProject, type FollowupSources
} from '../lib/followup-plan.ts';
import { followupSourceTag, type Followup } from '../lib/followups.ts';

const today = '2026-12-11';

const project = (id: string, over: Partial<CompletedProject> = {}): CompletedProject => ({
  id,
  title: 'Snug and study',
  client_name: 'Grace Sample',
  location: 'Highbury',
  completed_on: '2026-10-30',
  ...over
});

const enquiry = (id: string, over: Partial<EnquirySource> = {}): EnquirySource => ({
  id,
  contact_name: 'Nina Sample',
  enquiry_type: 'Residential',
  brief: 'Open up the kitchen and add a desk by the window.',
  received_at: `${today}T09:00:00Z`,
  ...over
});

const statusRow = (enquiryId: string, status: string, changedOn: string,
  extra: Partial<EnquiryStatusRow> = {}): EnquiryStatusRow => ({
  enquiry_id: enquiryId,
  status,
  status_changed_at: `${changedOn}T11:00:00Z`,
  ...extra
});

const sources = (over: Partial<FollowupSources> = {}): FollowupSources => ({
  projects: [],
  enquiries: [],
  pipeline: [],
  ...over
});

const existing = (over: Partial<Followup>): Followup => ({
  id: '60000000-0000-4000-8000-000000000001',
  customer_name: 'Sample customer',
  customer_email: null,
  reason: 'reply',
  detail: 'A note.',
  due_on: today,
  status: 'open',
  source: 'manual',
  source_id: null,
  last_contact_on: null,
  snoozed_until: null,
  closed_on: null,
  created_at: `${today}T09:00:00Z`,
  updated_at: `${today}T09:00:00Z`,
  ...over
});

test('a finished project makes one check-in six weeks after the finish date', () => {
  const plan = planAutomaticFollowups(sources({ projects: [project('p1')] }), [], today);
  assert.equal(plan.length, 2);
  const checkIn = plan.find((row) => row.reason === 'check_in')!;
  assert.equal(checkIn.source, 'project');
  assert.equal(checkIn.source_id, 'p1');
  assert.equal(checkIn.due_on, today);
  assert.equal(checkIn.customer_name, 'Grace Sample');
  assert.match(checkIn.detail, /was finished on 30 October/);
  assert.match(checkIn.detail, /Ask how it is settling in/);
});

test('the review ask comes two weeks after the check-in, not instead of it', () => {
  const plan = planAutomaticFollowups(sources({ projects: [project('p1')] }), [], today);
  const review = plan.find((row) => row.reason === 'referral')!;
  assert.equal(review.source, 'project');
  assert.equal(review.source_id, 'p1');
  assert.equal(review.due_on, '2026-12-25');
  assert.match(review.detail, /Only send this if the client seems happy/);
  assert.match(review.detail, /short review or a referral/);
});

test('a recent finish waits in the future, not in today’s list', () => {
  const plan = planAutomaticFollowups(sources({ projects: [project('p1', { completed_on: '2026-12-01' })] }), [], today);
  assert.equal(plan.length, 2);
  assert.deepEqual(plan.map((row) => row.due_on), ['2027-01-12', '2027-01-26']);
  assert.ok(plan.every((row) => row.due_on > today));
});

test('a fresh enquiry makes one reply for today', () => {
  const plan = planAutomaticFollowups(sources({ enquiries: [enquiry('e1')] }), [], today);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].source, 'enquiry');
  assert.equal(plan[0].reason, 'reply');
  assert.equal(plan[0].due_on, today);
  assert.equal(plan[0].customer_name, 'Nina Sample');
  assert.match(plan[0].detail, /New residential enquiry from Nina Sample/);
  assert.match(plan[0].detail, /Asked about: Open up the kitchen/);
});

test('an enquiry that already has a pipeline row makes no reply', () => {
  const rows = [
    statusRow('e1', 'new', today),
    statusRow('e2', 'contacted', today)
  ];
  const plan = planAutomaticFollowups(sources({ enquiries: [enquiry('e1'), enquiry('e2')], pipeline: rows }), [], today);
  assert.deepEqual(plan, []);
});

test('quiet nudges fire after three days on a brief and five on a quote', () => {
  const atThree = planAutomaticFollowups(sources({
    enquiries: [enquiry('e1', { contact_name: 'Ben Sample' })],
    pipeline: [statusRow('e1', 'brief_sent', '2026-12-08')]
  }), [], today);
  assert.equal(atThree.length, 1);
  assert.equal(atThree[0].reason, 'quiet');
  assert.equal(atThree[0].due_on, today);
  assert.match(atThree[0].detail, /The brief went out on 8 December/);
  assert.match(atThree[0].detail, /no reply for 3 days/);

  const tooSoon = planAutomaticFollowups(sources({
    enquiries: [enquiry('e1')],
    pipeline: [statusRow('e1', 'brief_sent', '2026-12-09')]
  }), [], today);
  assert.deepEqual(tooSoon, []);

  const atFive = planAutomaticFollowups(sources({
    enquiries: [enquiry('e2', { contact_name: 'Chloe Sample' })],
    pipeline: [statusRow('e2', 'quoted', '2026-12-06', { quote_pence: 2_400_000, quote_sent_on: '2026-12-06' })]
  }), [], today);
  assert.equal(atFive.length, 1);
  assert.equal(atFive[0].reason, 'quiet');
  assert.match(atFive[0].detail, /The £24,000 quote went out on 6 December/);
  assert.match(atFive[0].detail, /no reply for 5 days/);

  const quoteTooSoon = planAutomaticFollowups(sources({
    enquiries: [enquiry('e2')],
    pipeline: [statusRow('e2', 'quoted', '2026-12-07')]
  }), [], today);
  assert.deepEqual(quoteTooSoon, []);
});

test('the five-day quote nudge counts from the quote date, not the status change', () => {
  const plan = planAutomaticFollowups(sources({
    enquiries: [enquiry('e1', { contact_name: 'Chloe Sample' })],
    pipeline: [statusRow('e1', 'quoted', '2026-12-09', {
      quote_pence: 2_400_000, quote_sent_on: '2026-12-05'
    })]
  }), [], today);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].reason, 'quiet');
  assert.equal(plan[0].due_on, '2026-12-10');
  assert.match(plan[0].detail, /The £24,000 quote went out on 5 December/);
  assert.match(plan[0].detail, /no reply for 6 days/);
});

test('a valid quote date is used even when the status date is unreadable', () => {
  const plan = planAutomaticFollowups(sources({
    enquiries: [enquiry('e1')],
    pipeline: [{
      enquiry_id: 'e1', status: 'quoted', status_changed_at: 'not-a-date',
      quote_pence: 2_400_000, quote_sent_on: '2026-12-05'
    }]
  }), [], today);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].due_on, '2026-12-10');
  assert.match(plan[0].detail, /The £24,000 quote went out on 5 December/);
});

test('the quote nudge falls back to the status change date when no quote date is recorded', () => {
  const plan = planAutomaticFollowups(sources({
    enquiries: [enquiry('e1')],
    pipeline: [statusRow('e1', 'quoted', '2026-12-06', {
      quote_pence: 2_400_000, quote_sent_on: null
    })]
  }), [], today);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].due_on, today);
  assert.match(plan[0].detail, /The £24,000 quote went out on 6 December/);
  assert.match(plan[0].detail, /no reply for 5 days/);
});

test('won and lost enquiries make no nudge', () => {
  const plan = planAutomaticFollowups(sources({
    enquiries: [enquiry('e1'), enquiry('e2')],
    pipeline: [statusRow('e1', 'won', '2026-12-01'), statusRow('e2', 'lost', '2026-12-01')]
  }), [], today);
  assert.deepEqual(plan, []);
});

test('the same project and enquiry are never planned twice', () => {
  const input = sources({ projects: [project('p1')], enquiries: [enquiry('e1')] });
  const first = planAutomaticFollowups(input, [], today);
  assert.equal(first.length, 3);
  const saved = first.map((row, index) => existing({
    id: `60000000-0000-4000-8000-00000000010${index}`,
    customer_name: row.customer_name, reason: row.reason, detail: row.detail,
    due_on: row.due_on, source: row.source, source_id: row.source_id
  }));
  assert.deepEqual(planAutomaticFollowups(input, saved, today), []);
});

test('a closed automatic entry is not brought back', () => {
  const input = sources({ projects: [project('p1')] });
  const closedCheckIn = existing({
    status: 'closed', closed_on: '2026-12-10', source: 'project', source_id: 'p1', reason: 'check_in'
  });
  assert.deepEqual(planAutomaticFollowups(input, [closedCheckIn], today).map((row) => row.reason),
    ['referral']);
  const closedReview = existing({
    id: '60000000-0000-4000-8000-000000000099', status: 'closed', closed_on: '2026-12-10',
    source: 'project', source_id: 'p1', reason: 'referral'
  });
  assert.deepEqual(planAutomaticFollowups(input, [closedCheckIn, closedReview], today), []);
});

test('at most five automatic entries reach today, the rest move to upcoming days', () => {
  const projects = Array.from({ length: 7 }, (_, index) => project(`p${index + 1}`));
  const plan = planAutomaticFollowups(sources({ projects }), [], today);
  const due = plan.filter((row) => row.due_on === today);
  const checkIns = plan.filter((row) => row.reason === 'check_in');
  const reviews = plan.filter((row) => row.reason === 'referral');
  assert.equal(automaticFollowupLimit, 5);
  assert.equal(plan.length, 14);
  assert.equal(due.length, 5);
  assert.deepEqual(checkIns.filter((row) => row.due_on > today).map((row) => row.due_on),
    ['2026-12-12', '2026-12-13']);
  assert.equal(reviews.length, 7);
  assert.ok(reviews.every((row) => row.due_on === '2026-12-25'));
});

test('automatic entries already due today use part of the daily space', () => {
  const used = Array.from({ length: 3 }, (_, index) => existing({
    id: `60000000-0000-4000-8000-00000000020${index}`,
    source: 'enquiry', source_id: `used-${index + 1}`, reason: 'reply'
  }));
  const projects = Array.from({ length: 7 }, (_, index) => project(`p${index + 1}`));
  const plan = planAutomaticFollowups(sources({ projects }), used, today);
  const checkIns = plan.filter((row) => row.reason === 'check_in');
  assert.equal(checkIns.filter((row) => row.due_on === today).length, 2);
  assert.equal(checkIns.filter((row) => row.due_on > today).length, 5);
  assert.equal(plan.filter((row) => row.reason === 'referral').length, 7);
});

test('manual entries do not use the automatic daily space', () => {
  const manual = Array.from({ length: 5 }, (_, index) => existing({
    id: `60000000-0000-4000-8000-00000000030${index}`
  }));
  const projects = Array.from({ length: 7 }, (_, index) => project(`p${index + 1}`));
  const plan = planAutomaticFollowups(sources({ projects }), manual, today);
  assert.equal(plan.filter((row) => row.due_on === today).length, 5);
});

const quoteSources = (version: number, totalPence: number, validUntil: string) => sources({
  enquiries: [enquiry('e1', { contact_name: 'Nadia Hart' })],
  pipeline: [statusRow('e1', 'quoted', '2026-12-11', {
    quote_pence: 369_050, quote_sent_on: '2026-12-06',
    quote_version: version, quote_valid_until: validUntil, quote_total_pence: totalPence
  })]
});

const quietNudge = (detail: string, over: Partial<Followup> = {}): Followup => existing({
  id: '60000000-0000-4000-8000-000000000040', customer_name: 'Nadia Hart',
  reason: 'quiet', source: 'enquiry', source_id: 'e1', detail, ...over
});

test('a newer queued quote version refreshes the open nudge in place', () => {
  const old = quietNudge('The £1,731 quote (version 2, valid until 5 January) went out on 6 December. There has been no reply for 6 days. A short call may help.');
  const updates = refreshAutomaticFollowups(quoteSources(3, 258_000, '2027-01-11'), [old], '2026-12-12');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].id, old.id);
  assert.match(updates[0].detail, /The £2,580 quote/);
  assert.match(updates[0].detail, /version 3, valid until 11 January/);
  assert.equal(updates[0].due_on, '2026-12-11');
});

test('an unchanged open nudge is left alone', () => {
  const planned = planAutomaticFollowups(quoteSources(3, 258_000, '2027-01-11'), [], '2026-12-12')[0];
  const saved = quietNudge(planned.detail);
  assert.deepEqual(refreshAutomaticFollowups(quoteSources(3, 258_000, '2027-01-11'), [saved], '2026-12-12'), []);
});

test('completed, dismissed and snoozed nudges are never reopened or refreshed', () => {
  const old = 'The £1,731 quote (version 2, valid until 5 January) went out on 6 December. There has been no reply for 6 days. A short call may help.';
  for (const over of [
    { status: 'closed' as const, closed_on: '2026-12-10' },
    { status: 'contacted' as const, last_contact_on: '2026-12-10' },
    { status: 'snoozed' as const, snoozed_until: '2026-12-20' }
  ]) {
    assert.deepEqual(refreshAutomaticFollowups(quoteSources(3, 258_000, '2027-01-11'),
      [quietNudge(old, over)], '2026-12-12'), []);
  }
});

test('the source tag says in plain words why the entry exists', () => {
  assert.equal(followupSourceTag('project'), 'From a finished project');
  assert.equal(followupSourceTag('enquiry'), 'From a new enquiry');
  assert.equal(followupSourceTag('manual'), null);
});

test('a new reply takes priority over overdue project reminders within the daily limit', () => {
  const projects = Array.from({ length: 6 }, (_, i) => ({ ...project(String(i)), completed_on: '2026-10-01' }));
  const plan = planAutomaticFollowups(sources({ projects, enquiries: [enquiry('fresh')] }), [], today);
  assert.equal(plan[0].reason, 'reply');
  assert.equal(plan[0].due_on, today);
  assert.equal(plan.filter(item => item.due_on <= today).length, automaticFollowupLimit);
});
