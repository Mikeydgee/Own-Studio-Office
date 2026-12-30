import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  campaignFlags, campaignNextStep, campaignResults, campaignsEndingSoon, channelSummary,
  enquiryWatch, filterOpenOpportunities, formatPounds, growthAttention, growthDate, growthDueLabel,
  growthFigures, growthHref, growthLeadFilters, growthLeadFlags, growthLeadNextStep, growthMoneyPence,
  growthStageMoves, keepInTouch, londonToday, lostReview, lostTheme, missedOpportunities,
  nextOpportunities, parseGrowthLeadFilter, parseGrowthPanel, shiftDate, socialPlan, socialPostNextStep,
  type Campaign, type Opportunity, type PipelineWatchRow, type SocialPost
} from '../lib/growth.ts';
import type { EnquirySummary } from '../lib/studio.ts';
import { briefingLine, briefingReadsFailed, ownerBriefing, type BriefingCounts } from '../lib/briefing.ts';

const base = {
  contact_name: null, source_note: null, next_step: null, next_on: null,
  last_contact_on: null, lesson: null, outcome_on: null,
  created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z'
};

const lead = (over: Partial<Opportunity>): Opportunity => ({
  ...base, id: over.id ?? 'lead', name: 'Sample lead', channel: 'website', stage: 'new',
  value_pence: null, ...over
});

test('growth money and London dates stay exact', () => {
  assert.equal(growthMoneyPence('18500'), 1_850_000);
  assert.equal(growthMoneyPence('18500.50'), 1_850_050);
  assert.equal(growthMoneyPence(''), null);
  assert.equal(growthMoneyPence('-5'), undefined);
  assert.equal(growthMoneyPence('1,000'), undefined);
  assert.equal(formatPounds(1_850_000), '£18,500');
  assert.equal(formatPounds(null), 'Value to confirm');
  assert.equal(londonToday(new Date('2026-07-01T23:30:00Z')), '2026-07-02');
  assert.equal(shiftDate('2026-12-30', 3), '2027-01-02');
  assert.equal(growthDate('2026-12-12'), '12 Dec');
});

test('channel summary counts leads, possible value and won work', () => {
  const rows = [
    lead({ id: 'a', channel: 'instagram', stage: 'won', value_pence: 2_400_000, outcome_on: '2026-12-04' }),
    lead({ id: 'b', channel: 'instagram', stage: 'lost', value_pence: 900_000, outcome_on: '2026-11-20' }),
    lead({ id: 'c', channel: 'website', stage: 'proposal', value_pence: 1_850_000, next_on: '2026-12-10' }),
    lead({ id: 'd', channel: 'website', stage: 'won', value_pence: 800_000, outcome_on: '2026-10-01' })
  ];
  const summary = channelSummary(rows);
  assert.deepEqual(summary.map(({ channel, leads, openPence, wonPence, won, lost, winRate }) =>
    [channel, leads, openPence, wonPence, won, lost, winRate]),
    [['instagram', 2, 0, 2_400_000, 1, 1, 50], ['website', 2, 1_850_000, 800_000, 1, 0, 100]]);
});

test('growth figures separate possible work and this month’s wins', () => {
  const rows = [
    lead({ id: 'a', stage: 'proposal', value_pence: 1_850_000 }),
    lead({ id: 'b', stage: 'won', value_pence: 2_400_000, outcome_on: '2026-12-04' }),
    lead({ id: 'c', stage: 'won', value_pence: 900_000, outcome_on: '2026-11-04' }),
    lead({ id: 'd', stage: 'lost', outcome_on: '2026-12-02' })
  ];
  const campaigns: Campaign[] = [{
    id: 'c1', name: 'Winter refresh', goal: 'Book three consultations', channel: 'instagram', status: 'live',
    starts_on: '2026-12-01', ends_on: '2026-12-20', budget_pence: 60_000, notes: null,
    created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z'
  }, {
    id: 'c2', name: 'New build outreach', goal: 'Meet two developers', channel: 'linkedin', status: 'planned',
    starts_on: null, ends_on: null, budget_pence: null, notes: null,
    created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z'
  }];
  assert.deepEqual(growthFigures(rows, campaigns, '2026-12-11'), {
    openCount: 1, openPence: 1_850_000, wonMonthCount: 1, wonMonthPence: 2_400_000,
    lostMonthCount: 1, liveCampaigns: 1
  });
});

test('follow-up lists show overdue leads and quiet contacts first', () => {
  const rows = [
    lead({ id: 'a', next_on: '2026-12-10' }),
    lead({ id: 'b', next_on: '2026-12-19' }),
    lead({ id: 'c', next_on: '2027-01-10' }),
    lead({ id: 'd', stage: 'won', next_on: '2026-12-10' })
  ];
  assert.deepEqual(nextOpportunities(rows, '2026-12-11').map((row) => row.id), ['a']);
  const quiet = [
    lead({ id: 'old', last_contact_on: '2026-11-01' }),
    lead({ id: 'new', last_contact_on: '2026-12-10' }),
    lead({ id: 'none' })
  ];
  assert.deepEqual(keepInTouch(quiet, '2026-12-11').map((row) => row.id), ['none', 'old']);
  assert.deepEqual(missedOpportunities(rows).map((row) => row.id), []);
});

test('campaigns ending soon ignore planned work', () => {
  const campaign = (id: string, status: Campaign['status'], ends: string | null): Campaign => ({
    id, name: id, goal: 'Goal', channel: 'instagram', status,
    starts_on: null, ends_on: ends, budget_pence: null, notes: null,
    created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z'
  });
  assert.deepEqual(campaignsEndingSoon([
    campaign('live', 'live', '2026-12-20'), campaign('planned', 'planned', '2026-12-15'),
    campaign('late', 'live', '2027-02-01')
  ], '2026-12-11').map((row) => row.id), ['live']);
});

const campaign = (id: string, over: Partial<Campaign> = {}): Campaign => ({
  id, name: id, goal: 'Goal', channel: 'instagram', status: 'live',
  starts_on: null, ends_on: null, budget_pence: null, notes: null,
  created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z', ...over
});

test('campaign results count linked leads, won work and the cost for each lead', () => {
  const campaigns = [
    campaign('winter', { budget_pence: 300_000 }),
    campaign('new-build', { channel: 'linkedin', budget_pence: null })
  ];
  const rows = [
    lead({ id: 'a', campaign_id: 'winter', stage: 'proposal', value_pence: 1_000_000 }),
    lead({ id: 'b', campaign_id: 'winter', stage: 'won', value_pence: 2_000_000, outcome_on: '2026-12-01' }),
    lead({ id: 'c', campaign_id: 'winter', stage: 'lost', value_pence: 500_000, outcome_on: '2026-12-02' }),
    lead({ id: 'd', campaign_id: 'new-build', stage: 'new', value_pence: 800_000 })
  ];
  assert.deepEqual(campaignResults(rows, campaigns).map((result) => ({
    id: result.campaign.id, leads: result.leads, openPence: result.openPence,
    wonPence: result.wonPence, won: result.won, lost: result.lost, cost: result.costPerLeadPence
  })), [
    { id: 'winter', leads: 3, openPence: 1_000_000, wonPence: 2_000_000, won: 1, lost: 1, cost: 100_000 },
    { id: 'new-build', leads: 1, openPence: 800_000, wonPence: 0, won: 0, lost: 0, cost: null }
  ]);
});

test('a late quote is a speed problem, not a price problem', () => {
  assert.equal(lostTheme('Our quote arrived late.'), 'speed');
  const review = lostReview([
    lead({ id: 'late-quote', stage: 'lost', value_pence: 1_500_000, outcome_on: '2026-12-09',
      lesson: 'Our quote arrived late. They chose a local firm.' })
  ], '2026-12');
  assert.deepEqual(review.themes.map((theme) => [theme.theme, theme.label, theme.count]), [
    ['speed', 'Slow reply', 1]
  ]);
});

test('the monthly lost review groups lessons into plain reasons', () => {
  assert.equal(lostTheme('Our quote was too expensive.'), 'price');
  assert.equal(lostTheme('We replied too late.'), 'speed');
  assert.equal(lostTheme('No follow up was sent.'), 'contact');
  assert.equal(lostTheme('They wanted a different style.'), 'fit');
  assert.equal(lostTheme(null), 'other');
  const review = lostReview([
    lead({ id: 'a', stage: 'lost', value_pence: 1_000_000, outcome_on: '2026-12-02', lesson: 'Our quote was too expensive.' }),
    lead({ id: 'b', stage: 'lost', value_pence: 2_000_000, outcome_on: '2026-12-03', lesson: 'We replied too late.' }),
    lead({ id: 'c', stage: 'lost', value_pence: 500_000, outcome_on: '2026-11-20', lesson: 'No one followed up.' })
  ], '2026-12');
  assert.equal(review.count, 2);
  assert.equal(review.pence, 3_000_000);
  assert.deepEqual(review.themes.map((theme) => [theme.theme, theme.count, theme.lessons]), [
    ['speed', 1, ['We replied too late.']],
    ['price', 1, ['Our quote was too expensive.']]
  ]);
});

test('the social plan puts the next seven days first and keeps posted work', () => {
  const post = (id: string, planned_on: string, status: SocialPost['status']): SocialPost => ({
    id, channel: 'instagram', idea: `Post ${id}`, planned_on, status,
    campaign_id: null, result_note: null,
    created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z'
  });
  const plan = socialPlan([
    post('soon', '2026-12-12', 'planned'),
    post('past', '2026-12-10', 'idea'),
    post('later', '2026-12-30', 'planned'),
    post('posted', '2026-12-05', 'posted'),
    post('skipped', '2026-12-08', 'skipped')
  ], '2026-12-11');
  assert.deepEqual(plan.due.map((row) => row.id), ['past', 'soon']);
  assert.deepEqual(plan.later.map((row) => row.id), ['later']);
  assert.deepEqual(plan.posted.map((row) => row.id), ['posted']);
});

test('owner briefing names the next useful actions in plain English', () => {
  const counts: BriefingCounts = {
    reviewTasks: 2, reviewTitle: 'Review the bedroom brief', pendingDocuments: 1, pendingTemplates: 0,
    waitingQuestions: 0, dueFollowups: 0, openOpportunities: 3, openPipelinePence: 6_850_000, dueOpportunities: 1, liveCampaigns: 1,
    siteIdeas: 0, sentThisWeek: 4, completedThisWeek: 6
  };
  assert.deepEqual(ownerBriefing(counts).map((item) => item.key), ['review', 'approvals', 'growth']);
  assert.equal(ownerBriefing(counts)[0].detail, '2 pieces of work are ready. Start with “Review the bedroom brief”.');
  assert.equal(briefingLine(counts), 'You have 2 work decisions, 1 approval and 1 lead to follow up.');
  const withQuestions = { ...counts, waitingQuestions: 2 };
  assert.deepEqual(ownerBriefing(withQuestions).map((item) => item.key), ['review', 'approvals', 'questions', 'growth']);
  assert.equal(briefingLine(withQuestions), 'You have 2 work decisions, 1 approval, 2 customer questions to answer and 1 lead to follow up.');
  assert.deepEqual(ownerBriefing({ ...counts, reviewTasks: 0, pendingDocuments: 0, dueOpportunities: 0,
    liveCampaigns: 0, siteIdeas: 0 }).map((item) => item.key), ['clear']);
});

const quietBriefing: BriefingCounts = {
  reviewTasks: 0, reviewTitle: null, pendingDocuments: 0, pendingTemplates: 0,
  waitingQuestions: 0, dueFollowups: 0, openOpportunities: 0, openPipelinePence: 0,
  dueOpportunities: 0, liveCampaigns: 0, siteIdeas: 0, sentThisWeek: 0, completedThisWeek: 0
};

test('briefing shows campaign totals only when the card is about campaigns', () => {
  const running = { ...quietBriefing, liveCampaigns: 3 };
  assert.equal(ownerBriefing(running)[0].count, 3);
  assert.equal(briefingLine(running), 'You have 3 live campaigns.');
  const leads = { ...running, dueOpportunities: 2 };
  assert.equal(ownerBriefing(leads)[0].count, 2);
  assert.equal(briefingLine(leads), 'You have 2 leads to follow up.');
});

test('briefing avoids an all-clear when a website decision or internal question is waiting', () => {
  assert.equal(briefingLine({ ...quietBriefing, siteIdeas: 1 }), 'You have 1 website idea to review.');
  assert.equal(briefingLine(quietBriefing, 2), 'You have 2 task questions to answer.');
  assert.deepEqual(ownerBriefing(quietBriefing, 2), []);
  assert.match(ownerBriefing({ ...quietBriefing, pendingDocuments: 1 })[0].detail, /^1 document needs /);
});

test('a failed count or missing data cannot turn into an all-clear', () => {
  const waiting = { error: false };
  const leads = { error: null, data: [] };
  const total = { error: null, count: 0 };
  assert.equal(briefingReadsFailed(waiting, leads, total), false);
  assert.equal(briefingReadsFailed({ error: true }, leads, total), true);
  assert.equal(briefingReadsFailed(waiting, { error: null, data: null }, total), true);
  assert.equal(briefingReadsFailed(waiting, { ...leads, error: 'offline' }, total), true);
  assert.equal(briefingReadsFailed(waiting, leads, total, { error: null, count: null }), true);
  assert.equal(briefingReadsFailed(waiting, leads, { ...total, error: 'offline' }), true);
  const unavailable = { ...quietBriefing, unavailable: true };
  assert.deepEqual(ownerBriefing(unavailable), []);
  assert.match(briefingLine(unavailable), /unavailable/i);
});

test('the owner can reach both sign-off queues and due customers directly', () => {
  const items = ownerBriefing({ ...quietBriefing, pendingDocuments: 2, pendingTemplates: 1, dueFollowups: 4 });
  assert.deepEqual(items.map(({ count, href }) => [count, href]), [
    [2, '/knowledge'], [1, '/templates'], [4, '/follow-ups#due']
  ]);
});

test('a lead due line is plain and exact across overdue, today and future dates', () => {
  assert.equal(growthDueLabel(null, '2026-12-11'), 'No next date');
  assert.equal(growthDueLabel('2026-12-11', '2026-12-11'), 'Due today');
  assert.equal(growthDueLabel('2026-12-09', '2026-12-11'), 'Overdue by 2 days');
  assert.equal(growthDueLabel('2026-12-10', '2026-12-11'), 'Overdue by 1 day');
  assert.equal(growthDueLabel('2026-12-15', '2026-12-11'), 'Next 15 Dec');
});

test('lead flags name only missing fields and passed dates', () => {
  const today = '2026-12-11';
  const bare = lead({ id: 'bare' });
  assert.deepEqual(growthLeadFlags(bare, today).map((flag) => flag.code),
    ['no-next-step', 'no-next-date', 'stale-contact']);
  const overdue = lead({ id: 'late', next_step: 'Call back', next_on: '2026-12-09', last_contact_on: '2026-12-01' });
  assert.deepEqual(growthLeadFlags(overdue, today).map((flag) => [flag.code, flag.tone]), [['overdue', 'urgent']]);
  const dueToday = lead({ id: 'today', next_step: 'Call back', next_on: today, last_contact_on: '2026-12-10' });
  assert.deepEqual(growthLeadFlags(dueToday, today).map((flag) => flag.code), ['due-today']);
  const quiet = lead({ id: 'quiet', next_step: 'Call back', next_on: '2026-12-20', last_contact_on: '2026-11-20' });
  assert.deepEqual(growthLeadFlags(quiet, today).map((flag) => flag.code), ['stale-contact']);
  const fromEnquiry = lead({ id: 'web', next_step: 'Call', next_on: '2026-12-20', last_contact_on: '2026-12-10', source_enquiry_id: 'e1' });
  assert.deepEqual(growthLeadFlags(fromEnquiry, today).map((flag) => flag.code), ['from-enquiry']);
  const wonNoLesson = lead({ id: 'won', stage: 'won', outcome_on: '2026-12-04' });
  assert.deepEqual(growthLeadFlags(wonNoLesson, today).map((flag) => flag.code), ['lesson-missing']);
  const lostWithLesson = lead({ id: 'lost', stage: 'lost', lesson: 'Our quote arrived late.' });
  assert.deepEqual(growthLeadFlags(lostWithLesson, today), []);
  const unknownCampaign = lead({ id: 'camp', campaign_id: 'missing' });
  assert.ok(growthLeadFlags(unknownCampaign, today, [campaign('c1')]).some((flag) => flag.code === 'campaign-missing'));
  assert.equal(growthLeadFlags(unknownCampaign, today, []).some((flag) => flag.code === 'campaign-missing'), false);
});

test('each lead has one short next step', () => {
  assert.equal(growthLeadNextStep(lead({ stage: 'proposal' }), '2026-12-11').key, 'next-step');
  assert.equal(growthLeadNextStep(lead({ next_step: 'Call', next_on: '2026-12-09', last_contact_on: '2026-12-01' }), '2026-12-11').key, 'follow-up');
  assert.equal(growthLeadNextStep(lead({ next_step: 'Call', next_on: '2026-12-11', last_contact_on: '2026-12-01' }), '2026-12-11').key, 'follow-up');
  assert.equal(growthLeadNextStep(lead({ next_step: 'Call', next_on: null, last_contact_on: '2026-12-10' }), '2026-12-11').key, 'next-date');
  assert.equal(growthLeadNextStep(lead({ next_step: 'Call', next_on: '2026-12-20', last_contact_on: '2026-11-20' }), '2026-12-11').key, 'check-in');
  assert.equal(growthLeadNextStep(lead({ next_step: 'Call', next_on: '2026-12-20', last_contact_on: '2026-12-10' }), '2026-12-11').key, 'wait');
  assert.equal(growthLeadNextStep(lead({ stage: 'lost', lesson: null }), '2026-12-11').key, 'lesson');
  assert.equal(growthLeadNextStep(lead({ stage: 'won', lesson: 'Good referral.' }), '2026-12-11').key, 'wait');
});

test('stage moves advance a lead and reopen closed work', () => {
  assert.deepEqual(growthStageMoves(lead({ stage: 'new' })).map((move) => move.stage), ['scoping']);
  assert.deepEqual(growthStageMoves(lead({ stage: 'scoping' })).map((move) => move.stage), ['proposal']);
  assert.deepEqual(growthStageMoves(lead({ stage: 'proposal' })).map((move) => move.stage), ['won']);
  assert.deepEqual(growthStageMoves(lead({ stage: 'won' })).map((move) => move.stage), ['scoping']);
  assert.deepEqual(growthStageMoves(lead({ stage: 'lost' })).map((move) => move.stage), ['scoping']);
});

test('pipeline filters narrow open leads by attention and channel', () => {
  const today = '2026-12-11';
  const rows = [
    lead({ id: 'overdue', channel: 'instagram', next_step: 'Call', next_on: '2026-12-09', last_contact_on: '2026-12-01' }),
    lead({ id: 'due', channel: 'website', next_step: 'Send', next_on: '2026-12-14', last_contact_on: '2026-12-10' }),
    lead({ id: 'missing', channel: 'instagram', last_contact_on: '2026-12-10' }),
    lead({ id: 'stale', channel: 'website', next_step: 'Call', next_on: '2026-12-30', last_contact_on: '2026-11-01' }),
    lead({ id: 'won', channel: 'website', stage: 'won', next_on: '2026-12-09', last_contact_on: '2026-12-01' })
  ];
  assert.deepEqual(filterOpenOpportunities(rows, 'all', today).map((row) => row.id), ['overdue', 'due', 'missing', 'stale']);
  assert.deepEqual(filterOpenOpportunities(rows, 'due', today).map((row) => row.id), ['overdue', 'due']);
  assert.deepEqual(filterOpenOpportunities(rows, 'overdue', today).map((row) => row.id), ['overdue']);
  assert.deepEqual(filterOpenOpportunities(rows, 'no-next-step', today).map((row) => row.id), ['missing']);
  assert.deepEqual(filterOpenOpportunities(rows, 'stale', today).map((row) => row.id), ['stale']);
  assert.deepEqual(filterOpenOpportunities(rows, 'all', today, 'instagram').map((row) => row.id), ['overdue', 'missing']);
  assert.deepEqual(filterOpenOpportunities(rows, 'stale', today, 'instagram'), []);
  assert.equal(parseGrowthLeadFilter('overdue'), 'overdue');
  assert.equal(parseGrowthLeadFilter('nonsense'), 'all');
  assert.deepEqual(Object.keys(growthLeadFilters), ['all', 'due', 'overdue', 'no-next-step', 'stale']);
});

test('attention counts separate overdue, missing steps, stale contacts and lessons', () => {
  const today = '2026-12-11';
  const campaigns = [campaign('live-empty', { status: 'live' }), campaign('live-linked', { status: 'live' }), campaign('planned', { status: 'planned' })];
  const rows = [
    lead({ id: 'overdue', next_step: 'Call', next_on: '2026-12-10', last_contact_on: '2026-12-01' }),
    lead({ id: 'dueToday', next_step: 'Call', next_on: today, last_contact_on: '2026-12-01' }),
    lead({ id: 'missing', last_contact_on: '2026-11-01' }),
    lead({ id: 'won', stage: 'won', campaign_id: 'live-linked', outcome_on: '2026-12-02' }),
    lead({ id: 'lost', stage: 'lost', campaign_id: 'live-linked', outcome_on: '2026-12-03' })
  ];
  assert.deepEqual(growthAttention(rows, campaigns, today), {
    overdue: 1, dueToday: 1, noNextStep: 1, staleContacts: 1,
    missingLessons: 2, missingLessonsWon: 1, missingLessonsLost: 1,
    leadlessLive: 1, endingSoon: 0
  });
});

test('campaign flags and next steps say what is missing', () => {
  const today = '2026-12-11';
  const live = campaign('live', { status: 'live', budget_pence: 60_000 });
  const empty = campaignResults([lead({ id: 'other' })], [live])[0];
  assert.deepEqual(campaignFlags(live, empty, today).map((flag) => flag.code), ['leadless']);
  assert.match(campaignNextStep(live, empty, today).text, /Link a lead/);
  assert.deepEqual(campaignFlags(campaign('planned', { status: 'planned' }), empty, today).map((flag) => flag.code), ['planned', 'leadless']);
  assert.match(campaignNextStep(campaign('planned', { status: 'planned' }), empty, today).text, /Set the campaign live/);
  const ending = campaign('ending', { status: 'live', ends_on: '2026-12-18' });
  const linked = campaignResults([lead({ id: 'a', campaign_id: 'ending', stage: 'proposal', value_pence: 100 })], [ending])[0];
  assert.deepEqual(campaignFlags(ending, linked, today).map((flag) => flag.code), ['ending-soon']);
  assert.equal(campaignFlags(ending, linked, today)[0].label, 'Ends in 7 days');
  const ended = campaign('ended', { status: 'live', ends_on: '2026-12-01' });
  const endedLinked = campaignResults([lead({ id: 'a', campaign_id: 'ended', stage: 'proposal', value_pence: 100 })], [ended])[0];
  assert.deepEqual(campaignFlags(ended, endedLinked, today).map((flag) => flag.code), ['ended']);
  assert.match(campaignNextStep(ended, endedLinked, today).text, /end date has passed/);
  const done = campaign('done', { status: 'done' });
  const doneResult = campaignResults([lead({ id: 'a', campaign_id: 'done', stage: 'proposal', value_pence: 100 })], [done])[0];
  assert.deepEqual(campaignFlags(done, doneResult, today), []);
  assert.match(campaignNextStep(done, doneResult, today).text, /what happened/);
});

test('social posts say what to do next without inventing reach', () => {
  const post = (status: SocialPost['status'], planned_on: string, result_note: string | null = null): SocialPost => ({
    id: 'p', channel: 'instagram', idea: 'Post', planned_on, status, campaign_id: null, result_note,
    created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z'
  });
  assert.match(socialPostNextStep(post('planned', '2026-12-10'), '2026-12-11').text, /Was due/);
  assert.match(socialPostNextStep(post('planned', '2026-12-11'), '2026-12-11').text, /today/);
  assert.match(socialPostNextStep(post('planned', '2026-12-20'), '2026-12-11').text, /Planned for/);
  assert.match(socialPostNextStep(post('posted', '2026-12-01'), '2026-12-11').text, /Record what happened/);
  assert.match(socialPostNextStep(post('posted', '2026-12-01', 'Three enquiries'), '2026-12-11').text, /result is recorded/);
  assert.match(socialPostNextStep(post('skipped', '2026-12-01'), '2026-12-11').text, /Nothing more/);
});

test('growth URLs keep only whitelisted state', () => {
  assert.equal(growthHref(), '/growth');
  assert.equal(growthHref({ leads: 'all' }), '/growth');
  assert.equal(growthHref({ leads: 'overdue', channel: 'instagram', lead: 'l1', panel: 'lead' }),
    '/growth?leads=overdue&channel=instagram&lead=l1&panel=lead');
  assert.equal(growthHref({ notice: 'lead-moved', campaign: 'c1', panel: 'campaign' }),
    '/growth?notice=lead-moved&campaign=c1&panel=campaign');
  assert.equal(parseGrowthPanel('lead'), 'lead');
  assert.equal(parseGrowthPanel('drop-table'), null);
  assert.equal(parseGrowthPanel(undefined), null);
});

test('enquiry watch names replies and quotes in plain days', () => {
  const today = '2026-12-11';
  const enquiries = [
    { id: 'new', contact_name: 'New Person', reference: 'ENQ-1', received_at: '2026-12-08T10:00:00Z' },
    { id: 'fresh', contact_name: 'Fresh', reference: 'ENQ-2', received_at: '2026-12-10T10:00:00Z' },
    { id: 'quoted', contact_name: 'Quoted', reference: 'ENQ-3', received_at: '2026-11-20T10:00:00Z' },
    { id: 'won', contact_name: 'Won', reference: 'ENQ-4', received_at: '2026-11-01T10:00:00Z' }
  ] as unknown as EnquirySummary[];
  const pipeline: PipelineWatchRow[] = [
    { enquiry_id: 'quoted', status: 'quoted', status_changed_at: '2026-12-01T10:00:00Z', quote_pence: 1_500_000, quote_sent_on: '2026-12-01' },
    { enquiry_id: 'won', status: 'won', status_changed_at: '2026-12-02T10:00:00Z', quote_pence: null, quote_sent_on: null }
  ];
  assert.deepEqual(enquiryWatch(enquiries, pipeline, today).map((row) => [row.id, row.reason, row.days, row.quotePence]), [
    ['quoted', 'quote', 10, 1_500_000],
    ['new', 'reply', 3, null]
  ]);
});

test('the Growth page and dialogs keep URL state, clear errors and refresh', () => {
  const page = readFileSync(new URL('../app/growth/page.tsx', import.meta.url), 'utf8');
  const view = readFileSync(new URL('../app/growth/view.tsx', import.meta.url), 'utf8');
  const dialog = readFileSync(new URL('../app/growth/dialog-shell.tsx', import.meta.url), 'utf8');
  const actions = readFileSync(new URL('../app/growth/actions.ts', import.meta.url), 'utf8');
  assert.match(page, /parseGrowthPanel\(params\.panel\)/);
  assert.match(page, /parseGrowthLeadFilter\(params\.leads\)/);
  assert.match(page, /isGrowthChannel\(params\.channel\)/);
  assert.match(page, /errors\.pipeline|pipeline: Boolean\(pipeline\.error\)/);
  assert.match(dialog, /showModal\(\)/);
  assert.match(dialog, /aria-labelledby/);
  assert.match(view, /aria-haspopup="dialog"/);
  assert.match(view, /RefreshWorkspace/);
  assert.match(view, /role=\{error \? 'alert' : 'status'\}/);
  assert.match(view, /data-tone=\{flag\.tone\}/);
  assert.match(actions, /export async function moveLeadStage/);
  assert.match(actions, /export async function markLeadContacted/);
  assert.match(actions, /export async function markLeadLost/);
  assert.match(actions, /export async function setCampaignStatus/);
  assert.match(actions, /revalidatePath\('\/brief'\)/);
  assert.match(actions, /revalidatePath\('\/'\)/);
});
