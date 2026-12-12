import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCustomerProfile, customerHref, customerMatch, demoCustomer,
  type CustomerInput, type CustomerProject
} from '../lib/customer.ts';
import type { Followup } from '../lib/followups.ts';
import type { Opportunity } from '../lib/growth.ts';
import type { StudioQuestion } from '../lib/questions.ts';
import type { EnquirySummary } from '../lib/studio.ts';

const enquiry = (over: Partial<EnquirySummary>): EnquirySummary => ({
  id: 'enquiry-alex', reference: 'ENQ-024', contact_name: 'Alex Sample', email: 'alex@example.com',
  enquiry_type: 'Residential', status: 'New', received_at: '2026-12-08T10:00:00Z', ...over
});

const project = (over: Partial<CustomerProject>): CustomerProject => ({
  id: 'project-alex', title: 'Garden Room Residence', project_type: 'Residential',
  client_name: 'Alex Sample', status: 'active', current_stage: 3,
  updated_at: '2026-12-10T10:00:00Z', ...over
});

const question = (over: Partial<StudioQuestion>): StudioQuestion => ({
  id: 'question-alex', question: 'Do you charge for the first consultation?',
  public_question: null, asker_name: 'Alex Sample', asker_email: 'alex@example.com', source: 'email',
  category: 'pricing', status: 'waiting', answer: null, answered_at: null,
  reply_status: 'not_sent', reply_sent_at: null,
  created_at: '2026-12-09T09:20:00Z', updated_at: '2026-12-09T09:20:00Z', ...over
});

const followup = (over: Partial<Followup>): Followup => ({
  id: 'followup-alex', customer_name: 'Alex Sample', customer_email: 'alex@example.com',
  reason: 'reply', detail: 'Asked about the first consultation fee.', due_on: '2026-12-09',
  status: 'open', source: 'manual', source_id: null, last_contact_on: null,
  snoozed_until: null, closed_on: null, message_status: 'none', message_sent_at: null,
  created_at: '2026-12-09T09:00:00Z', updated_at: '2026-12-09T09:00:00Z', ...over
});

const lead = (over: Partial<Opportunity>): Opportunity => ({
  id: 'lead-alex', name: 'Garden room, West Bridgford', channel: 'website', stage: 'scoping',
  value_pence: 1_850_000, contact_name: 'Alex Sample', source_note: 'Website enquiry',
  next_step: 'Send the fee proposal', next_on: '2026-12-12', last_contact_on: '2026-12-08',
  lesson: null, outcome_on: null, campaign_id: null, source_enquiry_id: 'enquiry-alex',
  created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-10T10:00:00Z', ...over
});

const base = (over: Partial<CustomerInput> = {}): CustomerInput => ({
  name: 'Alex Sample', email: 'alex@example.com',
  enquiries: [enquiry({}), enquiry({ id: 'enquiry-sam', contact_name: 'Sam Sample', email: 'sam@example.com' })],
  projects: [project({}), project({ id: 'project-sam', client_name: 'Sam Sample', title: 'Shop refit' })],
  questions: [question({}), question({
    id: 'question-sam', asker_name: 'Sam Sample', asker_email: 'sam@example.com', status: 'answered',
    answer: 'Yes.', public_question: 'Do you charge?', answered_at: '2026-12-08T10:00:00Z',
    reply_status: 'sent', reply_sent_at: '2026-12-08T10:00:00Z'
  })],
  followups: [followup({}), followup({
    id: 'followup-sam', customer_name: 'Sam Sample', customer_email: 'sam@example.com',
    status: 'contacted', last_contact_on: '2026-12-10'
  })],
  leads: [lead({}), lead({
    id: 'lead-sam', name: 'Shop refit, Derby', contact_name: 'Sam Sample', stage: 'won',
    value_pence: 4_200_000, outcome_on: '2026-12-04'
  })],
  ...over
});

test('a customer record matches by email first and by name for rows without an email', () => {
  assert.equal(customerMatch({ name: 'Alex Sample', email: 'ALEX@example.com' }, 'Alex Sample', 'alex@example.com'), true);
  assert.equal(customerMatch({ name: 'Alex Sample', email: null }, 'Alex Sample', 'someone@example.com'), true);
  assert.equal(customerMatch({ name: 'Alex Sample', email: null }, null, 'alex@example.com'), false);
  assert.equal(customerMatch({ name: 'Someone Else', email: null }, 'Alex Sample', 'alex@example.com'), false);
  assert.equal(customerMatch({ name: 'Alex Sample', email: null }, '', ''), false);
});

test('one customer page collects only that customer and puts the newest record first', () => {
  const profile = buildCustomerProfile(base(), '2026-12-11');
  assert.equal(profile.enquiries.length, 1);
  assert.equal(profile.projects.length, 1);
  assert.equal(profile.questions.length, 1);
  assert.equal(profile.followups.length, 1);
  assert.equal(profile.leads.length, 1);
  assert.equal(profile.name, 'Alex Sample');
  assert.equal(profile.email, 'alex@example.com');
  assert.deepEqual(profile.timeline.map((item) => item.kind),
    ['project', 'lead', 'follow-up', 'question', 'enquiry']);
  assert.equal(profile.timeline[0].title, 'Garden Room Residence');
});

test('the next action follows the customer-care order', () => {
  assert.equal(buildCustomerProfile(base(), '2026-12-11').nextStep?.label, 'Answer the question');

  const withoutQuestion = base({ questions: [] });
  assert.equal(buildCustomerProfile(withoutQuestion, '2026-12-11').nextStep?.label, 'Contact Alex');

  const withoutFollowup = base({ questions: [], followups: [] });
  assert.equal(buildCustomerProfile(withoutFollowup, '2026-12-11').nextStep?.label, 'Reply to the enquiry');

  const contactedEnquiry = base({
    questions: [], followups: [],
    enquiries: [enquiry({ status: 'Contacted' })]
  });
  assert.equal(buildCustomerProfile(contactedEnquiry, '2026-12-11').nextStep?.label, 'Send the fee proposal');

  const projectOnly = base({ questions: [], followups: [], leads: [], enquiries: [] });
  assert.equal(buildCustomerProfile(projectOnly, '2026-12-11').nextStep?.label, 'Open the project');
});

test('a customer page works from an email alone and says plainly when nothing is found', () => {
  const profile = buildCustomerProfile(base({ name: '', email: 'alex@example.com' }), '2026-12-11');
  assert.equal(profile.name, 'Alex Sample');
  assert.equal(profile.timeline.length, 5);

  const empty = buildCustomerProfile(base({ name: 'Nobody Here', email: '' }), '2026-12-11');
  assert.equal(empty.timeline.length, 0);
  assert.equal(empty.nextStep, null);
});

test('customer links keep both search values and encode spaces', () => {
  assert.equal(customerHref('Alex Sample', 'Alex@Example.com'),
    '/customers?name=Alex+Sample&email=alex%40example.com');
  assert.equal(customerHref('', ''), '/customers');
});

test('a customer conversation shows only that email and keeps messages in time order', () => {
  const profile = buildCustomerProfile(base({
    emails: [
      {
        id: 'mail-in', direction: 'in', email: 'Alex@Example.com', subject: 'Re: the quote',
        body: 'The scope looks right.', at: '2026-12-10T16:40:00Z', status: 'review',
        message_id: '<in@example.com>'
      },
      {
        id: 'mail-out', direction: 'out', email: 'alex@example.com', subject: 'Your quote',
        body: 'The quote is attached.', at: '2026-12-09T11:10:00Z', status: 'sent', delivery_status: 'delivered'
      },
      {
        id: 'mail-other', direction: 'in', email: 'sam@example.com', subject: 'Unrelated',
        body: 'Different customer.', at: '2026-12-11T09:00:00Z'
      }
    ]
  }), '2026-12-11');
  assert.deepEqual(profile.emails.map((message) => message.id), ['mail-out', 'mail-in']);
  assert.equal(profile.timeline[0].kind, 'email');
  assert.match(profile.timeline[0].title, /Email received/);
  assert.match(profile.timeline[0].detail, /Delivered|Received|From the client/);
  assert.equal(profile.timeline.filter((item) => item.kind === 'email').length, 2);
});

test('a name lookup still finds the customer email thread', () => {
  const profile = buildCustomerProfile(base({
    email: '',
    emails: [{
      id: 'mail-in', direction: 'in', email: 'alex@example.com', subject: 'Re: the quote',
      body: 'The scope looks right.', at: '2026-12-10T16:40:00Z'
    }]
  }), '2026-12-11');
  assert.equal(profile.email, 'alex@example.com');
  assert.equal(profile.emails.length, 1);
});

test('the preview customer uses the same builder and has a useful next action', () => {
  const profile = demoCustomer('Alex Sample');
  assert.equal(profile.name, 'Alex Sample');
  assert.ok(profile.timeline.length >= 4);
  assert.equal(profile.nextStep?.label, 'Answer the question');
  assert.equal(demoCustomer('Unknown Person').timeline.length, 0);
});
