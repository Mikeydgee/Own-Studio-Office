import type { EnquirySummary } from './studio.ts';

export const growthChannels = {
  website: 'Website',
  instagram: 'Instagram',
  pinterest: 'Pinterest',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  google: 'Google search',
  referral: 'Referral',
  repeat_client: 'Repeat client',
  email: 'Email',
  event: 'Event',
  other: 'Other'
} as const;

export type GrowthChannel = keyof typeof growthChannels;

export const isGrowthChannel = (value: string): value is GrowthChannel => Object.hasOwn(growthChannels, value);

export const opportunityStages = {
  new: 'New lead',
  scoping: 'Scoping',
  proposal: 'Proposal sent',
  won: 'Won',
  lost: 'Lost'
} as const;

export type OpportunityStage = keyof typeof opportunityStages;

export const isOpportunityStage = (value: string): value is OpportunityStage => Object.hasOwn(opportunityStages, value);
export const isOpenStage = (stage: OpportunityStage) => stage !== 'won' && stage !== 'lost';

export const campaignStatuses = {
  planned: 'Planned',
  live: 'Live',
  paused: 'Paused',
  done: 'Done'
} as const;

export type CampaignStatus = keyof typeof campaignStatuses;
export const isCampaignStatus = (value: string): value is CampaignStatus => Object.hasOwn(campaignStatuses, value);

export interface Opportunity {
  id: string;
  name: string;
  channel: GrowthChannel;
  stage: OpportunityStage;
  value_pence: number | null;
  contact_name: string | null;
  source_note: string | null;
  next_step: string | null;
  next_on: string | null;
  last_contact_on: string | null;
  lesson: string | null;
  outcome_on: string | null;
  campaign_id?: string | null;
  source_enquiry_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Campaign {
  id: string;
  name: string;
  goal: string;
  channel: GrowthChannel;
  status: CampaignStatus;
  starts_on: string | null;
  ends_on: string | null;
  budget_pence: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignResult {
  campaign: Campaign;
  leads: number;
  openPence: number;
  wonPence: number;
  won: number;
  lost: number;
  costPerLeadPence: number | null;
}

/** What each campaign brought in, from the leads linked to it. */
export function campaignResults(rows: Opportunity[], campaigns: Campaign[]): CampaignResult[] {
  return campaigns.map((campaign) => {
    const linked = rows.filter((row) => row.campaign_id === campaign.id);
    const won = linked.filter((row) => row.stage === 'won');
    const lost = linked.filter((row) => row.stage === 'lost');
    const open = linked.filter((row) => isOpenStage(row.stage));
    return {
      campaign,
      leads: linked.length,
      openPence: opportunityTotal(open),
      wonPence: opportunityTotal(won),
      won: won.length,
      lost: lost.length,
      costPerLeadPence: campaign.budget_pence !== null && linked.length
        ? Math.round(campaign.budget_pence / linked.length) : null
    };
  }).sort((a, b) => b.wonPence - a.wonPence || b.leads - a.leads
    || a.campaign.name.localeCompare(b.campaign.name));
}

export const lostThemes = {
  price: 'Price or fee',
  speed: 'Slow reply',
  scope: 'Scope or changes',
  contact: 'No follow-up',
  fit: 'Not the right fit',
  other: 'Other reason'
} as const;

export type LostTheme = keyof typeof lostThemes;

export function lostTheme(lesson: string | null): LostTheme {
  const text = (lesson ?? '').toLowerCase();
  if (/\b(late|slow|delay|quick|fast|respond|response|took|days)\b/.test(text)) return 'speed';
  if (/\b(price|fee|cost|quote|budget|expensive|cheap|value)\b/.test(text)) return 'price';
  if (/\b(scope|change|brief|package|included|extra|work)\b/.test(text)) return 'scope';
  if (/\b(follow|contact|call|email|chase|ghost|quiet|heard|reply)\b/.test(text)) return 'contact';
  if (/\b(fit|style|taste|chemistry|personality|location|distance|approach)\b/.test(text)) return 'fit';
  return 'other';
}

export interface LostThemeRow {
  theme: LostTheme;
  label: string;
  count: number;
  pence: number;
  lessons: string[];
}

export interface LostReview {
  month: string;
  count: number;
  pence: number;
  lost: Opportunity[];
  themes: LostThemeRow[];
}

/** The lost work for one month, grouped into plain-English reasons. */
export function lostReview(rows: Opportunity[], month: string): LostReview {
  const lost = rows.filter((row) => row.stage === 'lost' && row.outcome_on?.slice(0, 7) === month)
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? ''));
  const buckets = new Map<LostTheme, LostThemeRow>();
  for (const row of lost) {
    const theme = lostTheme(row.lesson);
    const bucket = buckets.get(theme) ?? { theme, label: lostThemes[theme], count: 0, pence: 0, lessons: [] };
    bucket.count += 1;
    bucket.pence += row.value_pence ?? 0;
    if (row.lesson?.trim()) bucket.lessons.push(row.lesson.trim());
    buckets.set(theme, bucket);
  }
  return {
    month,
    count: lost.length,
    pence: opportunityTotal(lost),
    lost,
    themes: [...buckets.values()].sort((a, b) => b.count - a.count || b.pence - a.pence
      || a.label.localeCompare(b.label))
  };
}

export const socialPostStatuses = {
  idea: 'Idea',
  planned: 'Planned',
  posted: 'Posted',
  skipped: 'Skipped'
} as const;

export type SocialPostStatus = keyof typeof socialPostStatuses;
export const isSocialPostStatus = (value: string): value is SocialPostStatus => Object.hasOwn(socialPostStatuses, value);

export interface SocialPost {
  id: string;
  channel: GrowthChannel;
  idea: string;
  planned_on: string;
  status: SocialPostStatus;
  campaign_id: string | null;
  result_note: string | null;
  created_at: string;
  updated_at: string;
}

/** Posts planned for the next week, plus any past post still waiting. */
export function socialPlan(posts: SocialPost[], today: string, days = 7) {
  const limit = shiftDate(today, days);
  const open = posts.filter((post) => post.status === 'idea' || post.status === 'planned')
    .sort((a, b) => a.planned_on.localeCompare(b.planned_on));
  return {
    due: open.filter((post) => post.planned_on <= limit),
    later: open.filter((post) => post.planned_on > limit),
    posted: posts.filter((post) => post.status === 'posted')
      .sort((a, b) => b.planned_on.localeCompare(a.planned_on))
  };
}

export interface GrowthReviewRecord {
  month: string;
  focus: string;
  updated_at: string;
}

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });

export function formatPounds(pence: number | null | undefined) {
  return pence === null || pence === undefined ? 'Value to confirm' : gbp.format(pence / 100);
}

export function growthMoneyPence(value: string): number | null | undefined {
  const text = value.trim();
  if (!text) return null;
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(text)) return undefined;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function londonToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
}

export function shiftDate(date: string, days: number) {
  const start = new Date(`${date}T12:00:00Z`);
  return new Date(start.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export function growthDate(value: string | null) {
  if (!value) return 'No date';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', timeZone: 'Europe/London'
  }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
}

export function daysSince(value: string, today: string) {
  return Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${value}T12:00:00Z`)) / 86_400_000));
}

export const openOpportunityList = (rows: Opportunity[]) => rows.filter((row) => isOpenStage(row.stage));

export function opportunityTotal(rows: Opportunity[]) {
  return rows.reduce((sum, row) => sum + (row.value_pence ?? 0), 0);
}

export interface GrowthFigures {
  openCount: number;
  openPence: number;
  wonMonthCount: number;
  wonMonthPence: number;
  lostMonthCount: number;
  liveCampaigns: number;
}

export function growthFigures(rows: Opportunity[], campaigns: Campaign[], today: string): GrowthFigures {
  const open = openOpportunityList(rows);
  const month = today.slice(0, 7);
  const won = rows.filter((row) => row.stage === 'won' && row.outcome_on?.slice(0, 7) === month);
  const lost = rows.filter((row) => row.stage === 'lost' && row.outcome_on?.slice(0, 7) === month);
  return {
    openCount: open.length,
    openPence: opportunityTotal(open),
    wonMonthCount: won.length,
    wonMonthPence: opportunityTotal(won),
    lostMonthCount: lost.length,
    liveCampaigns: campaigns.filter((campaign) => campaign.status === 'live').length
  };
}

export interface ChannelRow {
  channel: GrowthChannel;
  label: string;
  leads: number;
  openPence: number;
  wonPence: number;
  won: number;
  lost: number;
  winRate: number | null;
}

export function channelSummary(rows: Opportunity[]): ChannelRow[] {
  const buckets = new Map<GrowthChannel, ChannelRow>();
  for (const row of rows) {
    const bucket = buckets.get(row.channel) ?? {
      channel: row.channel, label: growthChannels[row.channel], leads: 0,
      openPence: 0, wonPence: 0, won: 0, lost: 0, winRate: null
    };
    bucket.leads += 1;
    if (isOpenStage(row.stage)) bucket.openPence += row.value_pence ?? 0;
    if (row.stage === 'won') {
      bucket.won += 1;
      bucket.wonPence += row.value_pence ?? 0;
    }
    if (row.stage === 'lost') bucket.lost += 1;
    buckets.set(row.channel, bucket);
  }
  return [...buckets.values()].map((bucket) => {
    const closed = bucket.won + bucket.lost;
    return { ...bucket, winRate: closed ? Math.round((bucket.won / closed) * 100) : null };
  }).sort((a, b) => b.wonPence - a.wonPence || b.leads - a.leads || a.label.localeCompare(b.label));
}

/** Open leads with a next date inside the window, including overdue dates. */
export function nextOpportunities(rows: Opportunity[], today: string, days = 7) {
  const limit = shiftDate(today, days);
  return openOpportunityList(rows)
    .filter((row) => row.next_on !== null && row.next_on <= limit)
    .sort((a, b) => (a.next_on ?? '').localeCompare(b.next_on ?? ''));
}

/** Open leads that have had no contact for a while. */
export function keepInTouch(rows: Opportunity[], today: string, days = 14) {
  const limit = shiftDate(today, -days);
  return openOpportunityList(rows)
    .filter((row) => !row.last_contact_on || row.last_contact_on <= limit)
    .sort((a, b) => (a.last_contact_on ?? '').localeCompare(b.last_contact_on ?? ''));
}

export function missedOpportunities(rows: Opportunity[]) {
  return rows.filter((row) => row.stage === 'lost')
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? ''));
}

export function campaignsEndingSoon(campaigns: Campaign[], today: string, days = 14) {
  const limit = shiftDate(today, days);
  return campaigns.filter((campaign) => campaign.status === 'live'
    && campaign.ends_on !== null && campaign.ends_on <= limit)
    .sort((a, b) => (a.ends_on ?? '').localeCompare(b.ends_on ?? ''));
}

/* --------------------------------------------------------------------------
 * Lead attention, next steps and URL state.
 * Pure helpers shared by the Growth page, the dialogs and the owner briefing.
 * ------------------------------------------------------------------------ */

export type GrowthFlagTone = 'urgent' | 'warn' | 'info';

export interface GrowthFlag {
  code: string;
  label: string;
  tone: GrowthFlagTone;
}

/** Plain-English due line for a lead's next date, compared with today in London. */
export function growthDueLabel(nextOn: string | null | undefined, today: string): string {
  if (!nextOn) return 'No next date';
  if (nextOn < today) {
    const days = daysSince(nextOn, today);
    return `Overdue by ${days} ${days === 1 ? 'day' : 'days'}`;
  }
  if (nextOn === today) return 'Due today';
  return `Next ${growthDate(nextOn)}`;
}

/** What a lead needs a person to notice. Never invented: every flag is a missing field or a passed date. */
export function growthLeadFlags(lead: Opportunity, today: string, campaigns: Campaign[] = []): GrowthFlag[] {
  const flags: GrowthFlag[] = [];
  const closed = lead.stage === 'won' || lead.stage === 'lost';
  if (closed) {
    if (!lead.lesson?.trim()) flags.push({ code: 'lesson-missing', label: 'Lesson missing', tone: 'warn' });
  } else {
    if (lead.next_on && lead.next_on < today) flags.push({ code: 'overdue', label: 'Overdue', tone: 'urgent' });
    else if (lead.next_on === today) flags.push({ code: 'due-today', label: 'Due today', tone: 'warn' });
    if (!lead.next_step?.trim()) flags.push({ code: 'no-next-step', label: 'No next step', tone: 'warn' });
    if (!lead.next_on) flags.push({ code: 'no-next-date', label: 'No next date', tone: 'warn' });
    if (!lead.last_contact_on) flags.push({ code: 'stale-contact', label: 'No contact date', tone: 'warn' });
    else if (lead.last_contact_on <= shiftDate(today, -14)) {
      flags.push({ code: 'stale-contact', label: 'No contact for 14+ days', tone: 'warn' });
    }
  }
  if (lead.source_enquiry_id) flags.push({ code: 'from-enquiry', label: 'From an enquiry', tone: 'info' });
  if (lead.campaign_id && campaigns.length > 0 && !campaigns.some((campaign) => campaign.id === lead.campaign_id)) {
    flags.push({ code: 'campaign-missing', label: 'Campaign not found', tone: 'warn' });
  }
  return flags;
}

export interface GrowthNextStep {
  key: 'lesson' | 'next-step' | 'follow-up' | 'next-date' | 'check-in' | 'wait';
  text: string;
  tone: GrowthFlagTone;
}

/** The one next step for a lead, in a short sentence. */
export function growthLeadNextStep(lead: Opportunity, today: string): GrowthNextStep {
  if (lead.stage === 'won' || lead.stage === 'lost') {
    return lead.lesson?.trim()
      ? { key: 'wait', text: 'Nothing to do. The lesson is recorded.', tone: 'info' }
      : { key: 'lesson', text: 'Record what you learned so the next quote is sharper.', tone: 'warn' };
  }
  if (!lead.next_step?.trim()) return { key: 'next-step', text: 'Set the next step so this lead does not go quiet.', tone: 'warn' };
  if (lead.next_on && lead.next_on < today) return { key: 'follow-up', text: 'Follow up now. The next date has passed.', tone: 'urgent' };
  if (lead.next_on === today) return { key: 'follow-up', text: 'Follow up today.', tone: 'urgent' };
  if (!lead.next_on) return { key: 'next-date', text: 'Set the next date for this step.', tone: 'warn' };
  if (!lead.last_contact_on || lead.last_contact_on <= shiftDate(today, -14)) {
    return { key: 'check-in', text: 'Check in. It has been two weeks or more since the last contact.', tone: 'warn' };
  }
  return { key: 'wait', text: `Next step is set for ${growthDate(lead.next_on)}.`, tone: 'info' };
}

export interface GrowthStageMove {
  stage: OpportunityStage;
  label: string;
}

/** The quick stage moves offered on a lead card and in its dialog. */
export function growthStageMoves(lead: Pick<Opportunity, 'stage'>): GrowthStageMove[] {
  switch (lead.stage) {
    case 'new': return [{ stage: 'scoping', label: 'Move to Scoping' }];
    case 'scoping': return [{ stage: 'proposal', label: 'Move to Proposal sent' }];
    case 'proposal': return [{ stage: 'won', label: 'Mark won' }];
    case 'won':
    case 'lost': return [{ stage: 'scoping', label: 'Reopen lead' }];
  }
}

export const growthLeadFilters = {
  all: 'All open leads',
  due: 'Due this week',
  overdue: 'Overdue',
  'no-next-step': 'No next step',
  stale: 'Stale contact'
} as const;

export type GrowthLeadFilter = keyof typeof growthLeadFilters;
export const isGrowthLeadFilter = (value: string): value is GrowthLeadFilter => Object.hasOwn(growthLeadFilters, value);

export function parseGrowthLeadFilter(value: string | null | undefined): GrowthLeadFilter {
  return value && isGrowthLeadFilter(value) ? value : 'all';
}

/** Open leads narrowed by one attention filter and, optionally, one channel. */
export function filterOpenOpportunities(
  rows: Opportunity[], filter: GrowthLeadFilter, today: string, channel?: GrowthChannel | '' | null
): Opportunity[] {
  let list = openOpportunityList(rows);
  if (channel) list = list.filter((row) => row.channel === channel);
  if (filter === 'due') {
    const limit = shiftDate(today, 7);
    list = list.filter((row) => row.next_on !== null && row.next_on <= limit);
  } else if (filter === 'overdue') {
    list = list.filter((row) => row.next_on !== null && row.next_on < today);
  } else if (filter === 'no-next-step') {
    list = list.filter((row) => !row.next_step?.trim());
  } else if (filter === 'stale') {
    list = keepInTouch(rows, today);
    if (channel) list = list.filter((row) => row.channel === channel);
  }
  return list;
}

export interface GrowthAttention {
  overdue: number;
  dueToday: number;
  noNextStep: number;
  staleContacts: number;
  missingLessons: number;
  missingLessonsWon: number;
  missingLessonsLost: number;
  leadlessLive: number;
  endingSoon: number;
}

/** Counts behind the attention strip. All values come from recorded records only. */
export function growthAttention(rows: Opportunity[], campaigns: Campaign[], today: string): GrowthAttention {
  const open = openOpportunityList(rows);
  const results = campaignResults(rows, campaigns);
  const missing = rows.filter((row) => (row.stage === 'won' || row.stage === 'lost') && !row.lesson?.trim());
  return {
    overdue: open.filter((row) => row.next_on !== null && row.next_on < today).length,
    dueToday: open.filter((row) => row.next_on === today).length,
    noNextStep: open.filter((row) => !row.next_step?.trim()).length,
    staleContacts: keepInTouch(rows, today).length,
    missingLessons: missing.length,
    missingLessonsWon: missing.filter((row) => row.stage === 'won').length,
    missingLessonsLost: missing.filter((row) => row.stage === 'lost').length,
    leadlessLive: results.filter((result) => result.campaign.status === 'live' && result.leads === 0).length,
    endingSoon: campaignsEndingSoon(campaigns, today).length
  };
}

/** Flags on a campaign card. */
export function campaignFlags(campaign: Campaign, result: CampaignResult | null | undefined, today: string): GrowthFlag[] {
  const flags: GrowthFlag[] = [];
  if (campaign.status === 'planned') flags.push({ code: 'planned', label: 'Not live yet', tone: 'info' });
  if (campaign.status !== 'done' && (!result || result.leads === 0)) {
    flags.push({ code: 'leadless', label: 'No leads linked yet', tone: 'warn' });
  }
  if (campaign.status === 'live' && campaign.ends_on) {
    if (campaign.ends_on < today) {
      flags.push({ code: 'ended', label: 'End date passed — mark done', tone: 'warn' });
    } else if (campaign.ends_on <= shiftDate(today, 14)) {
      const days = daysSince(today, campaign.ends_on);
      flags.push({ code: 'ending-soon', label: days === 0 ? 'Ends today' : `Ends in ${days} ${days === 1 ? 'day' : 'days'}`, tone: 'info' });
    }
  }
  return flags;
}

/** The one next step for a campaign. */
export function campaignNextStep(campaign: Campaign, result: CampaignResult | null | undefined, today: string): GrowthNextStep {
  if (campaign.status === 'planned') {
    return { key: 'next-step', text: 'Set the campaign live when the work starts.', tone: 'info' };
  }
  if (!result || result.leads === 0) {
    return { key: 'next-step', text: 'Link a lead to this campaign so its results count.', tone: 'warn' };
  }
  if (campaign.status === 'live' && campaign.ends_on && campaign.ends_on < today) {
    return { key: 'follow-up', text: 'The end date has passed. Mark it done and record what happened.', tone: 'warn' };
  }
  if (campaign.status === 'live' && !campaign.notes?.trim()) {
    return { key: 'check-in', text: 'Record what has happened so far in the notes.', tone: 'warn' };
  }
  if (campaign.status === 'paused') {
    return { key: 'next-step', text: 'Decide whether to resume or mark it done.', tone: 'warn' };
  }
  if (campaign.status === 'done' && !campaign.notes?.trim()) {
    return { key: 'check-in', text: 'Record what happened so the next campaign is sharper.', tone: 'warn' };
  }
  return { key: 'wait', text: 'Keep going. Linked leads and won work update the results.', tone: 'info' };
}

/** The one next step for a social post. */
export function socialPostNextStep(post: SocialPost, today: string): GrowthNextStep {
  if (post.status === 'posted') {
    return post.result_note?.trim()
      ? { key: 'wait', text: 'Posted. The result is recorded.', tone: 'info' }
      : { key: 'check-in', text: 'Record what happened after posting.', tone: 'warn' };
  }
  if (post.status === 'skipped') return { key: 'wait', text: 'Skipped. Nothing more to do.', tone: 'info' };
  if (post.planned_on < today) {
    return { key: 'follow-up', text: `Was due ${growthDate(post.planned_on)}. Post it or mark it skipped.`, tone: 'warn' };
  }
  if (post.planned_on === today) return { key: 'follow-up', text: 'Post it today, then record what happened.', tone: 'info' };
  return { key: 'wait', text: `Planned for ${growthDate(post.planned_on)}.`, tone: 'info' };
}

export const growthPanels = [
  'add-lead', 'add-campaign', 'add-post', 'ask', 'review',
  'lead', 'edit-lead', 'lesson', 'lost', 'not-lead',
  'campaign', 'edit-campaign', 'post', 'rescue'
] as const;
export type GrowthPanel = (typeof growthPanels)[number];
export const isGrowthPanel = (value: unknown): value is GrowthPanel =>
  typeof value === 'string' && (growthPanels as readonly string[]).includes(value);
export function parseGrowthPanel(value: unknown): GrowthPanel | null {
  return isGrowthPanel(value) ? value : null;
}

export interface GrowthHrefState {
  notice?: string;
  leads?: GrowthLeadFilter;
  channel?: GrowthChannel | '';
  lead?: string;
  campaign?: string;
  post?: string;
  enquiry?: string;
  panel?: GrowthPanel | null;
}

/** Build a Growth URL from whitelisted state only. */
export function growthHref(state: GrowthHrefState = {}): string {
  const params = new URLSearchParams();
  if (state.notice) params.set('notice', state.notice);
  if (state.leads && state.leads !== 'all') params.set('leads', state.leads);
  if (state.channel) params.set('channel', state.channel);
  if (state.lead) params.set('lead', state.lead);
  if (state.campaign) params.set('campaign', state.campaign);
  if (state.post) params.set('post', state.post);
  if (state.enquiry) params.set('enquiry', state.enquiry);
  if (state.panel) params.set('panel', state.panel);
  const query = params.toString();
  return query ? `/growth?${query}` : '/growth';
}

export interface EnquiryWatch {
  id: string;
  name: string;
  reference: string;
  reason: 'reply' | 'quote';
  days: number;
  quotePence: number | null;
}

export interface PipelineWatchRow {
  enquiry_id: string;
  status: string;
  status_changed_at: string;
  quote_pence: number | null;
  quote_sent_on: string | null;
}

const londonDate = (value: string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
};

/** New enquiries with no reply, and quotes with no answer, in plain days. */
export function enquiryWatch(enquiries: EnquirySummary[], pipeline: PipelineWatchRow[], today: string): EnquiryWatch[] {
  const byId = new Map(pipeline.map((row) => [row.enquiry_id, row]));
  const rows: EnquiryWatch[] = [];
  for (const enquiry of enquiries) {
    const status = byId.get(enquiry.id);
    if (status && (status.status === 'won' || status.status === 'lost')) continue;
    const name = enquiry.contact_name?.trim() || 'Website enquiry';
    const reference = enquiry.reference?.trim() || 'Website enquiry';
    if (status?.status === 'quoted') {
      const quotedOn = status.quote_sent_on ?? londonDate(status.status_changed_at);
      if (!quotedOn) continue;
      const days = daysSince(quotedOn, today);
      if (days >= 7) rows.push({ id: enquiry.id, name, reference, reason: 'quote', days, quotePence: status.quote_pence });
      continue;
    }
    if (!status || status.status === 'new') {
      const receivedOn = enquiry.received_at?.slice(0, 10);
      if (!receivedOn) continue;
      const days = daysSince(receivedOn, today);
      if (days >= 2) rows.push({ id: enquiry.id, name, reference, reason: 'reply', days, quotePence: null });
    }
  }
  return rows.sort((a, b) => b.days - a.days);
}
