import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  briefFocus, briefFocusStep, briefPayload, briefSiteIdea, isLondonMonday, loadWeeklyBrief, weekWindow,
  type WeeklyBrief
} from '../lib/brief.ts';
import type { EnquirySummary } from '../lib/studio.ts';

function baseBrief(overrides: Partial<WeeklyBrief> = {}): WeeklyBrief {
  return {
    window: weekWindow('2026-12-11'),
    enquiries: 4,
    enquiriesWaiting: 2,
    waitingEnquiries: [],
    newEnquiries: [],
    questionsWaiting: 3,
    questionsAnswered: 2,
    questionsEmailed: 2,
    waitingQuestions: [],
    answeredQuestions: [],
    emailedQuestions: [],
    followupsDue: 2,
    followupsContacted: 5,
    followupsAhead: 1,
    dueFollowups: [],
    contactedFollowups: [],
    followupsAheadList: [],
    won: [{ id: 'won-1', name: 'Kitchen and snug', valuePence: 2_400_000, channel: 'repeat_client', lesson: null }],
    wonPence: 2_400_000,
    lost: [{ id: 'lost-1', name: 'Office refresh', valuePence: 1_500_000, channel: 'google', lesson: 'Our reply took four days.' }],
    lostPence: 1_500_000,
    openPence: 6_850_000,
    openLeads: 3,
    openLeadsList: [],
    completed: 5,
    completedTasks: [],
    emailsSent: 7,
    sentEmails: [],
    liveCampaigns: 2,
    liveCampaignsList: [],
    siteIdeas: 3,
    siteIdeasList: [],
    leadsAhead: [],
    focus: 'Answer 3 customer questions first. They are waiting on you.',
    feedConfigured: true,
    feedAvailable: true,
    unavailable: false,
    unavailableKeys: [],
    ...overrides
  };
}

test('the brief window starts on Monday and covers the last seven days and the week ahead', () => {
  const window = weekWindow('2026-12-11');
  assert.deepEqual(window, {
    from: '2026-12-05',
    to: '2026-12-11',
    weekStart: '2026-12-07',
    aheadTo: '2026-12-17',
    label: '5 – 11 December 2026'
  });
  assert.equal(isLondonMonday('2026-12-07'), true);
  assert.equal(isLondonMonday('2026-12-11'), false);
});

test('a cross-year brief reads both years in full', () => {
  const window = weekWindow('2027-01-01');
  assert.equal(window.from, '2026-12-26');
  assert.equal(window.weekStart, '2026-12-28');
  assert.equal(window.aheadTo, '2027-01-07');
  assert.equal(window.label, '26 December 2026 – 1 January 2027');
});

test('the focus puts waiting questions first, then follow-ups, new enquiries and lost work', () => {
  assert.equal(briefFocus({ questionsWaiting: 2, followupsDue: 3, enquiries: 4, lost: 1 }),
    'Answer 2 customer questions first. They are waiting on you.');
  assert.equal(briefFocus({ questionsWaiting: 1, followupsDue: 3, enquiries: 4, lost: 1 }),
    'Answer 1 customer question first. They are waiting on you.');
  assert.equal(briefFocus({ questionsWaiting: 0, followupsDue: 3, enquiries: 4, lost: 1 }),
    'Contact 3 customers today. A short message keeps them close.');
  assert.equal(briefFocus({ questionsWaiting: 0, followupsDue: 0, enquiries: 4, lost: 1 }),
    'Reply to 4 new enquiries. A fast reply wins work.');
  assert.equal(briefFocus({ questionsWaiting: 0, followupsDue: 0, enquiries: 0, lost: 2 }),
    'Read 2 lost leads and choose one change for the studio.');
  assert.equal(briefFocus({ questionsWaiting: 0, followupsDue: 0, enquiries: 0, lost: 0 }),
    'The studio is calm. Use the time to plan one marketing action.');
});

test('the focus card turns the first waiting item into one clear next step', () => {
  const question = {
    id: 'q-1', question: 'Do you charge for the first consultation?', public_question: null,
    asker_name: 'Alex Sample', asker_email: 'alex@example.com', source: 'website' as const,
    category: 'pricing' as const, status: 'waiting' as const, answer: null,
    created_at: '2026-12-09T10:00:00Z', answered_at: null, reply_status: 'not_sent' as const,
    reply_sent_at: null, updated_at: '2026-12-09T10:00:00Z'
  };
  const followup = {
    id: 'f-1', customer_name: 'Sam Sample', customer_email: 'sam@example.com', reason: 'check_in' as const,
    detail: 'A short check-in keeps the relationship warm.', due_on: '2026-12-11', status: 'open' as const,
    source: 'manual' as const, source_id: null, last_contact_on: null, snoozed_until: null, closed_on: null,
    message_status: 'none' as const, message_sent_at: null,
    created_at: '2026-12-11T09:00:00Z', updated_at: '2026-12-11T09:00:00Z'
  };
  const enquiry = {
    id: 'e-1', name: 'Mia Sample', reference: 'ENQ-026',
    received_at: '2026-12-11T09:00:00Z', waiting: true, pipeline_status: null
  };
  const questionStep = briefFocusStep(baseBrief({ waitingQuestions: [question], dueFollowups: [followup], waitingEnquiries: [enquiry] }));
  assert.equal(questionStep.kind, 'question');
  assert.equal(questionStep.id, 'q-1');
  assert.match(questionStep.label, /Alex Sample/);
  assert.match(questionStep.why, /waiting on an answer/);

  const followupStep = briefFocusStep(baseBrief({ dueFollowups: [followup], waitingEnquiries: [enquiry] }));
  assert.equal(followupStep.kind, 'followup');
  assert.equal(followupStep.label, 'Write to Sam Sample');
  assert.match(followupStep.why, /needs a word today/);

  const enquiryStep = briefFocusStep(baseBrief({ waitingEnquiries: [enquiry] }));
  assert.equal(enquiryStep.kind, 'enquiry');
  assert.equal(enquiryStep.href, '/enquiries?enquiry=e-1#enquiry-detail');

  const lostStep = briefFocusStep(baseBrief({}));
  assert.equal(lostStep.kind, 'lost');
  assert.equal(lostStep.href, '/growth#missed');

  const calmStep = briefFocusStep(baseBrief({ lost: [] }));
  assert.equal(calmStep.kind, 'calm');
  assert.equal(calmStep.href, '/growth#social-plan');
});

test('website ideas map known checks to readable titles and keep unknown checks visible', () => {
  const known = briefSiteIdea({
    code: 'seo_description', evidence: 'The homepage HTML has no populated meta description.',
    state: 'held', last_seen_at: '2026-12-10T08:00:00Z'
  });
  assert.equal(known.title, 'Add a homepage search description');
  assert.equal(known.category, 'SEO');
  assert.equal(known.action, 'Write a short description that tells prospective clients what Own. offers and where it works.');
  assert.equal(known.state, 'held');
  const unknown = briefSiteIdea({ code: 'new_check', evidence: 'Something new.', state: 'new', last_seen_at: null });
  assert.equal(unknown.title, 'new check');
  assert.equal(unknown.category, 'Website check');
  assert.equal(unknown.state, 'new');
});

test('the email payload uses the same counts, money and focus as the page', () => {
  assert.deepEqual(briefPayload(baseBrief()), {
    enquiries: 4,
    questions: 3,
    followups: 2,
    won: 1,
    lost: 1,
    pipeline: '£68,500',
    focus: 'Answer 3 customer questions first. They are waiting on you.'
  });
});

function compareValues(a: unknown, b: unknown) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const left = String(a);
  const right = String(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** A small in-memory stand-in for the Supabase query builder used by loadWeeklyBrief. */
function fakeDb(tables: Record<string, { rows?: Record<string, unknown>[]; error?: boolean }>) {
  const from = (table: string) => {
    const result = tables[table] ?? { rows: [] };
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    const orders: { col: string; ascending: boolean }[] = [];
    let max = Infinity;
    const builder = {
      select: () => builder,
      eq: (col: string, value: unknown) => { filters.push((row) => row[col] === value); return builder; },
      gte: (col: string, value: unknown) => {
        filters.push((row) => row[col] != null && compareValues(row[col], value) >= 0);
        return builder;
      },
      lte: (col: string, value: unknown) => {
        filters.push((row) => row[col] != null && compareValues(row[col], value) <= 0);
        return builder;
      },
      gt: (col: string, value: unknown) => {
        filters.push((row) => row[col] != null && compareValues(row[col], value) > 0);
        return builder;
      },
      in: (col: string, values: unknown[]) => { filters.push((row) => values.includes(row[col])); return builder; },
      order: (col: string, options?: { ascending?: boolean }) => {
        orders.push({ col, ascending: options?.ascending !== false });
        return builder;
      },
      limit: (value: number) => { max = value; return builder; },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        let value: unknown;
        if (result.error) value = { data: null, error: { message: `${table} failed` } };
        else {
          let rows = [...(result.rows ?? [])].filter((row) => filters.every((check) => check(row)));
          rows.sort((a, b) => {
            for (const order of orders) {
              const diff = compareValues(a[order.col], b[order.col]);
              if (diff !== 0) return order.ascending ? diff : -diff;
            }
            return 0;
          });
          rows = rows.slice(0, max);
          value = { data: rows, error: null };
        }
        return Promise.resolve(value).then(resolve, reject);
      }
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const questionRow = (overrides: Record<string, unknown>) => ({
  id: 'q-x', question: 'A question?', public_question: null, asker_name: 'Alex Sample',
  asker_email: 'alex@example.com', category: 'general', status: 'waiting', answer: null,
  answered_at: null, reply_status: 'not_sent', reply_sent_at: null,
  created_at: '2026-12-09T10:00:00Z', updated_at: '2026-12-09T10:00:00Z', ...overrides
});
const followupRow = (overrides: Record<string, unknown>) => ({
  id: 'f-x', customer_name: 'Sam Sample', customer_email: 'sam@example.com', reason: 'check_in',
  detail: 'A short check-in.', due_on: '2026-12-11', status: 'open', source: 'manual', source_id: null,
  last_contact_on: null, snoozed_until: null, closed_on: null, message_status: 'none', message_sent_at: null,
  created_at: '2026-12-08T09:00:00Z', updated_at: '2026-12-08T09:00:00Z', ...overrides
});

test('the brief loads exact records behind every count and keeps counts equal to their lists', async () => {
  const db = fakeDb({
    studio_questions: {
      rows: [
        questionRow({ id: 'q-wait-1', status: 'waiting', created_at: '2026-12-09T10:00:00Z' }),
        questionRow({ id: 'q-wait-2', status: 'waiting', created_at: '2026-12-10T11:30:00Z' }),
        questionRow({
          id: 'q-ans-1', status: 'answered', public_question: 'Do you work outside Nottingham?',
          answered_at: '2026-12-08T15:00:00Z', reply_status: 'sent', reply_sent_at: '2026-12-08T15:05:00Z'
        }),
        questionRow({
          id: 'q-ans-2', status: 'answered', public_question: 'Can I keep my sofa?',
          answered_at: '2026-12-09T09:00:00Z', reply_status: 'queued', reply_sent_at: null
        }),
        questionRow({
          id: 'q-old', status: 'answered', public_question: 'An old answer',
          answered_at: '2026-11-20T09:00:00Z', reply_status: 'sent', reply_sent_at: '2026-11-20T09:05:00Z'
        })
      ]
    },
    studio_followups: {
      rows: [
        followupRow({ id: 'f-1', due_on: '2026-12-09' }),
        followupRow({ id: 'f-2', due_on: '2026-12-11' }),
        followupRow({ id: 'f-ahead', customer_name: 'Jordan Sample', due_on: '2026-12-16' }),
        followupRow({ id: 'f-later', customer_name: 'Later Sample', due_on: '2026-12-25' }),
        followupRow({
          id: 'f-contacted', customer_name: 'Tom Sample', status: 'contacted',
          last_contact_on: '2026-12-08', message_status: 'sent', message_sent_at: '2026-12-08T11:00:00Z'
        }),
        followupRow({
          id: 'f-old', customer_name: 'Old Sample', status: 'contacted', last_contact_on: '2026-11-01'
        })
      ]
    },
    studio_enquiries: {
      rows: [
        { enquiry_id: 'e-1', status: 'quoted' },
        { enquiry_id: 'e-2', status: 'contacted' }
      ]
    },
    studio_opportunities: {
      rows: [
        { id: 'l-let', name: 'Holiday let styling', channel: 'instagram', stage: 'new', value_pence: 800_000,
          contact_name: 'Mia Sample', next_on: '2026-12-20', next_step: 'Ask for photos', lesson: null,
          outcome_on: null, updated_at: '2026-12-10T10:00:00Z' },
        { id: 'l-garden', name: 'Garden room', channel: 'website', stage: 'scoping', value_pence: 1_850_000,
          contact_name: 'Alex Sample', next_on: '2026-12-12', next_step: 'Send the fee proposal', lesson: null,
          outcome_on: null, updated_at: '2026-12-08T10:00:00Z' },
        { id: 'l-retail', name: 'Shop refit', channel: 'referral', stage: 'proposal', value_pence: 4_200_000,
          contact_name: 'Sam Sample', next_on: '2026-12-10', next_step: 'Call after the proposal', lesson: null,
          outcome_on: null, updated_at: '2026-12-09T10:00:00Z' },
        { id: 'l-won', name: 'Kitchen and snug', channel: 'repeat_client', stage: 'won', value_pence: 2_400_000,
          contact_name: 'Alex Sample', next_on: null, next_step: null, lesson: 'A check-in call worked.',
          outcome_on: '2026-12-08', updated_at: '2026-12-08T10:00:00Z' },
        { id: 'l-lost', name: 'Office refresh', channel: 'google', stage: 'lost', value_pence: 1_500_000,
          contact_name: 'Chris Sample', next_on: null, next_step: null, lesson: 'Our quote arrived late.',
          outcome_on: '2026-12-09', updated_at: '2026-12-09T10:00:00Z' },
        { id: 'l-old-lost', name: 'Old lost lead', channel: 'google', stage: 'lost', value_pence: 500_000,
          contact_name: null, next_on: null, next_step: null, lesson: null,
          outcome_on: '2026-11-20', updated_at: '2026-11-20T10:00:00Z' }
      ]
    },
    studio_campaigns: {
      rows: [
        { id: 'c-1', name: 'Winter room refresh', goal: 'Book three consultations', channel: 'instagram',
          status: 'live', starts_on: '2026-12-01', ends_on: '2026-12-20' },
        { id: 'c-2', name: 'Christmas open house', goal: 'Meet past clients', channel: 'event',
          status: 'live', starts_on: '2026-12-12', ends_on: '2026-12-18' },
        { id: 'c-3', name: 'New build outreach', goal: 'Meet two developers', channel: 'linkedin',
          status: 'planned', starts_on: '2027-01-05', ends_on: null }
      ]
    },
    studio_site_suggestions: {
      rows: [
        { code: 'seo_description', evidence: 'The homepage HTML has no populated meta description.',
          state: 'new', last_seen_at: '2026-12-10T08:00:00Z' },
        { code: 'security_nosniff', evidence: 'The public homepage response does not set X-Content-Type-Options to nosniff.',
          state: 'held', last_seen_at: '2026-12-09T08:00:00Z' },
        { code: 'seo_title', evidence: 'Hidden idea', state: 'dismissed', last_seen_at: '2026-12-01T08:00:00Z' }
      ]
    },
    studio_tasks: {
      rows: [
        { id: 't-1', title: 'Review the bedroom brief', agent: 'pam', lane: 'eDesign',
          status: 'done', closed_at: '2026-12-10T12:00:00Z' },
        { id: 't-2', title: 'Compare lighting samples', agent: 'meredith', lane: 'Home',
          status: 'done', closed_at: '2026-12-09T16:00:00Z' },
        { id: 't-old', title: 'An old task', agent: 'nick', lane: 'Studio',
          status: 'done', closed_at: '2026-11-20T16:00:00Z' },
        { id: 't-open', title: 'Still open', agent: 'pam', lane: 'eDesign',
          status: 'review', closed_at: null }
      ]
    },
    studio_outbox: {
      rows: [
        { id: 'm-2', task_id: 't-1', question_id: null, followup_id: null, quote_document_id: null,
          recipient: 'sam@example.com', subject: 'Your brief review', status: 'sent', sent_at: '2026-12-10T09:30:00Z' },
        { id: 'm-1', task_id: null, question_id: 'q-ans-1', followup_id: null, quote_document_id: null,
          recipient: 'alex@example.com', subject: 'Re: Do you work outside Nottingham?', status: 'sent',
          sent_at: '2026-12-08T15:05:00Z' },
        { id: 'm-attention', task_id: 't-open', question_id: null, followup_id: null, quote_document_id: null,
          recipient: 'x@example.com', subject: 'Needs attention', status: 'attention', sent_at: null },
        { id: 'm-old', task_id: 't-old', question_id: null, followup_id: null, quote_document_id: null,
          recipient: 'old@example.com', subject: 'Old email', status: 'sent', sent_at: '2026-11-20T09:00:00Z' }
      ]
    }
  });
  const feed: EnquirySummary[] = [
    { id: 'e-1', reference: 'ENQ-024', contact_name: 'Alex Sample', enquiry_type: 'Residential',
      status: 'New', received_at: '2026-12-08T10:00:00Z' },
    { id: 'e-2', reference: 'ENQ-025', contact_name: 'Sam Sample', enquiry_type: 'Commercial',
      status: 'New', received_at: '2026-12-10T10:00:00Z' },
    { id: 'e-3', reference: 'ENQ-026', contact_name: null, enquiry_type: 'Residential',
      status: 'New', received_at: '2026-12-11T09:00:00Z' },
    { id: 'e-old', reference: 'ENQ-001', contact_name: 'Old Enquiry', enquiry_type: 'Residential',
      status: 'New', received_at: '2026-11-20T09:00:00Z' }
  ];

  const brief = await loadWeeklyBrief(db, '2026-12-11', { feed, feedConfigured: true });
  assert.equal(brief.unavailable, false);
  assert.deepEqual(brief.unavailableKeys, []);

  assert.equal(brief.enquiries, 3);
  assert.equal(brief.enquiries, brief.newEnquiries.length);
  assert.deepEqual(brief.newEnquiries.map((row) => row.id), ['e-3', 'e-2', 'e-1']);
  assert.equal(brief.newEnquiries[0].name, 'Website enquiry');
  assert.equal(brief.newEnquiries[0].waiting, true);
  assert.equal(brief.newEnquiries[1].pipeline_status, 'Contacted');
  assert.equal(brief.newEnquiries[2].pipeline_status, 'Quoted');
  assert.equal(brief.newEnquiries[2].waiting, false);
  assert.equal(brief.enquiriesWaiting, 1);
  assert.deepEqual(brief.waitingEnquiries.map((row) => row.id), ['e-3']);

  assert.equal(brief.questionsWaiting, 2);
  assert.equal(brief.questionsWaiting, brief.waitingQuestions.length);
  assert.deepEqual(brief.waitingQuestions.map((row) => row.id), ['q-wait-1', 'q-wait-2']);
  assert.equal(brief.questionsAnswered, 2);
  assert.equal(brief.questionsAnswered, brief.answeredQuestions.length);
  assert.deepEqual(brief.answeredQuestions.map((row) => row.id), ['q-ans-2', 'q-ans-1']);
  assert.equal(brief.questionsEmailed, 1);
  assert.equal(brief.questionsEmailed, brief.emailedQuestions.length);
  assert.deepEqual(brief.emailedQuestions.map((row) => row.id), ['q-ans-1']);

  assert.equal(brief.followupsDue, 2);
  assert.equal(brief.followupsDue, brief.dueFollowups.length);
  assert.deepEqual(brief.dueFollowups.map((row) => row.id), ['f-1', 'f-2']);
  assert.equal(brief.followupsContacted, 1);
  assert.equal(brief.followupsContacted, brief.contactedFollowups.length);
  assert.equal(brief.contactedFollowups[0].id, 'f-contacted');
  assert.equal(brief.followupsAhead, 1);
  assert.equal(brief.followupsAhead, brief.followupsAheadList.length);
  assert.equal(brief.followupsAheadList[0].customer_name, 'Jordan Sample');

  assert.equal(brief.won.length, 1);
  assert.equal(brief.won[0].id, 'l-won');
  assert.equal(brief.wonPence, 2_400_000);
  assert.equal(brief.lost.length, 1);
  assert.equal(brief.lost[0].id, 'l-lost');
  assert.equal(brief.lostPence, 1_500_000);
  assert.equal(brief.openLeads, 3);
  assert.equal(brief.openLeads, brief.openLeadsList.length);
  assert.equal(brief.openPence, 6_850_000);
  assert.deepEqual(brief.openLeadsList.map((row) => row.id), ['l-retail', 'l-garden', 'l-let']);
  assert.equal(brief.leadsAhead.length, 2);
  assert.deepEqual(brief.leadsAhead.map((row) => row.id), ['l-retail', 'l-garden']);

  assert.equal(brief.liveCampaigns, 2);
  assert.equal(brief.liveCampaigns, brief.liveCampaignsList.length);
  assert.equal(brief.siteIdeas, 2);
  assert.equal(brief.siteIdeas, brief.siteIdeasList.length);
  assert.equal(brief.siteIdeasList[0].code, 'seo_description');
  assert.equal(brief.siteIdeasList[0].title, 'Add a homepage search description');
  assert.equal(brief.siteIdeasList[1].state, 'held');

  assert.equal(brief.completed, 2);
  assert.equal(brief.completed, brief.completedTasks.length);
  assert.equal(brief.completedTasks[0].id, 't-1');
  assert.equal(brief.completedTasks[0].agent_name, 'Ella Vator');
  assert.equal(brief.emailsSent, 2);
  assert.equal(brief.emailsSent, brief.sentEmails.length);
  assert.equal(brief.sentEmails[0].id, 'm-2');

  assert.equal(brief.focus, 'Answer 2 customer questions first. They are waiting on you.');
  assert.deepEqual(briefPayload(brief), {
    enquiries: 3,
    questions: 2,
    followups: 2,
    won: 1,
    lost: 1,
    pipeline: '£68,500',
    focus: 'Answer 2 customer questions first. They are waiting on you.'
  });
});

test('failed tables mark only their own records and a failed pipeline never marks every enquiry waiting', async () => {
  const db = fakeDb({
    studio_questions: { rows: [questionRow({ id: 'q-wait-1' })] },
    studio_opportunities: { error: true },
    studio_campaigns: { error: true }
  });
  const brief = await loadWeeklyBrief(db, '2026-12-11', { feedConfigured: false });
  assert.equal(brief.unavailable, true);
  assert.deepEqual([...brief.unavailableKeys].sort(), ['campaigns', 'opportunities']);
  assert.equal(brief.questionsWaiting, 1);
  assert.equal(brief.waitingQuestions.length, 1);
  assert.equal(brief.won.length, 0);
  assert.equal(brief.openLeads, 0);
  assert.equal(brief.liveCampaigns, 0);

  const feed: EnquirySummary[] = [
    { id: 'e-1', reference: 'ENQ-024', contact_name: 'Alex Sample', enquiry_type: 'Residential',
      status: 'New', received_at: '2026-12-08T10:00:00Z' }
  ];
  const pipelineFailed = await loadWeeklyBrief(fakeDb({ studio_enquiries: { error: true } }), '2026-12-11',
    { feed, feedConfigured: true });
  assert.ok(pipelineFailed.unavailableKeys.includes('pipeline'));
  assert.equal(pipelineFailed.newEnquiries.length, 1);
  assert.equal(pipelineFailed.newEnquiries[0].waiting, false);
  assert.equal(pipelineFailed.newEnquiries[0].pipeline_status, null);
  assert.equal(pipelineFailed.waitingEnquiries.length, 0);
  assert.equal(pipelineFailed.enquiriesWaiting, 0);
});

test('an unconfigured enquiry feed reports zero loaded enquiries without claiming a table failure', async () => {
  const brief = await loadWeeklyBrief(fakeDb({}), '2026-12-11', { feedConfigured: false });
  assert.equal(brief.feedConfigured, false);
  assert.equal(brief.feedAvailable, false);
  assert.equal(brief.unavailable, false);
  assert.deepEqual(brief.unavailableKeys, []);
  assert.equal(brief.enquiries, 0);
  assert.equal(brief.newEnquiries.length, 0);
  assert.equal(brief.focus, 'The studio is calm. Use the time to plan one marketing action.');
});
