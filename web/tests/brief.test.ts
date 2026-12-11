import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  briefFocus, briefPayload, isLondonMonday, weekWindow, type WeeklyBrief
} from '../lib/brief.ts';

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

test('the email payload uses the same counts, money and focus as the page', () => {
  const window = weekWindow('2026-12-11');
  const brief: WeeklyBrief = {
    window,
    enquiries: 4,
    enquiriesWaiting: 2,
    waitingEnquiries: [],
    questionsWaiting: 3,
    questionsAnswered: 2,
    questionsEmailed: 2,
    followupsDue: 2,
    followupsContacted: 5,
    followupsAhead: 1,
    won: [{ id: 'won-1', name: 'Kitchen and snug', valuePence: 2_400_000, channel: 'repeat_client', lesson: null }],
    wonPence: 2_400_000,
    lost: [{ id: 'lost-1', name: 'Office refresh', valuePence: 1_500_000, channel: 'google', lesson: 'Our reply took four days.' }],
    lostPence: 1_500_000,
    openPence: 6_850_000,
    openLeads: 3,
    completed: 5,
    emailsSent: 7,
    liveCampaigns: 2,
    siteIdeas: 3,
    leadsAhead: [],
    focus: 'Answer 3 customer questions first. They are waiting on you.',
    feedConfigured: true,
    feedAvailable: true,
    unavailable: false
  };
  assert.deepEqual(briefPayload(brief), {
    enquiries: 4,
    questions: 3,
    followups: 2,
    won: 1,
    lost: 1,
    pipeline: '£68,500',
    focus: 'Answer 3 customer questions first. They are waiting on you.'
  });
});
