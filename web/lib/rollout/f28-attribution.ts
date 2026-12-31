import { randomBytes } from 'node:crypto';
import { isIsoDate, isIsoDateTime, londonDate, safeText, sha256, wholeNumber } from './shared.ts';

export interface AttributionEnquiry {
  id: string;
  receivedAt: string;
  status?: string | null;
  qualified?: boolean;
  source?: string | null;
  sourceCode?: string | null;
  channel?: string | null;
  campaignId?: string | null;
  deleted?: boolean;
}

export interface AttributionBooking {
  id: string;
  enquiryId?: string | null;
  status?: string | null;
  startsAt?: string | null;
}

export interface AttributionOpportunity {
  id: string;
  enquiryId?: string | null;
  stage?: string | null;
}

export interface AttributionAcceptedQuote {
  id: string;
  quoteId?: string | null;
  enquiryId?: string | null;
  revision?: number;
  status?: string | null;
  accepted?: boolean;
  acceptedAt?: string | null;
  netFeePence?: number | null;
  valuePence?: number | null;
  voided?: boolean;
}

export interface AttributionTouch {
  id?: string;
  campaignId?: string | null;
  channel?: string | null;
  enquiryId?: string | null;
  observedAt: string;
  basis?: 'first_touch' | 'assist' | 'manual_correction' | 'voluntary' | string | null;
  kind?: string | null;
  sourceCode?: string | null;
  previousSource?: string | null;
  correctionReason?: string | null;
}

export interface AttributionCost {
  period: string;
  campaignId?: string | null;
  channel?: string | null;
  pence: number;
  evidenceRef?: string | null;
}

export interface AttributionReceipt {
  enquiryId?: string | null;
  amountPence: number;
  receivedOn?: string | null;
}

export interface AttributeCohortContext {
  enquiries?: AttributionEnquiry[];
  bookings?: AttributionBooking[];
  opportunities?: AttributionOpportunity[];
  acceptedQuotes?: AttributionAcceptedQuote[];
  touches?: AttributionTouch[];
  costs?: AttributionCost[];
  cashReceipts?: AttributionReceipt[];
  sourceHealth?: Record<string, boolean>;
  owner?: boolean;
}

export interface ChannelAttribution {
  channel: string;
  leads: number;
  qualified: number;
  qualifiedProportion: number | null;
  consultations: number;
  acquiredClients: number;
  acceptedNetFeesPence: number;
  spendPence: number | null;
  costPerAcquisitionPence: number | null;
  assists: number;
  rankingVisible: boolean;
  rank: number | null;
  unavailable: string[];
}

export interface ExperimentSuggestion {
  channel: string;
  durationDays: number;
  budgetCeilingPence: number;
  successMeasure: string;
  requiresOwnerApproval: true;
}

export interface AttributeCohortResult {
  ok: boolean;
  error?: string;
  month: string | null;
  asOf: string | null;
  basis: string;
  totals: {
    leads: number;
    knownSourceLeads: number;
    unknownSourceLeads: number;
    knownSourceProportion: number | null;
    qualified: number;
    qualifiedProportion: number | null;
    consultations: number;
    acquiredClients: number;
    acceptedNetFeesPence: number;
    spendPence: number | null;
    costPerAcquisitionPence: number | null;
    cashReceivedPence: number | null;
    assists: number;
  } | null;
  channels: ChannelAttribution[];
  unknown: ChannelAttribution | null;
  corrections: Array<{ enquiryId: string; previousSource: string; newSource: string; reason: string; observedAt: string }>;
  experiment: ExperimentSuggestion | null;
  incomplete: boolean;
  sourceHealth: Record<string, boolean>;
  unknownSourceGroup: 'Unknown';
  metricSummary: Record<string, unknown> | null;
}

const unknownSource = 'Unknown';

function dateValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (isIsoDateTime(value)) return londonDate(value);
  if (Number.isFinite(Date.parse(value))) return londonDate(value);
  return null;
}

function isExcludedEnquiry(enquiry: AttributionEnquiry): boolean {
  return Boolean(enquiry.deleted);
}

function normalizedChannel(value: unknown): string {
  const clean = safeText(value, 80);
  return clean ? clean : unknownSource;
}

/**
 * Create an opaque campaign code for an approved link. No customer identifier
 * is accepted or embedded. A seed makes the code reproducible for tests.
 */
export function createCampaignCode(
  channel: string,
  options: { seed?: string; campaignId?: string } = {}
): string {
  const cleanChannel = safeText(channel, 60) ?? 'channel';
  if (options.seed) {
    return `c_${sha256({ seed: options.seed, campaignId: options.campaignId ?? null, channel: cleanChannel }).slice(0, 10)}`;
  }
  return `c_${randomBytes(6).toString('hex').slice(0, 10)}`;
}

/** Stable opaque channel code, safe for public links and reports. */
export function createChannelCode(channel: string): string {
  return `ch_${sha256(`channel:${(safeText(channel, 60) ?? 'channel').toLowerCase()}`).slice(0, 8)}`;
}

/**
 * F28 — Campaign and referral attribution.
 * First-touch attribution is unique per enquiry. Later touches are assists.
 * A manual correction keeps the previous source and reason. Missing source data
 * stays in the explicit Unknown group, and rankings are suppressed below ten leads.
 */
export function attributeCohort(
  month: string,
  asOf: string | Date,
  basis: string,
  context: AttributeCohortContext = {}
): AttributeCohortResult {
  const empty: AttributeCohortResult = {
    ok: false, month: null, asOf: null, basis: String(basis ?? ''), totals: null, channels: [], unknown: null,
    corrections: [], experiment: null, incomplete: false, sourceHealth: {}, unknownSourceGroup: unknownSource, metricSummary: null
  };
  if (context.owner === false) return { ...empty, error: 'owner_required' };
  const monthMatch = typeof month === 'string' ? month.match(/^(\d{4})-(\d{2})$/) : null;
  if (!monthMatch || Number(monthMatch[2]) < 1 || Number(monthMatch[2]) > 12) return { ...empty, error: 'invalid_month' };
  const cohortMonth = `${monthMatch[1]}-${monthMatch[2]}`;
  const asOfDate = asOf instanceof Date ? (Number.isFinite(asOf.getTime()) ? londonDate(asOf) : null)
    : dateValue(asOf);
  if (!asOfDate) return { ...empty, error: 'invalid_as_of' };
  const normalizedBasis = safeText(basis, 60) ?? 'first_touch';

  const sourceHealth: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(context.sourceHealth ?? {})) sourceHealth[key] = Boolean(value);
  const incomplete = Object.values(sourceHealth).some((available) => !available);
  const touches = (context.touches ?? []).filter((touch) => {
    const day = dateValue(touch.observedAt);
    return Boolean(day && day <= asOfDate);
  });
  const costs = (context.costs ?? []).filter((cost) => typeof cost.period === 'string' && cost.period.slice(0, 7) === cohortMonth
    && Number.isSafeInteger(cost.pence) && cost.pence >= 0);
  const costsKnown = Array.isArray(context.costs);
  const bookings = (context.bookings ?? []).filter((row) => !['cancelled', 'canceled'].includes(String(row.status ?? '').toLowerCase()));
  const bookingEnquiries = new Set(bookings.map((row) => row.enquiryId).filter((value): value is string => Boolean(value)));
  const opportunityEnquiries = new Set((context.opportunities ?? []).map((row) => row.enquiryId).filter((value): value is string => Boolean(value)));

  // Latest accepted quote revision per quote/enquiry counts once; voided rows are excluded.
  const acceptedByQuote = new Map<string, AttributionAcceptedQuote>();
  for (const quote of context.acceptedQuotes ?? []) {
    if (quote.voided || !quote.enquiryId) continue;
    if (['void', 'declined', 'rejected', 'draft'].includes(String(quote.status ?? '').toLowerCase())) continue;
    const accepted = quote.accepted === true || ['accepted', 'won', 'approved'].includes(String(quote.status ?? '').toLowerCase());
    if (!accepted) continue;
    const acceptedOn = dateValue(quote.acceptedAt);
    if (acceptedOn && acceptedOn > asOfDate) continue;
    const quoteKey = `${quote.enquiryId}:${quote.quoteId ?? quote.id}`;
    const revision = Number.isSafeInteger(quote.revision) && quote.revision! > 0 ? quote.revision! : 1;
    const existing = acceptedByQuote.get(quoteKey);
    if (!existing || revision > (existing.revision ?? 1)) acceptedByQuote.set(quoteKey, quote);
  }
  const acceptedByEnquiry = new Map<string, { fees: number; cash: number | null }>();
  for (const quote of acceptedByQuote.values()) {
    const enquiryId = quote.enquiryId!;
    const entry = acceptedByEnquiry.get(enquiryId) ?? { fees: 0, cash: null };
    const fee = wholeNumber(quote.netFeePence ?? quote.valuePence, 0, 2_000_000_000) ?? 0;
    entry.fees += fee;
    acceptedByEnquiry.set(enquiryId, entry);
  }

  const cohortEnquiries = (context.enquiries ?? []).filter((enquiry) => {
    if (!enquiry || typeof enquiry.id !== 'string' || isExcludedEnquiry(enquiry)) return false;
    const received = dateValue(enquiry.receivedAt);
    return Boolean(received && received.slice(0, 7) === cohortMonth && received <= asOfDate);
  });

  const touchesByEnquiry = new Map<string, AttributionTouch[]>();
  for (const touch of touches) {
    if (!touch.enquiryId) continue;
    const list = touchesByEnquiry.get(touch.enquiryId) ?? [];
    list.push(touch);
    touchesByEnquiry.set(touch.enquiryId, list);
  }
  for (const list of touchesByEnquiry.values()) {
    list.sort((a, b) => {
      const dateCompare = String(a.observedAt).localeCompare(String(b.observedAt));
      if (dateCompare !== 0) return dateCompare;
      return String(a.id ?? '').localeCompare(String(b.id ?? ''));
    });
  }

  const corrections: AttributeCohortResult['corrections'] = [];
  const channelMap = new Map<string, ChannelAttribution>();
  const ensureChannel = (channel: string): ChannelAttribution => {
    const key = normalizedChannel(channel);
    let row = channelMap.get(key);
    if (!row) {
      row = {
        channel: key, leads: 0, qualified: 0, qualifiedProportion: null, consultations: 0,
        acquiredClients: 0, acceptedNetFeesPence: 0, spendPence: 0, costPerAcquisitionPence: null,
        assists: 0, rankingVisible: false, rank: null, unavailable: []
      };
      channelMap.set(key, row);
    }
    return row;
  };

  const channelForCampaign = new Map<string, string>();
  for (const touch of touches) {
    if (touch.campaignId && touch.channel && !channelForCampaign.has(touch.campaignId)) {
      channelForCampaign.set(touch.campaignId, normalizedChannel(touch.channel));
    }
  }

  let totalAssists = 0;
  for (const enquiry of cohortEnquiries) {
    const leads = touchesByEnquiry.get(enquiry.id) ?? [];
    const correctionsForEnquiry = leads.filter((touch) => touch.basis === 'manual_correction');
    let source = normalizedChannel(enquiry.channel ?? enquiry.source ?? enquiry.sourceCode);
    let firstTouch = leads.find((touch) => touch.basis === 'first_touch') ?? leads[0] ?? null;
    let channel = source;
    if (firstTouch) channel = normalizedChannel(firstTouch.channel ?? firstTouch.sourceCode);
    let assists = leads.filter((touch) => touch !== firstTouch).length;
    if (correctionsForEnquiry.length) {
      const latest = correctionsForEnquiry[correctionsForEnquiry.length - 1];
      const reason = safeText(latest.correctionReason, 300);
      const newSource = safeText(latest.channel ?? latest.sourceCode, 80);
      if (reason && newSource) {
        corrections.push({
          enquiryId: enquiry.id, previousSource: channel, newSource: normalizedChannel(newSource),
          reason, observedAt: String(latest.observedAt)
        });
        channel = normalizedChannel(newSource);
        assists = leads.filter((touch) => touch !== latest && touch.basis !== 'manual_correction').length;
      }
    }
    totalAssists += Math.max(0, assists);
    const row = ensureChannel(channel);
    row.leads += 1;
    row.assists += Math.max(0, assists);
    const qualified = enquiry.qualified === true
      || ['qualified', 'consultation', 'won', 'accepted'].includes(String(enquiry.status ?? '').toLowerCase())
      || opportunityEnquiries.has(enquiry.id);
    if (qualified) row.qualified += 1;
    if (bookingEnquiries.has(enquiry.id)) row.consultations += 1;
    const accepted = acceptedByEnquiry.get(enquiry.id);
    if (accepted) {
      row.acquiredClients += 1;
      row.acceptedNetFeesPence += accepted.fees;
    }
  }

  // Allocate costs. A missing costs array means spend is unknown, not zero.
  const knownChannels = new Set([...channelMap.keys()].filter((channel) => channel !== unknownSource));
  const costByChannel = new Map<string, number>();
  for (const cost of costs) {
    const channel = normalizedChannel(cost.channel ?? (cost.campaignId ? channelForCampaign.get(cost.campaignId) : null));
    if (cost.channel || cost.campaignId) {
      costByChannel.set(channel, (costByChannel.get(channel) ?? 0) + cost.pence);
      if (channel !== unknownSource && !knownChannels.has(channel)) {
        // A cost for a channel with no attributed enquiry still appears in report with zero leads.
        ensureChannel(channel);
      }
    }
  }
  const totalSpend = costsKnown ? (context.costs ?? []).filter((cost) => cost.period.slice(0, 7) === cohortMonth).reduce((sum, cost) => sum + cost.pence, 0) : null;
  const costsWithoutChannel = costs.some((cost) => !cost.channel && !cost.campaignId);
  for (const row of channelMap.values()) {
    if (!costsKnown) row.spendPence = null;
    else if (costsWithoutChannel) row.spendPence = null;
    else row.spendPence = costByChannel.get(row.channel) ?? 0;
    if (row.leads > 0) row.qualifiedProportion = Math.round((row.qualified / row.leads) * 10_000) / 10_000;
    if (row.spendPence === null || row.acquiredClients <= 0) {
      row.costPerAcquisitionPence = null;
      row.unavailable.push('cost_per_acquisition');
    } else {
      row.costPerAcquisitionPence = Math.round(row.spendPence / row.acquiredClients);
    }
    if (row.spendPence === null) row.unavailable.push('spend');
    row.rankingVisible = row.leads >= 10;
  }
  const channels = [...channelMap.values()].sort((a, b) => (a.channel === unknownSource ? 1 : 0) - (b.channel === unknownSource ? 1 : 0)
    || b.acceptedNetFeesPence - a.acceptedNetFeesPence || b.leads - a.leads || a.channel.localeCompare(b.channel));
  const visible = channels.filter((row) => row.rankingVisible).sort((a, b) => b.acceptedNetFeesPence - a.acceptedNetFeesPence
    || b.qualified - a.qualified || b.leads - a.leads || a.channel.localeCompare(b.channel));
  visible.forEach((row, index) => { row.rank = index + 1; });
  const unknown = channels.find((row) => row.channel === unknownSource) ?? null;

  const leads = cohortEnquiries.length;
  const knownSourceLeads = channels.filter((row) => row.channel !== unknownSource).reduce((sum, row) => sum + row.leads, 0);
  const unknownSourceLeads = unknown?.leads ?? Math.max(0, leads - knownSourceLeads);
  const qualified = channels.reduce((sum, row) => sum + row.qualified, 0);
  const consultations = channels.reduce((sum, row) => sum + row.consultations, 0);
  const acquiredClients = channels.reduce((sum, row) => sum + row.acquiredClients, 0);
  const acceptedNetFeesPence = channels.reduce((sum, row) => sum + row.acceptedNetFeesPence, 0);
  const cashReceivedPence = context.cashReceipts === undefined ? null
    : context.cashReceipts.filter((row) => !row.enquiryId || cohortEnquiries.some((enquiry) => enquiry.id === row.enquiryId))
      .reduce((sum, row) => sum + (wholeNumber(row.amountPence, 0, 2_000_000_000) ?? 0), 0);
  const totalRows: NonNullable<AttributeCohortResult['totals']> = {
    leads, knownSourceLeads, unknownSourceLeads,
    knownSourceProportion: leads ? Math.round((knownSourceLeads / leads) * 10_000) / 10_000 : null,
    qualified, qualifiedProportion: leads ? Math.round((qualified / leads) * 10_000) / 10_000 : null,
    consultations, acquiredClients, acceptedNetFeesPence, spendPence: totalSpend,
    costPerAcquisitionPence: totalSpend === null || acquiredClients <= 0 ? null : Math.round(totalSpend / acquiredClients),
    cashReceivedPence, assists: totalAssists
  };

  const topChannel = visible[0]?.channel ?? channels.find((row) => row.channel !== unknownSource)?.channel ?? unknownSource;
  const experiment: ExperimentSuggestion = {
    channel: topChannel, durationDays: 30, budgetCeilingPence: 50_000,
    successMeasure: 'At least 10 eligible leads in the channel, with one accepted quote at or below the agreed cost per acquired client.',
    requiresOwnerApproval: true
  };

  const metricSummary = {
    leads, qualifiedLeads: qualified, consultations, acquiredClients, acceptedFeesPence: acceptedNetFeesPence,
    spendPence: totalSpend, costPerAcquisitionPence: totalRows.costPerAcquisitionPence,
    knownSourceProportion: totalRows.knownSourceProportion
  };

  return {
    ok: true, month: cohortMonth, asOf: asOfDate, basis: normalizedBasis, totals: totalRows, channels,
    unknown, corrections, experiment, incomplete, sourceHealth, unknownSourceGroup: unknownSource, metricSummary
  };
}
