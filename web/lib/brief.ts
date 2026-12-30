import type { SupabaseClient } from '@supabase/supabase-js';
import { enquiryStatuses } from './enquiry-pipeline.ts';
import {
  formatPounds, isOpenStage, londonToday, shiftDate,
  type GrowthChannel, type Opportunity, type OpportunityStage
} from './growth.ts';
import {
  isQuestionCategory, isQuestionSource, questionReplyStatuses,
  type QuestionReplyStatus, type StudioQuestion
} from './questions.ts';
import { siteChecks } from './site-suggestions.ts';
import { team, type EnquirySummary } from './studio.ts';
import type { Followup, FollowupMessageStatus } from './followups.ts';
import { emptyWaiting, readWaitingCounts } from './waiting.ts';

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

export interface BriefOpenLead {
  id: string;
  name: string;
  stage: OpportunityStage;
  channel: GrowthChannel;
  valuePence: number | null;
  next_on: string | null;
  next_step: string | null;
  lesson: string | null;
}

export interface BriefEnquiry {
  id: string;
  name: string;
  reference: string;
  received_at: string | null;
  waiting: boolean;
  pipeline_status: string | null;
}

export type BriefQuestion = StudioQuestion & {
  reply_status: QuestionReplyStatus;
  reply_sent_at: string | null;
};

export interface BriefSiteIdea {
  code: string;
  title: string;
  category: string;
  action: string;
  evidence: string;
  state: 'new' | 'held';
  last_seen_at: string | null;
}

export interface BriefCampaign {
  id: string;
  name: string;
  goal: string;
  channel: GrowthChannel;
  starts_on: string | null;
  ends_on: string | null;
}

export interface BriefCompletedTask {
  id: string;
  title: string;
  agent: string;
  agent_name: string;
  lane: string;
  closed_at: string | null;
}

export interface BriefSentMail {
  id: string;
  recipient: string;
  subject: string;
  sent_at: string | null;
  task_id: string | null;
  question_id: string | null;
  followup_id: string | null;
  quote_document_id: string | null;
}

export type BriefDataKey =
  | 'questionsWaiting' | 'questionsAnswered' | 'questionsEmailed'
  | 'followupsDue' | 'followupsContacted' | 'followupsAhead'
  | 'pipeline' | 'opportunities' | 'campaigns' | 'siteIdeas'
  | 'completed' | 'emailsSent';

export interface WeeklyBrief {
  window: BriefWindow;
  enquiries: number;
  enquiriesWaiting: number;
  waitingEnquiries: BriefEnquiry[];
  newEnquiries: BriefEnquiry[];
  questionsWaiting: number;
  questionsAnswered: number;
  questionsEmailed: number;
  waitingQuestions: BriefQuestion[];
  answeredQuestions: BriefQuestion[];
  emailedQuestions: BriefQuestion[];
  followupsDue: number;
  followupsContacted: number;
  followupsAhead: number;
  dueFollowups: Followup[];
  contactedFollowups: Followup[];
  followupsAheadList: Followup[];
  won: BriefWin[];
  wonPence: number;
  lost: BriefMiss[];
  lostPence: number;
  openPence: number;
  openLeads: number;
  openLeadsList: BriefOpenLead[];
  completed: number;
  completedTasks: BriefCompletedTask[];
  emailsSent: number;
  sentEmails: BriefSentMail[];
  liveCampaigns: number;
  liveCampaignsList: BriefCampaign[];
  siteIdeas: number;
  siteIdeasList: BriefSiteIdea[];
  leadsAhead: BriefLead[];
  focus: string;
  feedConfigured: boolean;
  feedAvailable: boolean;
  unavailable: boolean;
  unavailableKeys: BriefDataKey[];
}

export interface BriefLoadOptions {
  feed?: EnquirySummary[];
  feedConfigured?: boolean;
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

export type BriefFocusStep =
  | { kind: 'question'; id: string; label: string; why: string }
  | { kind: 'followup'; id: string; label: string; why: string }
  | { kind: 'enquiry'; id: string; label: string; why: string; href: string }
  | { kind: 'lost'; id: string; label: string; why: string; href: string }
  | { kind: 'calm'; id: null; label: string; why: string; href: string };

/** The focus line turned into one card: what needs you, why, and the one next step. */
export function briefFocusStep(brief: Pick<WeeklyBrief, 'waitingQuestions' | 'dueFollowups' | 'waitingEnquiries' | 'lost'>): BriefFocusStep {
  const question = brief.waitingQuestions[0];
  if (question) {
    return {
      kind: 'question', id: question.id,
      label: question.asker_name ? `Answer ${question.asker_name}’s question` : 'Answer the first customer question',
      why: 'A customer is waiting on an answer. Only the owner can approve the public wording and the reply.'
    };
  }
  const followup = brief.dueFollowups[0];
  if (followup) {
    return {
      kind: 'followup', id: followup.id,
      label: `Write to ${followup.customer_name}`,
      why: `${followup.customer_name} needs a word today. Only the owner can queue studio email.`
    };
  }
  const enquiry = brief.waitingEnquiries[0];
  if (enquiry) {
    return {
      kind: 'enquiry', id: enquiry.id,
      label: `Open ${enquiry.name}’s enquiry`,
      why: 'A new enquiry has no first reply yet. A fast reply wins work.',
      href: `/enquiries?enquiry=${encodeURIComponent(enquiry.id)}#enquiry-detail`
    };
  }
  const lost = brief.lost[0];
  if (lost) {
    return {
      kind: 'lost', id: lost.id,
      label: `Read why ${lost.name} was lost`,
      why: 'A lost lead needs a lesson so the studio can choose one change.',
      href: '/growth#missed'
    };
  }
  return {
    kind: 'calm', id: null,
    label: 'Plan one marketing action',
    why: 'Nothing needs your decision today. Use the calm to move the studio forward.',
    href: '/growth#social-plan'
  };
}

/** Turn a website check row into a readable card. Unknown checks stay visible. */
export function briefSiteIdea(row: {
  code: string; evidence: string; state: string; last_seen_at?: string | null;
}): BriefSiteIdea {
  const checks = siteChecks as Record<string, { category: string; title: string; action: string }>;
  const check = Object.hasOwn(checks, row.code) ? checks[row.code] : null;
  return {
    code: row.code,
    title: check?.title ?? row.code.replaceAll('_', ' '),
    category: check?.category ?? 'Website check',
    action: check?.action ?? 'Review this website check in own.site.',
    evidence: row.evidence,
    state: row.state === 'held' ? 'held' : 'new',
    last_seen_at: row.last_seen_at ?? null
  };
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

const questionSelect = 'id,question,public_question,asker_name,asker_email,category,status,answer,answered_at,reply_status,reply_sent_at,created_at,updated_at';
const followupSelect = 'id,customer_name,customer_email,reason,detail,due_on,status,source,source_id,last_contact_on,snoozed_until,closed_on,message_status,message_sent_at,created_at,updated_at';
const messageStatuses: Record<FollowupMessageStatus, true> = { none: true, queued: true, sent: true, attention: true };

const textOf = (value: unknown) => typeof value === 'string' ? value : null;

function toQuestion(row: Record<string, unknown>): BriefQuestion {
  const category = typeof row.category === 'string' && isQuestionCategory(row.category) ? row.category : 'general';
  const source = typeof row.source === 'string' && isQuestionSource(row.source) ? row.source : 'other';
  const status = row.status === 'answered' || row.status === 'skipped' ? row.status : 'waiting';
  const reply = typeof row.reply_status === 'string' && Object.hasOwn(questionReplyStatuses, row.reply_status)
    ? row.reply_status as QuestionReplyStatus : 'not_sent';
  const created = String(row.created_at ?? '');
  return {
    id: String(row.id ?? ''),
    question: String(row.question ?? ''),
    public_question: textOf(row.public_question),
    asker_name: textOf(row.asker_name),
    asker_email: textOf(row.asker_email),
    source,
    category,
    status,
    answer: textOf(row.answer),
    answered_at: textOf(row.answered_at),
    reply_status: reply,
    reply_sent_at: textOf(row.reply_sent_at),
    created_at: created,
    updated_at: String(row.updated_at ?? created)
  };
}

function toFollowup(row: Followup): Followup {
  const source = row.source === 'project' || row.source === 'enquiry' ? row.source : 'manual';
  const message = row.message_status && Object.hasOwn(messageStatuses, row.message_status)
    ? row.message_status : 'none';
  return { ...row, source, message_status: message };
}

function enquiryStatusLabel(status: string | null | undefined) {
  if (!status) return null;
  return Object.hasOwn(enquiryStatuses, status)
    ? enquiryStatuses[status as keyof typeof enquiryStatuses] : status;
}

/**
 * Read the owner brief from the records that already exist. Every figure has
 * the exact records behind it, so counts and lists always match. A failed
 * table marks the affected sections instead of throwing the page away.
 */
export async function loadWeeklyBrief(
  db: SupabaseClient, today = londonToday(), options: BriefLoadOptions = {}
): Promise<WeeklyBrief> {
  const { window, fromIso } = weekWindowIso(today);
  const feedConfigured = options.feedConfigured ?? Boolean(process.env.OWN_SOURCE_DATABASE_URL?.trim());

  let feed: EnquirySummary[] = [];
  let feedAvailable = feedConfigured;
  if (feedConfigured && options.feed) {
    feed = options.feed;
    feedAvailable = true;
  } else if (feedConfigured) {
    try {
      const { getEnquiries } = await import('./enquiries');
      feed = await getEnquiries();
      feedAvailable = true;
    } catch {
      feedAvailable = false;
    }
  }

  const canReadWaitingCounts = typeof (db as { rpc?: unknown }).rpc === 'function';
  const [
    waitingCounts, questionsWaiting, questionsAnswered, questionsEmailed,
    followupsDue, followupsContacted, followupsAhead,
    pipeline, openOpportunities, outcomeOpportunities, campaigns, siteIdeas,
    completed, emailsSent
  ] = await Promise.all([
    canReadWaitingCounts
      ? readWaitingCounts(db)
      : Promise.resolve({ counts: emptyWaiting, error: false }),
    db.from('studio_questions').select(questionSelect)
      .eq('status', 'waiting').order('created_at', { ascending: true }).limit(200),
    db.from('studio_questions').select(questionSelect)
      .eq('status', 'answered').gte('answered_at', fromIso)
      .order('answered_at', { ascending: false }).limit(200),
    db.from('studio_questions').select(questionSelect)
      .eq('reply_status', 'sent').gte('reply_sent_at', fromIso)
      .order('reply_sent_at', { ascending: false }).limit(200),
    db.from('studio_followups').select(followupSelect)
      .eq('status', 'open').lte('due_on', today)
      .order('due_on', { ascending: true }).order('created_at', { ascending: true }).limit(300),
    db.from('studio_followups').select(followupSelect)
      .eq('status', 'contacted').gte('last_contact_on', window.from)
      .order('last_contact_on', { ascending: false }).limit(300),
    db.from('studio_followups').select(followupSelect)
      .eq('status', 'open').gt('due_on', today).lte('due_on', window.aheadTo)
      .order('due_on', { ascending: true }).limit(300),
    db.from('studio_enquiries').select('enquiry_id,status').limit(1000),
    db.from('studio_opportunities')
      .select('id,name,channel,stage,value_pence,next_on,next_step,lesson,outcome_on,updated_at')
      .in('stage', openPipelineStages)
      .order('updated_at', { ascending: false }).limit(pipelineLimit),
    db.from('studio_opportunities')
      .select('id,name,channel,stage,value_pence,next_on,next_step,lesson,outcome_on,updated_at')
      .in('stage', ['won', 'lost']).gte('outcome_on', window.from).lte('outcome_on', window.to)
      .order('updated_at', { ascending: false }).limit(pipelineLimit),
    db.from('studio_campaigns').select('id,name,goal,channel,status,starts_on,ends_on')
      .eq('status', 'live').order('starts_on', { ascending: true }).limit(100),
    db.from('studio_site_suggestions').select('code,evidence,state,last_seen_at')
      .in('state', ['new', 'held']).order('last_seen_at', { ascending: false }).limit(200),
    db.from('studio_tasks').select('id,title,agent,lane,closed_at')
      .eq('status', 'done').gte('closed_at', fromIso)
      .order('closed_at', { ascending: false }).limit(200),
    db.from('studio_outbox')
      .select('id,task_id,question_id,followup_id,quote_document_id,recipient,subject,sent_at')
      .eq('status', 'sent').gte('sent_at', fromIso)
      .order('sent_at', { ascending: false }).limit(200)
  ]);

  const waitingCountsFailed = canReadWaitingCounts && waitingCounts.error;
  const opportunityFailed = Boolean(openOpportunities.error || outcomeOpportunities.error);
  const keyed: [BriefDataKey, boolean][] = [
    ['questionsWaiting', waitingCountsFailed || Boolean(questionsWaiting.error)],
    ['questionsAnswered', Boolean(questionsAnswered.error)],
    ['questionsEmailed', Boolean(questionsEmailed.error)],
    ['followupsDue', waitingCountsFailed || Boolean(followupsDue.error)],
    ['followupsContacted', Boolean(followupsContacted.error)],
    ['followupsAhead', Boolean(followupsAhead.error)],
    ['pipeline', Boolean(pipeline.error)],
    ['opportunities', opportunityFailed],
    ['campaigns', Boolean(campaigns.error)],
    ['siteIdeas', Boolean(siteIdeas.error)],
    ['completed', Boolean(completed.error)],
    ['emailsSent', Boolean(emailsSent.error)]
  ];
  const unavailableKeys = [...new Set(keyed.filter(([, failed]) => failed).map(([key]) => key))];
  const unavailable = unavailableKeys.length > 0;

  // Enquiries: the website feed tells us what arrived; the pipeline table tells
  // us which of those already have a reply. A failed pipeline read never marks
  // every enquiry as waiting.
  const pipelineKnown = !pipeline.error;
  const pipelineStatus = new Map<string, string>();
  for (const row of (pipeline.data ?? []) as { enquiry_id: string; status: string | null }[]) {
    if (typeof row.enquiry_id === 'string') pipelineStatus.set(row.enquiry_id, row.status ?? '');
  }
  const windowEnquiries = feed.filter((row) => {
    const received = row.received_at?.slice(0, 10);
    return Boolean(received && received >= window.from && received <= window.to);
  }).sort((a, b) => (b.received_at ?? '').localeCompare(a.received_at ?? ''));
  const newEnquiries: BriefEnquiry[] = windowEnquiries.map((row) => {
    const status = pipelineStatus.get(row.id) ?? null;
    return {
      id: row.id,
      name: (row.contact_name ?? '').trim() || 'Website enquiry',
      reference: row.reference,
      received_at: row.received_at,
      waiting: pipelineKnown && !pipelineStatus.has(row.id),
      pipeline_status: pipelineKnown ? enquiryStatusLabel(status) : null
    };
  });
  const waitingEnquiries = newEnquiries.filter((enquiry) => enquiry.waiting);

  const waitingQuestions = ((questionsWaiting.data ?? []) as Record<string, unknown>[])
    .map(toQuestion).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const answeredQuestions = ((questionsAnswered.data ?? []) as Record<string, unknown>[])
    .map(toQuestion).sort((a, b) => (b.answered_at ?? '').localeCompare(a.answered_at ?? ''));
  const emailedQuestions = ((questionsEmailed.data ?? []) as Record<string, unknown>[])
    .map(toQuestion).sort((a, b) => (b.reply_sent_at ?? '').localeCompare(a.reply_sent_at ?? ''));

  const dueFollowups = ((followupsDue.data ?? []) as Followup[]).map(toFollowup)
    .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.created_at.localeCompare(b.created_at));
  const contactedFollowups = ((followupsContacted.data ?? []) as Followup[]).map(toFollowup)
    .sort((a, b) => (b.last_contact_on ?? '').localeCompare(a.last_contact_on ?? '')
      || b.updated_at.localeCompare(a.updated_at));
  const followupsAheadList = ((followupsAhead.data ?? []) as Followup[]).map(toFollowup)
    .sort((a, b) => a.due_on.localeCompare(b.due_on));

  const openRows = (openOpportunities.data ?? []) as Opportunity[];
  const outcomeRows = (outcomeOpportunities.data ?? []) as Opportunity[];
  const won: BriefWin[] = outcomeRows.filter((row) => row.stage === 'won' && row.outcome_on
    && row.outcome_on >= window.from && row.outcome_on <= window.to)
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? ''))
    .map((row) => ({
      id: row.id, name: row.name, valuePence: row.value_pence ?? 0,
      channel: row.channel, lesson: row.lesson
    }));
  const lost: BriefMiss[] = outcomeRows.filter((row) => row.stage === 'lost' && row.outcome_on
    && row.outcome_on >= window.from && row.outcome_on <= window.to)
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? ''))
    .map((row) => ({
      id: row.id, name: row.name, valuePence: row.value_pence ?? 0,
      channel: row.channel, lesson: row.lesson
    }));
  const openLeadsList: BriefOpenLead[] = openRows.filter((row) => isOpenStage(row.stage))
    .map((row) => ({
      id: row.id, name: row.name, stage: row.stage, channel: row.channel,
      valuePence: row.value_pence ?? null, next_on: row.next_on,
      next_step: row.next_step, lesson: row.lesson
    }))
    .sort((a, b) => (a.next_on ?? '9999-12-31').localeCompare(b.next_on ?? '9999-12-31')
      || a.name.localeCompare(b.name));
  const leadsAhead: BriefLead[] = openLeadsList
    .filter((lead) => lead.next_on !== null && lead.next_on <= window.aheadTo)
    .map((lead) => ({
      id: lead.id, name: lead.name, next_on: lead.next_on,
      next_step: lead.next_step, value_pence: lead.valuePence
    }));

  const liveCampaignsList: BriefCampaign[] = ((campaigns.data ?? []) as {
    id: string; name: string; goal: string; channel: GrowthChannel;
    starts_on: string | null; ends_on: string | null;
  }[]).map((row) => ({
    id: row.id, name: row.name, goal: row.goal, channel: row.channel,
    starts_on: row.starts_on, ends_on: row.ends_on
  })).sort((a, b) => (a.starts_on ?? '9999-12-31').localeCompare(b.starts_on ?? '9999-12-31')
    || a.name.localeCompare(b.name));

  const siteIdeasList = ((siteIdeas.data ?? []) as {
    code: string; evidence: string; state: string; last_seen_at: string | null;
  }[]).map((row) => briefSiteIdea(row))
    .sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''));

  const completedTasks: BriefCompletedTask[] = ((completed.data ?? []) as {
    id: string; title: string; agent: string; lane: string; closed_at: string | null;
  }[]).map((row) => ({
    id: row.id, title: row.title, agent: row.agent, lane: row.lane, closed_at: row.closed_at,
    agent_name: (team as Record<string, { name: string } | undefined>)[row.agent]?.name ?? row.agent
  })).sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''));

  const sentEmails: BriefSentMail[] = ((emailsSent.data ?? []) as BriefSentMail[]).map((row) => ({
    id: row.id, recipient: row.recipient, subject: row.subject, sent_at: row.sent_at,
    task_id: row.task_id ?? null, question_id: row.question_id ?? null,
    followup_id: row.followup_id ?? null, quote_document_id: row.quote_document_id ?? null
  })).sort((a, b) => (b.sent_at ?? '').localeCompare(a.sent_at ?? ''));

  const waiting = waitingCounts.counts;
  const questionsWaitingCount = canReadWaitingCounts && !waitingCounts.error
    ? waiting.questions : waitingQuestions.length;
  const followupsDueCount = canReadWaitingCounts && !waitingCounts.error
    ? waiting.followups : dueFollowups.length;
  const focus = briefFocus({
    questionsWaiting: questionsWaitingCount,
    followupsDue: followupsDueCount,
    enquiries: waitingEnquiries.length,
    lost: lost.length
  });

  return {
    window,
    enquiries: newEnquiries.length,
    enquiriesWaiting: waitingEnquiries.length,
    waitingEnquiries,
    newEnquiries,
    questionsWaiting: questionsWaitingCount,
    questionsAnswered: answeredQuestions.length,
    questionsEmailed: emailedQuestions.length,
    waitingQuestions,
    answeredQuestions,
    emailedQuestions,
    followupsDue: followupsDueCount,
    followupsContacted: contactedFollowups.length,
    followupsAhead: followupsAheadList.length,
    dueFollowups,
    contactedFollowups,
    followupsAheadList,
    won,
    wonPence: won.reduce((sum, row) => sum + row.valuePence, 0),
    lost,
    lostPence: lost.reduce((sum, row) => sum + row.valuePence, 0),
    openPence: openLeadsList.reduce((sum, row) => sum + (row.valuePence ?? 0), 0),
    openLeads: openLeadsList.length,
    openLeadsList,
    completed: completedTasks.length,
    completedTasks,
    emailsSent: sentEmails.length,
    sentEmails,
    liveCampaigns: liveCampaignsList.length,
    liveCampaignsList,
    siteIdeas: siteIdeasList.length,
    siteIdeasList,
    leadsAhead,
    focus,
    feedConfigured,
    feedAvailable,
    unavailable,
    unavailableKeys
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
