import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  projectBriefEmail, projectBriefProposal, projectBriefReview, type ProjectBriefProject
} from '../lib/project-brief-review.ts';
import type { Proposal } from '../lib/project.ts';

const project: ProjectBriefProject = {
  title: '30 Clumber court, the park estate',
  version: 1,
  signoff_status: null,
  client_name: 'Jordan Sample',
  source_brief: 'Brief text.',
  description: null,
  rooms: [],
  location: null,
  budget: null,
  budget_label: null,
  start_date: null,
  target_date: null,
  client_company: null,
  team: []
};
const complete: ProjectBriefProject = {
  ...project,
  description: 'Rework the kitchen and snug.',
  rooms: ['Kitchen', 'Snug'],
  location: 'The Park Estate',
  budget: '£45,000',
  budget_label: 'Fitted joinery only',
  start_date: '2027-01-11',
  target_date: '2027-03-19',
  team: ['Holly Daze']
};
const proposal: Proposal = {
  location: { value: '30 Clumber Court, The Park Estate', evidence: 'we live at 30 Clumber Court, The Park Estate' },
  rooms: { value: ['Kitchen', 'Snug'], evidence: 'we would like to rework the kitchen and snug' },
  budget: { value: ' £45,000 ', evidence: 'We have set a budget of £45,000' }
};

test('a brief review says what it found and what is still missing', () => {
  const state = projectBriefReview(project, proposal, 1);
  assert.equal(state.heading, 'Apply 3 details from the brief');
  assert.equal(state.lead, null);
  assert.deepEqual(state.found.map((fact) => [fact.label, fact.value]), [
    ['Rooms', 'Kitchen, Snug'], ['Location', '30 Clumber Court, The Park Estate'], ['Budget', '£45,000']
  ]);
  assert.deepEqual(state.missing.map((item) => item.label),
    ['About the project', 'Budget scope', 'Started', 'Target completion', 'Studio team']);
  assert.equal(state.canApply, true);
  assert.equal(state.canDismiss, true);
  assert.equal(state.canEmail, true);
  assert.equal(state.stale, false);
  assert.equal(state.signed, false);
  assert.equal(state.sourceBrief, 'Brief text.');
  assert.equal(state.clientName, 'Jordan Sample');
});

test('only entries with a usable value are offered to apply', () => {
  const dirty = {
    ...proposal,
    description: { value: '   ', evidence: '' },
    team: { value: ['Holly', 'Holly', ''], evidence: 'team' },
    site: { value: 'Ignored', evidence: '' }
  } as Proposal;
  const clean = projectBriefProposal(dirty);
  assert.deepEqual(Object.keys(clean).sort(), ['budget', 'location', 'rooms', 'team']);
  assert.deepEqual(clean.team?.value, ['Holly']);
  assert.equal(clean.budget?.value, '£45,000');
  assert.deepEqual(projectBriefProposal(null), {});
});

test('a changed project makes the earlier review stale', () => {
  const state = projectBriefReview({ ...project, version: 2 }, proposal, 1);
  assert.equal(state.heading, 'The project changed after this review');
  assert.equal(state.stale, true);
  assert.equal(state.canApply, false);
  assert.equal(state.canDismiss, true);
});

test('a signed-off project cannot take more details', () => {
  const state = projectBriefReview({ ...project, signoff_status: 'signed' }, proposal, 1);
  assert.equal(state.heading, 'This project is already signed off');
  assert.equal(state.signed, true);
  assert.equal(state.canApply, false);
  assert.equal(state.canDismiss, true);
});

test('a brief with no proposed details asks for each missing one, or closes when none are missing', () => {
  const empty = projectBriefReview(project, null, 1);
  assert.equal(empty.heading, 'The brief does not give 8 details');
  assert.equal(empty.found.length, 0);
  assert.equal(empty.canApply, false);
  assert.equal(empty.canEmail, true);

  const one = projectBriefReview({ ...complete, target_date: null }, null, 1);
  assert.equal(one.heading, 'The brief does not give 1 detail');
  assert.deepEqual(one.missing.map((item) => item.label), ['Target completion']);

  const done = projectBriefReview(complete, null, 1);
  assert.equal(done.heading, 'The brief covers every project detail');
  assert.equal(done.lead, 'Close this review.');
  assert.equal(done.missing.length, 0);
  assert.equal(done.canEmail, false);
  assert.equal(done.canApply, false);
});

test('a queued email pauses the close and email actions', () => {
  const state = projectBriefReview(project, proposal, 1, true);
  assert.equal(state.canApply, true);
  assert.equal(state.canDismiss, false);
  assert.equal(state.canEmail, false);
});

test('a reply review offers to apply the reply details and asks for the rest from the reply', () => {
  const replyProposal: Proposal = {
    budget: { value: '£35,000', evidence: 'the budget is £35,000' },
    start_date: { value: '2027-01-01', evidence: 'the project start date is 01/01/27' }
  };
  const state = projectBriefReview(project, replyProposal, 1, false, '  Hi John, the budget is £35,000.  ');
  assert.equal(state.heading, 'Apply 2 details from the reply');
  assert.equal(state.replyText, 'Hi John, the budget is £35,000.');
  assert.equal(state.sourceBrief, 'Brief text.');
  assert.equal(state.canApply, true);
  const email = projectBriefEmail(project, state.missing, 'reply');
  assert.ok(email);
  assert.equal(email.subject, 'A few details for 30 Clumber court, the park estate');
  assert.ok(email.body.includes('Thank you for your reply about 30 Clumber court, the park estate. Before I finish reviewing it, could you confirm:'));
  assert.ok(!email.body.includes('Thank you for the brief'));

  const blank = projectBriefReview(project, replyProposal, 1, false, '   ');
  assert.equal(blank.heading, 'Apply 2 details from the brief');
  assert.equal(blank.replyText, null);

  const empty = projectBriefReview(project, null, 1, false, 'Thanks.');
  assert.equal(empty.heading, 'The reply does not give 8 details');
  assert.equal(empty.replyText, 'Thanks.');
  assert.equal(empty.canApply, false);

  const finished = projectBriefReview(complete, null, 1, false, 'Thanks.');
  assert.equal(finished.heading, 'The reply covers every project detail');
  assert.equal(finished.lead, 'Close this review.');
});

test('the client email asks for each missing detail and is signed by John', () => {
  const state = projectBriefReview(project, proposal, 1);
  const email = projectBriefEmail(project, state.missing);
  assert.ok(email);
  assert.equal(email.subject, 'A few details for 30 Clumber court, the park estate');
  assert.match(email.body, /^Hi Jordan,\n\n/);
  for (const prompt of [
    'What are we designing, and what should the work achieve?',
    'What does the budget cover?',
    'What is the project start date?',
    'What is the target completion date?',
    'Who is on the studio team, and what are their roles?'
  ]) assert.ok(email.body.includes(`- ${prompt}`), prompt);
  assert.ok(email.body.includes('Once I have these details, I can move the brief forward.'));
  assert.ok(email.body.endsWith('Best wishes,\nJohn'));

  const single = projectBriefEmail({ ...project, client_name: null }, [state.missing[0]]);
  assert.ok(single);
  assert.match(single.body, /^Hi there,/);
  assert.ok(single.body.includes('Once I have this detail, I can move the brief forward.'));
  assert.equal(projectBriefEmail(project, []), null);
});
