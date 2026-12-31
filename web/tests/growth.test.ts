import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  campaignResults, campaignsEndingSoon, channelSummary, formatPounds, growthDate, growthFigures,
  growthMoneyPence, keepInTouch, londonToday, lostReview, lostTheme, missedOpportunities,
  nextOpportunities, shiftDate, socialPlan,
  type Campaign, type Opportunity, type SocialPost
} from '../lib/growth.ts';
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
