import type { SupabaseClient } from '@supabase/supabase-js';
import {
  formatPounds, isOpenStage, londonToday, shiftDate,
  type GrowthChannel, type Opportunity, type OpportunityStage
} from './growth.ts';
import type { EnquirySummary } from './studio.ts';
import { readWaitingCounts } from './waiting.ts';

export interface BriefWindow {
  from: string;
  to: string;
  weekStart: string;
  aheadTo: string;
  label: string;
}

export interface BriefWin {
  id: string;
  name: string;
  valuePence: number;
  channel: GrowthChannel;
  lesson: string | null;
}

export interface BriefMiss {
  id: string;
  name: string;
  valuePence: number;
  channel: GrowthChannel;
  lesson: string | null;
}

export interface BriefLead {
  id: string;
  name: string;
  next_on: string | null;
  next_step: string | null;
  value_pence: number | null;
}

export interface BriefEnquiry {
  id: string;
  name: string;
  reference: string;
  received_at: string | null;
}

export interface WeeklyBrief {
  window: BriefWindow;
  enquiries: number;
  enquiriesWaiting: number;
  waitingEnquiries: BriefEnquiry[];
  questionsWaiting: number;
  questionsAnswered: number;
  questionsEmailed: number;
  followupsDue: number;
  followupsContacted: number;
  followupsAhead: number;
  won: BriefWin[];
  wonPence: number;
  lost: BriefMiss[];
  lostPence: number;
  openPence: number;
  openLeads: number;
  completed: number;
  emailsSent: number;
  liveCampaigns: number;
  siteIdeas: number;
  leadsAhead: BriefLead[];
  focus: string;
  feedConfigured: boolean;
  feedAvailable: boolean;
  unavailable: boolean;
}

const dayOnly = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', timeZone: 'Europe/London'
});
const dayMonth = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', timeZone: 'Europe/London'
});
const dayMonthYear = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London'
});

const asDate = (value: string) => new Date(`${value.slice(0, 10)}T12:00:00Z`);

function rangeLabel(from: string, to: string) {
  const start = asDate(from);
  const end = asDate(to);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  if (sameMonth) return `${dayOnly.format(start)} – ${dayMonthYear.format(end)}`;
  if (sameYear) return `${dayMonth.format(start)} – ${dayMonthYear.format(end)}`;
  return `${dayMonthYear.format(start)} – ${dayMonthYear.format(end)}`;
}

/** The last seven days, Monday of this week, and the next seven days. */
export function weekWindow(today = londonToday()): BriefWindow {
  const weekday = asDate(today).getUTCDay();
  const mondayOffset = (weekday + 6) % 7;
  const weekStart = shiftDate(today, -mondayOffset);
  return {
    from: shiftDate(today, -6),
    to: today,
    weekStart,
    aheadTo: shiftDate(today, 6),
    label: rangeLabel(shiftDate(today, -6), today)
  };
}

export const isLondonMonday = (today = londonToday()) => asDate(today).getUTCDay() === 1;

/** One limit and one stage list for the open pipeline, used by Today and the brief. */
export const pipelineLimit = 300;
export const openPipelineStages: OpportunityStage[] = ['new', 'scoping', 'proposal'];

/**
 * The week bounds both screens filter by. The start is the first second of a
 * London calendar day, so a clock change cannot move it by an hour.
 */
export function weekWindowIso(today = londonToday()) {
  const window = weekWindow(today);
  return { window, fromIso: `${window.from}T00:00:00Z` };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function briefFocus(counts: {
  questionsWaiting: number;
  followupsDue: number;
  enquiries: number;
  lost: number;
}) {
  if (counts.questionsWaiting > 0) {
    return `Answer ${plural(counts.questionsWaiting, 'customer question', 'customer questions')} first. They are waiting on you.`;
  }
  if (counts.followupsDue > 0) {
    return `Contact ${plural(counts.followupsDue, 'customer', 'customers')} today. A short message keeps them close.`;
  }
  if (counts.enquiries > 0) {
    return `Reply to ${plural(counts.enquiries, 'new enquiry', 'new enquiries')}. A fast reply wins work.`;
  }
  if (counts.lost > 0) {
    return `Read ${plural(counts.lost, 'lost lead', 'lost leads')} and choose one change for the studio.`;
  }
  return 'The studio is calm. Use the time to plan one marketing action.';
}

export interface BriefEmailPayload {
  enquiries: number;
  questions: number;
  followups: number;
  won: number;
  lost: number;
  pipeline: string;
  focus: string;
}

export function briefPayload(brief: WeeklyBrief): BriefEmailPayload {
  return {
    enquiries: brief.enquiries,
    questions: brief.questionsWaiting,
    followups: brief.followupsDue,
    won: brief.won.length,
    lost: brief.lost.length,
    pipeline: formatPounds(brief.openPence),
    focus: brief.focus
  };
}

const countOf = (value: number | null | undefined) => value ?? 0;

/**
 * Read the owner brief from the records that already exist. A failed feed
 * leaves the rest of the brief usable, and a failed table marks the brief
 * incomplete instead of throwing the page away.
 */
export async function loadWeeklyBrief(db: SupabaseClient, today = londonToday()): Promise<WeeklyBrief> {
  const { window, fromIso } = weekWindowIso(today);
  const feedConfigured = Boolean(process.env.OWN_SOURCE_DATABASE_URL?.trim());

  let feed: EnquirySummary[] = [];
  let feedAvailable = feedConfigured;
  if (feedConfigured) {
    try {
      const { getEnquiries } = await import('./enquiries');
      feed = await getEnquiries();
    } catch {
      feedAvailable = false;
    }
  }

  const [
    waitingCounts, questionsAnswered, questionsEmailed,
    followupsContacted, followupsAhead,
    pipeline, opportunities, campaigns, siteIdeas,
    completed, emailsSent
  ] = await Promise.all([
    readWaitingCounts(db),
    db.from('studio_questions').select('id', { count: 'exact', head: true })
      .eq('status', 'answered').gte('answered_at', fromIso),
    db.from('studio_questions').select('id', { count: 'exact', head: true })
      .eq('reply_status', 'sent').gte('reply_sent_at', fromIso),
    db.from('studio_followups').select('id', { count: 'exact', head: true })
      .eq('status', 'contacted').gte('last_contact_on', window.from),
    db.from('studio_followups').select('id', { count: 'exact', head: true })
      .eq('status', 'open').gt('due_on', today).lte('due_on', window.aheadTo),
    db.from('studio_enquiries').select('enquiry_id,status').limit(1000),
    db.from('studio_opportunities')
      .select('id,name,channel,stage,value_pence,next_on,next_step,lesson,outcome_on,updated_at')
      .in('stage', openPipelineStages)
      .order('updated_at', { ascending: false }).limit(pipelineLimit),
    db.from('studio_campaigns').select('id,status').eq('status', 'live').limit(100),
    db.from('studio_site_suggestions').select('code').in('state', ['new', 'held']).limit(200),
    db.from('studio_tasks').select('id', { count: 'exact', head: true })
      .eq('status', 'done').gte('closed_at', fromIso),
    db.from('studio_outbox').select('id', { count: 'exact', head: true })
      .eq('status', 'sent').gte('sent_at', fromIso)
  ]);

  const unavailable = [waitingCounts, questionsAnswered, questionsEmailed,
    followupsContacted, followupsAhead, pipeline, opportunities, campaigns, siteIdeas,
    completed, emailsSent].some((result) => Boolean(result.error));

  const pipelineIds = new Set((pipeline.data ?? []).map((row: { enquiry_id: string }) => row.enquiry_id));
  const windowEnquiries = feed.filter((row) => {
    const received = row.received_at?.slice(0, 10);
    return Boolean(received && received >= window.from && received <= window.to);
  });
  const waitingAll = windowEnquiries
    .filter((row) => !pipelineIds.has(row.id))
    .sort((a, b) => (b.received_at ?? '').localeCompare(a.received_at ?? ''));
  const waitingEnquiries = waitingAll.slice(0, 5).map((row) => ({
    id: row.id,
    name: (row.contact_name ?? '').trim() || 'Website enquiry',
    reference: row.reference,
    received_at: row.received_at
  }));

  const rows = (opportunities.data ?? []) as Opportunity[];
  const won = rows.filter((row) => row.stage === 'won' && row.outcome_on
    && row.outcome_on >= window.from && row.outcome_on <= window.to)
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? ''))
    .map((row) => ({
      id: row.id, name: row.name, valuePence: row.value_pence ?? 0,
      channel: row.channel, lesson: row.lesson
    }));
  const lost = rows.filter((row) => row.stage === 'lost' && row.outcome_on
    && row.outcome_on >= window.from && row.outcome_on <= window.to)
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? ''))
    .map((row) => ({
      id: row.id, name: row.name, valuePence: row.value_pence ?? 0,
      channel: row.channel, lesson: row.lesson
    }));
  const open = rows.filter((row) => isOpenStage(row.stage));
  const leadsAhead = open.filter((row) => row.next_on !== null && row.next_on <= window.aheadTo)
    .sort((a, b) => (a.next_on ?? '').localeCompare(b.next_on ?? ''))
    .slice(0, 6)
    .map((row) => ({
      id: row.id, name: row.name, next_on: row.next_on,
      next_step: row.next_step, value_pence: row.value_pence
    }));

  const waiting = waitingCounts.counts;
  const enquiries = windowEnquiries.length;
  const questionsWaitingCount = waiting.questions;
  const followupsDueCount = waiting.followups;
  const focus = briefFocus({
    questionsWaiting: questionsWaitingCount,
    followupsDue: followupsDueCount,
    enquiries: waitingAll.length,
    lost: lost.length
  });

  return {
    window,
    enquiries,
    enquiriesWaiting: waitingAll.length,
    waitingEnquiries,
    questionsWaiting: questionsWaitingCount,
    questionsAnswered: countOf(questionsAnswered.count),
    questionsEmailed: countOf(questionsEmailed.count),
    followupsDue: followupsDueCount,
    followupsContacted: countOf(followupsContacted.count),
    followupsAhead: countOf(followupsAhead.count),
    won,
    wonPence: won.reduce((sum, row) => sum + row.valuePence, 0),
    lost,
    lostPence: lost.reduce((sum, row) => sum + row.valuePence, 0),
    openPence: open.reduce((sum, row) => sum + (row.value_pence ?? 0), 0),
    openLeads: open.length,
    completed: countOf(completed.count),
    emailsSent: countOf(emailsSent.count),
    liveCampaigns: (campaigns.data ?? []).length,
    siteIdeas: (siteIdeas.data ?? []).length,
    leadsAhead,
    focus,
    feedConfigured,
    feedAvailable,
    unavailable
  };
}

/**
 * The Monday owner email. It queues one notice for this week. The existing
 * notification worker sends it, so there is no second sending path.
 */
export async function queueWeeklyBriefEmail(today = londonToday(), strict = false) {
  try {
    if (!isLondonMonday(today)) return false;
    const [{ systemClient }, { workerConfigured }] = await Promise.all([
      import('./supabase'),
      import('./config')
    ]);
    if (!workerConfigured()) return false;
    const db = systemClient();
    const brief = await loadWeeklyBrief(db, today);
    if (brief.unavailable) throw new Error('Weekly briefing reads unavailable');
    const { error } = await db.from('studio_notifications').insert({
      event_key: `brief:${brief.window.weekStart}`,
      kind: 'weekly_brief',
      payload: briefPayload(brief)
    });
    if (error && error.code !== '23505') throw new Error('Weekly briefing could not be queued');
    return !error;
  } catch (error) {
    if (strict) throw error;
    return false;
  }
}

export { rangeLabel };
