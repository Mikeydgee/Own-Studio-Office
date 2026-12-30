import type { sessionClient } from '../../lib/supabase';
import { prepareCampaign, type CampaignFact, type CampaignProject } from '../../lib/rollout/f27-campaigns.ts';
import { attributeCohort } from '../../lib/rollout/f28-attribution.ts';
import {
  attributionAcceptedQuotes, type AcceptedIncomeRow, type ProposalBasisRow
} from '../../lib/rollout/accepted-basis.ts';
import { londonToday } from '../../lib/rollout/shared.ts';

type Db = Awaited<ReturnType<typeof sessionClient>>;

type ErrorSource = { error?: unknown } | null | undefined;
export function sourceAvailable(...results: ErrorSource[]): boolean {
  return results.every((result) => !result?.error);
}
export function unavailableSources(entries: Array<[string, ErrorSource]>): string[] {
  return entries.filter(([, result]) => Boolean(result?.error)).map(([name]) => name);
}

const INCOME_ACCEPTED_SELECT = `id,project_id,customer,reference,kind,status,amount_pence,voided_at,
  accepted_quote_id,accepted_quote_version,accepted_milestone_sequence,accepted_on,
  quote:studio_quote_documents!studio_income_accepted_quote_id_fkey(id,enquiry_id,version,total_pence)`;
const BASIS_SELECT = `quote_id,quote_version,enquiry_id,project_id,line_trace,total_pence,state,accepted_at,policy_id,
  policy:studio_service_policy!studio_proposal_basis_policy_id_fkey(vat_bps,tax_treatment,service)`;

const unsafeLocationPattern = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b|\b(street|road|avenue|lane|drive|close|court|terrace|place)\b/i;

function labelFromKey(key: string): string {
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()).slice(0, 60);
}

export function factsFromApprovedBriefs(briefs: Array<{
  id?: string | null; version?: number | null; facts?: unknown; approved_by?: string | null; approved_at?: string | null;
}>): CampaignFact[] {
  const facts: CampaignFact[] = [];
  const seen = new Set<string>();
  for (const brief of briefs) {
    if (!brief || (!brief.approved_at && !brief.approved_by)) continue;
    if (!brief.facts || typeof brief.facts !== 'object' || Array.isArray(brief.facts)) continue;
    for (const [key, raw] of Object.entries(brief.facts as Record<string, unknown>)) {
      const value = Array.isArray(raw)
        ? raw.filter((item) => typeof item === 'string' && item.trim()).join('; ')
        : typeof raw === 'string' ? raw.trim() : '';
      if (!value || !/^[a-z0-9_ -]{1,60}$/i.test(key) || seen.has(key)) continue;
      seen.add(key);
      facts.push({
        key,
        label: labelFromKey(key),
        value: value.slice(0, 1000),
        sourceRef: `brief:${brief.id ?? 'unknown'}:v${brief.version ?? 1}`,
        approved: true
      });
    }
  }
  return facts;
}

/**
 * Client quotes and awards can only be used when they were recorded as approved
 * brief facts (`client_quote`, `client_quote_<n>`, `award`, `award_<n>`).
 * Unapproved drafts never reach this list.
 */
export function quotesFromApprovedFacts(facts: CampaignFact[]) {
  return facts
    .filter((fact) => /^(client_quote|approved_quote)(_\d+)?$/i.test(fact.key))
    .map((fact) => ({ text: fact.value, client: null, sourceRef: fact.sourceRef, approved: true }));
}

export function awardsFromApprovedFacts(facts: CampaignFact[]) {
  return facts
    .filter((fact) => /^award(_\d+)?$/i.test(fact.key))
    .map((fact) => ({ title: fact.value, sourceRef: fact.sourceRef, verified: true }));
}

function broadLocation(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  if (!clean || clean.length > 120 || unsafeLocationPattern.test(clean)) return null;
  return clean;
}

export async function loadContentData(db: Db, today = londonToday(), projectId?: string, rightsVersion = 'v1', channels = ['website', 'instagram']) {
  const [projectsResult, packsResult, variantsResult, rightsResult, derivativesResult, briefsResult, basesResult] = await Promise.all([
    db.from('studio_projects').select('id,title,status,description,completed_on,signoff_status,signoff_note,location,project_type,source_enquiry_id')
      .order('updated_at', { ascending: false }).limit(300),
    db.from('studio_content_pack').select('*').order('created_at', { ascending: false }).limit(50),
    db.from('studio_content_variant').select('*').order('created_at', { ascending: false }).limit(300),
    db.from('studio_asset_right').select('*').limit(500),
    db.from('studio_derivative').select('*').limit(500),
    db.from('studio_brief_revision').select('id,project_id,version,facts,approved_by,approved_at')
      .not('project_id', 'is', null).limit(500),
    db.from('studio_proposal_basis').select(BASIS_SELECT).order('quote_id', { ascending: true }).limit(500)
  ]);
  const sourceHealth = {
    projects: sourceAvailable(projectsResult), packs: sourceAvailable(packsResult),
    variants: sourceAvailable(variantsResult), rights: sourceAvailable(rightsResult),
    derivatives: sourceAvailable(derivativesResult), approvedBriefs: sourceAvailable(briefsResult),
    acceptedServices: sourceAvailable(basesResult)
  };
  const unavailable = unavailableSources([
    ['projects', projectsResult], ['content packs', packsResult], ['content variants', variantsResult],
    ['asset rights', rightsResult], ['derivatives', derivativesResult], ['approved briefs', briefsResult],
    ['accepted proposal basis', basesResult]
  ]);
  const projects = projectsResult.data ?? [];
  const selectedProject = projects.find((row: any) => row.id === projectId) ?? projects[0] ?? null;
  const approvedBriefs = (briefsResult.data ?? []).filter((row: any) => row.project_id === selectedProject?.id);
  const facts = factsFromApprovedBriefs(approvedBriefs);
  const basisRows = (basesResult.data ?? []) as ProposalBasisRow[];
  const approvedServices = [...new Set(basisRows
    .filter((row: any) => row.project_id === selectedProject?.id && String(row.state ?? '').toLowerCase() === 'accepted')
    .map((row: any) => String(row.policy?.service ?? '').trim())
    .filter(Boolean))];
  const quotes = quotesFromApprovedFacts(facts);
  const awards = awardsFromApprovedFacts(facts);
  const challenge = facts.find((fact) => fact.key === 'challenge')?.value ?? null;
  const factOutcome = facts.find((fact) => fact.key === 'outcome');
  const signed = String(selectedProject?.signoff_status ?? '').toLowerCase() === 'signed';
  const signedNote = typeof selectedProject?.signoff_note === 'string' && selectedProject.signoff_note.trim()
    ? selectedProject.signoff_note.trim() : null;
  const outcome = factOutcome?.value ?? (signed ? signedNote : null);
  const outcomeSourceRef = factOutcome?.sourceRef ?? (signed && signedNote ? `project:${selectedProject.id}:signoff` : null);
  const location = broadLocation(selectedProject?.location);
  const project: CampaignProject | null = selectedProject ? {
    id: selectedProject.id, title: selectedProject.title, status: selectedProject.status,
    completedOn: selectedProject.completed_on,
    closeoutApproved: signed,
    manualSelection: false,
    service: approvedServices[0] ?? null,
    location, broadLocation: location,
    approvedServices, approvedLocations: [],
    challenge, outcome, outcomeSourceRef,
    facts, beforeAfter: [], quotes, awards,
    visualReview: {}
  } : null;
  const rights = (rightsResult.data ?? []).map((row: any) => ({
    id: row.id, assetId: row.asset_id, assetHash: row.asset_hash, projectId: row.project_id,
    purpose: row.purpose, channel: row.channel, grantorRef: row.grantor_ref,
    licenceRef: row.licence_ref, evidenceRef: row.evidence_ref, allowedFrom: row.allowed_from,
    allowedUntil: row.allowed_until, revokedAt: row.revoked_at, state: row.state,
    version: row.version, attribution: null, locationGranularity: null,
    blanketGrant: false, conflict: false, licenceExpiresOn: row.allowed_until
  }));
  const derivatives = (derivativesResult.data ?? []).map((row: any) => ({
    id: row.id, parentId: row.parent_id, projectId: row.project_id, assetHash: row.asset_hash,
    metadataStripped: Boolean(row.metadata_stripped), reviewState: row.review_state,
    approvedBy: row.review_state === 'approved' ? 'owner' : null, rightsVersion: row.rights_version
  }));
  const packs = packsResult.data ?? [];
  const variants = variantsResult.data ?? [];
  const existingPack = selectedProject
    ? packs.find((pack: any) => pack.project_id === selectedProject.id) ?? null
    : null;
  const existingPublications = variants
    .filter((variant: any) => existingPack && variant.pack_id === existingPack.id && variant.state === 'published')
    .map((variant: any) => ({
      channel: variant.channel, publishKey: variant.publish_key, url: variant.publication_url,
      receipt: variant.publication_ref, publishedAt: variant.updated_at, kind: null
    }));
  const evidenceComplete = sourceHealth.projects && sourceHealth.rights && sourceHealth.derivatives
    && sourceHealth.approvedBriefs && sourceHealth.acceptedServices;
  const preview = selectedProject && project && evidenceComplete
    ? prepareCampaign(selectedProject.id, rightsVersion, channels, {
      project, rights, derivatives, asOf: today,
      version: existingPack ? Number(existingPack.version) + 1 : 1,
      packId: existingPack?.id ?? null, existingPublications
    })
    : null;
  return {
    projects, selectedProject, packs, variants, rights, derivatives, preview, rightsVersion, channels,
    sourceHealth, unavailable, evidenceComplete
  };
}

export async function loadAttributionData(db: Db, month: string, today = londonToday()) {
  const [feedResult, opportunitiesResult, bookingsResult, incomeResult, basisResult, touchesResult, costsResult, campaignsResult] = await Promise.all([
    db.from('studio_enquiry_feed').select('id,reference,contact_name,email,enquiry_type,brief,status,received_at,company,account_status,account_match,recorded_at')
      .order('received_at', { ascending: false }).limit(1000),
    db.from('studio_opportunities').select('id,name,channel,stage,value_pence,source_enquiry_id,campaign_id,created_at').order('id', { ascending: true }).limit(500),
    db.from('studio_bookings').select('id,name,email,starts_at,status,task_id,enquiry_id').order('id', { ascending: true }).limit(500),
    db.from('studio_income').select(INCOME_ACCEPTED_SELECT).order('id', { ascending: true }).limit(1000),
    db.from('studio_proposal_basis').select(BASIS_SELECT).order('quote_id', { ascending: true }).limit(1000),
    db.from('studio_campaign_touch').select('*').order('observed_at', { ascending: false }).limit(1000),
    db.from('studio_campaign_cost').select('*').order('id', { ascending: true }).limit(500),
    db.from('studio_campaigns').select('id,name,channel').order('id', { ascending: true }).limit(200)
  ]);
  const incomeRows = (incomeResult.data ?? []) as AcceptedIncomeRow[];
  const basisRows = (basisResult.data ?? []) as ProposalBasisRow[];
  const accepted = attributionAcceptedQuotes(incomeRows, basisRows);
  const sourceHealth = {
    enquiries: sourceAvailable(feedResult) && (feedResult.data ?? []).length < 1000,
    opportunities: sourceAvailable(opportunitiesResult) && (opportunitiesResult.data ?? []).length < 500,
    bookings: sourceAvailable(bookingsResult) && (bookingsResult.data ?? []).length < 500,
    ledger: sourceAvailable(incomeResult, basisResult) && incomeRows.length < 1000 && accepted.vatComplete,
    touches: sourceAvailable(touchesResult) && (touchesResult.data ?? []).length < 1000,
    costs: sourceAvailable(costsResult) && (costsResult.data ?? []).length < 500,
    campaigns: sourceAvailable(campaignsResult)
  };
  const unavailable = unavailableSources([
    ['enquiry feed', feedResult], ['opportunities', opportunitiesResult], ['bookings', bookingsResult],
    ['income ledger', incomeResult], ['proposal basis', basisResult], ['attribution touches', touchesResult],
    ['campaign costs', costsResult], ['campaigns', campaignsResult]
  ]);
  if (!accepted.vatComplete) unavailable.push('VAT basis for an accepted quote');
  const opportunities = opportunitiesResult.data ?? [];
  const campaigns = campaignsResult.data ?? [];
  const oppByEnquiry = new Map(opportunities.map((row: any) => [row.source_enquiry_id, row]));
  const campaignChannel = new Map(campaigns.map((row: any) => [row.id, row.channel]));
  const enquiries = (feedResult.data ?? []).map((row: any) => {
    const opportunity: any = oppByEnquiry.get(row.id);
    return {
      id: row.id, receivedAt: row.received_at, status: row.status,
      qualified: ['qualified', 'consultation', 'won', 'accepted'].includes(String(row.status ?? '').toLowerCase()),
      source: opportunity?.channel ?? null, channel: opportunity?.channel ?? null,
      campaignId: opportunity?.campaign_id ?? null
    };
  });
  const bookings = (bookingsResult.data ?? []).map((row: any) => ({
    id: row.id, enquiryId: row.enquiry_id ?? null, status: row.status, startsAt: row.starts_at
  }));
  const touches = (touchesResult.data ?? []).map((row: any) => ({
    id: row.id, campaignId: row.campaign_id, channel: row.channel, enquiryId: row.enquiry_id,
    observedAt: row.observed_at, basis: row.basis, kind: row.kind,
    sourceCode: row.source_code, previousSource: row.previous_source,
    correctionReason: row.correction_reason
  }));
  const costs = (costsResult.data ?? []).map((row: any) => ({
    period: row.period, campaignId: row.campaign_id,
    channel: campaignChannel.get(row.campaign_id) ?? null, pence: Number(row.pence),
    evidenceRef: row.evidence_ref
  }));
  const result = attributeCohort(month, today, 'first_touch', {
    enquiries, bookings, opportunities: opportunities.map((row: any) => ({
      id: row.id, enquiryId: row.source_enquiry_id, stage: row.stage
    })),
    acceptedQuotes: accepted.quotes, touches, costs, sourceHealth, owner: true
  });
  return { result, campaigns, touches, costs, month, sourceHealth, unavailable };
}
