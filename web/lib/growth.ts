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
