import type { sessionClient } from '../../lib/supabase';
import { loadAcceptedFees } from '../../lib/rollout/accepted-fees.ts';
import { prepareCampaign, type CampaignFact, type CampaignProject } from '../../lib/rollout/f27-campaigns.ts';
import { attributeCohort } from '../../lib/rollout/f28-attribution.ts';
import { anyUnhealthy, readRows } from '../../lib/rollout/reads.ts';
import { londonToday } from '../../lib/rollout/shared.ts';

type Db = Awaited<ReturnType<typeof sessionClient>>;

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

export async function loadContentData(db: Db, today = londonToday(), projectId?: string, rightsVersion = 'v1', channels = ['website', 'instagram']) {
  const [projectsResult, packsResult, variantsResult, rightsResult, derivativesResult, evidenceResult, briefsResult] = await Promise.all([
    db.from('studio_projects').select('id,title,status,completed_on,signoff_status,location,project_type,source_enquiry_id')
      .order('updated_at', { ascending: false }).limit(300),
    db.from('studio_content_pack').select('*').order('created_at', { ascending: false }).limit(50),
    db.from('studio_content_variant').select('*').order('created_at', { ascending: false }).limit(300),
    db.from('studio_asset_right').select('*').limit(500),
    db.from('studio_derivative').select('*').limit(500),
    db.from('studio_project_evidence').select('*').order('created_at', { ascending: false }).limit(500),
    db.from('studio_brief_revision').select('id,project_id,version,facts,approved_by,approved_at').limit(500)
  ]);
  const projectsRead = readRows<any>(projectsResult, 300);
  const packsRead = readRows<any>(packsResult, 50);
  const variantsRead = readRows<any>(variantsResult, 300);
  const rightsRead = readRows<any>(rightsResult, 500);
  const derivativesRead = readRows<any>(derivativesResult, 500);
  const evidenceRead = readRows<any>(evidenceResult, 500);
  const briefsRead = readRows<any>(briefsResult, 500);
  const projects = projectsRead.rows;
  const selectedProject = projects.find((row: any) => row.id === projectId) ?? projects[0] ?? null;
  // GR-05: evidence stored for this project drives the pack. Missing evidence
  // stays visible in the checklist instead of silently blocking every variant.
  const evidence = selectedProject ? evidenceRead.rows.filter((row: any) => row.project_id === selectedProject.id) : [];
  const evidenceOf = (kind: string) => evidence.filter((row: any) => row.kind === kind);
  const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
  const evidenceFacts = evidenceOf('fact').flatMap((row: any) => {
    const value = text(row.value);
    return value ? [{ key: text(row.evidence_key) ?? String(row.id), label: text(row.label), value,
      sourceRef: text(row.source_ref) ?? '', approved: row.approved === true }] : [];
  });
  const evidenceQuotes = evidenceOf('quote').flatMap((row: any) => {
    const value = text(row.value);
    return value ? [{ text: value, client: text(row.client_label), sourceRef: text(row.source_ref) ?? '',
      approved: row.approved === true }] : [];
  });
  const evidenceAwards = evidenceOf('award').flatMap((row: any) => {
    const value = text(row.value);
    return value ? [{ title: value, sourceRef: text(row.source_ref) ?? '', verified: row.verified === true }] : [];
  });
  // Approved brief revisions add their facts, quotes and awards to the pack.
  const briefFacts = factsFromApprovedBriefs(
    briefsRead.rows.filter((row: any) => selectedProject && row.project_id === selectedProject.id)
  );
  const facts = [...evidenceFacts, ...briefFacts.filter((fact) =>
    !evidenceFacts.some((existing) => existing.key === fact.key && existing.value === fact.value))];
  const briefQuotes = quotesFromApprovedFacts(briefFacts);
  const quotes = [...evidenceQuotes, ...briefQuotes.filter((quote) =>
    !evidenceQuotes.some((existing) => existing.text === quote.text))];
  const briefAwards = awardsFromApprovedFacts(briefFacts);
  const awards = [...evidenceAwards, ...briefAwards.filter((award) =>
    !evidenceAwards.some((existing) => existing.title === award.title))];
  const beforeAfter = evidenceOf('before_after').flatMap((row: any) => {
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    const beforeHash = text(meta.beforeHash) ?? text(row.evidence_key);
    const afterHash = text(meta.afterHash);
    if (!beforeHash || !afterHash) return [];
    return [{
      beforeHash, afterHash, room: text(meta.room) ?? text(row.label), roomIdentity: text(meta.roomIdentity) ?? text(row.evidence_key),
      viewpointConfirmed: meta.viewpointConfirmed === true, sameRoom: meta.sameRoom !== false, approved: row.approved === true
    }];
  });
  const visualReview: Record<string, { approved?: boolean; room?: string | null; viewpointConfirmed?: boolean }> = {};
  for (const row of evidenceOf('visual_review')) {
    const hash = text(row.evidence_key)?.toLowerCase();
    if (!hash) continue;
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    visualReview[hash] = { approved: row.approved === true, room: text(meta.room) ?? text(row.label), viewpointConfirmed: meta.viewpointConfirmed === true };
  }
  const termValues = (kind: string) => evidenceOf(kind).filter((row: any) => row.approved === true)
    .map((row: any) => text(row.value)).filter((value: string | null): value is string => Boolean(value));
  const approvedServices = termValues('service_term');
  const approvedLocations = termValues('location_term');
  const outcomeRow = evidenceOf('outcome').find((row: any) => row.approved === true && text(row.value) && text(row.source_ref));
  const factOutcome = briefFacts.find((fact) => fact.key === 'outcome');
  const project: CampaignProject | null = selectedProject ? {
    id: selectedProject.id, title: selectedProject.title, status: selectedProject.status,
    completedOn: selectedProject.completed_on,
    closeoutApproved: ['signed', 'approved'].includes(String(selectedProject.signoff_status ?? '').toLowerCase()),
    manualSelection: false, service: selectedProject.project_type,
    location: selectedProject.location, broadLocation: selectedProject.location,
    outcome: outcomeRow ? text(outcomeRow.value) : factOutcome?.value ?? null,
    outcomeSourceRef: outcomeRow ? text(outcomeRow.source_ref) : factOutcome?.sourceRef ?? null,
    approvedServices, approvedLocations, facts, beforeAfter, quotes, awards,
    visualReview
  } : null;
  const rights = rightsRead.rows.map((row: any) => ({
    id: row.id, assetId: row.asset_id, assetHash: row.asset_hash, projectId: row.project_id,
    purpose: row.purpose, channel: row.channel, grantorRef: row.grantor_ref,
    licenceRef: row.licence_ref, evidenceRef: row.evidence_ref, allowedFrom: row.allowed_from,
    allowedUntil: row.allowed_until, revokedAt: row.revoked_at, state: row.state,
    version: row.version, attribution: null, locationGranularity: null,
    blanketGrant: false, conflict: false, licenceExpiresOn: row.allowed_until
  }));
  const derivatives = derivativesRead.rows.map((row: any) => ({
    id: row.id, parentId: row.parent_id, projectId: row.project_id, assetHash: row.asset_hash,
    metadataStripped: Boolean(row.metadata_stripped), reviewState: row.review_state,
    approvedBy: row.review_state === 'approved' ? 'owner' : null, rightsVersion: row.rights_version
  }));
  const packs = packsRead.rows;
  const variants = variantsRead.rows;
  const existingPack = selectedProject
    ? packs.find((pack: any) => pack.project_id === selectedProject.id) ?? null
    : null;
  const existingPublications = variants
    .filter((variant: any) => existingPack && variant.pack_id === existingPack.id && variant.state === 'published')
    .map((variant: any) => ({
      channel: variant.channel, publishKey: variant.publish_key, url: variant.publication_url,
      receipt: variant.publication_ref, publishedAt: variant.updated_at, kind: null
    }));
  const unavailable = projectsRead.unavailable || packsRead.unavailable || variantsRead.unavailable
    || rightsRead.unavailable || derivativesRead.unavailable || evidenceRead.unavailable || briefsRead.unavailable;
  const incomplete = unavailable || anyUnhealthy(projectsRead, packsRead, variantsRead, rightsRead, derivativesRead, evidenceRead, briefsRead);
  // Withhold the preview when a source could not be read, so no unapproved claim can be prepared.
  const preview = selectedProject && project && !unavailable
    ? prepareCampaign(selectedProject.id, rightsVersion, channels, {
      project, rights, derivatives, asOf: today,
      version: existingPack ? Number(existingPack.version) + 1 : 1,
      packId: existingPack?.id ?? null, existingPublications
    })
    : null;
  const projectDerivatives = selectedProject ? derivatives.filter((row) => row.projectId === selectedProject.id) : [];
  const checklist = selectedProject ? [
    { key: 'approved_fact', label: 'At least one approved fact or verified outcome',
      ok: facts.some((fact) => fact.approved && Boolean(fact.sourceRef)) || Boolean(project?.outcome && project.outcomeSourceRef) },
    { key: 'cleared_asset', label: 'At least one approved, metadata-cleared photo derivative',
      ok: projectDerivatives.some((row) => row.reviewState === 'approved' && row.metadataStripped) },
    { key: 'usage_rights', label: 'Documented usage rights for the selected photos',
      ok: rights.some((row) => row.projectId === selectedProject.id && row.state !== 'withdrawn' && !row.revokedAt) },
    { key: 'visual_review', label: 'Owner visual review of the before and after images',
      ok: Object.values(visualReview).some((row) => row.approved === true) || beforeAfter.length === 0 }
  ] : [];
  return {
    projects, selectedProject, packs, variants, rights, derivatives, evidence, preview, rightsVersion, channels,
    checklist, unavailable, incomplete, evidenceComplete: !unavailable
  };
}

export async function loadAttributionData(db: Db, month: string, today = londonToday()) {
  const [feedResult, opportunitiesResult, bookingsResult, acceptedFees, touchesResult, costsResult, campaignsResult] = await Promise.all([
    db.from('studio_enquiry_feed').select('id,reference,contact_name,email,enquiry_type,brief,status,received_at,company,account_status,account_match,recorded_at')
      .order('received_at', { ascending: false }).limit(1000),
    db.from('studio_opportunities').select('id,name,channel,stage,value_pence,source_enquiry_id,campaign_id,created_at').limit(500),
    db.from('studio_bookings').select('id,name,email,starts_at,status,task_id,enquiry_id,created_at,source').limit(500),
    loadAcceptedFees(db),
    db.from('studio_campaign_touch').select('*').order('observed_at', { ascending: false }).limit(1000),
    db.from('studio_campaign_cost').select('*').limit(500),
    db.from('studio_campaigns').select('id,name,channel').limit(200)
  ]);
  const feedRead = readRows<any>(feedResult, 1000);
  const opportunitiesRead = readRows<any>(opportunitiesResult, 500);
  const bookingsRead = readRows<any>(bookingsResult, 500);
  const touchesRead = readRows<any>(touchesResult, 1000);
  const costsRead = readRows<any>(costsResult, 500);
  const campaignsRead = readRows<any>(campaignsResult, 200);
  const opportunities = opportunitiesRead.rows;
  const campaigns = campaignsRead.rows;
  const oppByEnquiry = new Map(opportunities.map((row: any) => [row.source_enquiry_id, row]));
  const campaignChannel = new Map(campaigns.map((row: any) => [row.id, row.channel]));
  const feedIds = new Set(feedRead.rows.map((row: any) => String(row.id)));
  const bookingByEnquiry = new Map<string, any>();
  for (const row of bookingsRead.rows) {
    if (row.enquiry_id) bookingByEnquiry.set(String(row.enquiry_id), row);
  }
  // J-19: a booking creates its own Growth lead. When that lead has no website
  // enquiry row, count it as a cohort enquiry so the booking becomes a consultation.
  const bookingLeads = [...bookingByEnquiry.entries()]
    .filter(([id]) => !feedIds.has(id))
    .map(([id, booking]) => {
      const opportunity: any = oppByEnquiry.get(id);
      const stored = booking.source && typeof booking.source === 'object' ? booking.source : {};
      const channel = opportunity?.channel ?? stored.source_channel ?? 'website';
      return {
        id,
        receivedAt: booking.created_at ?? opportunity?.created_at ?? booking.starts_at,
        status: 'consultation', qualified: true,
        source: channel, channel,
        campaignId: opportunity?.campaign_id ?? null
      };
    });
  const enquiries = [
    ...feedRead.rows.map((row: any) => {
      const opportunity: any = oppByEnquiry.get(row.id);
      return {
        id: row.id, receivedAt: row.received_at, status: row.status,
        qualified: ['qualified', 'consultation', 'won', 'accepted'].includes(String(row.status ?? '').toLowerCase()),
        source: opportunity?.channel ?? null, channel: opportunity?.channel ?? null,
        campaignId: opportunity?.campaign_id ?? null
      };
    }),
    ...bookingLeads
  ];
  const bookings = bookingsRead.rows.map((row: any) => ({
    id: row.id, enquiryId: row.enquiry_id ?? null, status: row.status, startsAt: row.starts_at
  }));
  const acceptedQuotes = acceptedFees.fees.map((fee) => ({
    id: fee.id, quoteId: fee.quoteId, enquiryId: fee.enquiryId, revision: fee.revision,
    status: fee.status, accepted: true, acceptedAt: fee.acceptedAt,
    netFeePence: fee.netPence, voided: fee.voided
  }));
  const touches = touchesRead.rows.map((row: any) => ({
    id: row.id, campaignId: row.campaign_id, channel: row.channel, enquiryId: row.enquiry_id,
    observedAt: row.observed_at, basis: row.basis, kind: row.kind,
    sourceCode: row.source_code, previousSource: row.previous_source,
    correctionReason: row.correction_reason
  }));
  const costs = costsRead.rows.map((row: any) => ({
    period: row.period, campaignId: row.campaign_id,
    channel: campaignChannel.get(row.campaign_id) ?? null, pence: Number(row.pence),
    evidenceRef: row.evidence_ref
  }));
  const sourceHealth = {
    enquiries: !feedRead.unavailable && !feedRead.capped,
    opportunities: !opportunitiesRead.unavailable && !opportunitiesRead.capped,
    bookings: !bookingsRead.unavailable && !bookingsRead.capped,
    acceptedFees: !acceptedFees.unavailable && !acceptedFees.capped,
    touches: !touchesRead.unavailable && !touchesRead.capped,
    costs: !costsRead.unavailable && !costsRead.capped,
    campaigns: !campaignsRead.unavailable && !campaignsRead.capped
  };
  const result = attributeCohort(month, today, 'first_touch', {
    enquiries, bookings, opportunities: opportunities.map((row: any) => ({
      id: row.id, enquiryId: row.source_enquiry_id, stage: row.stage
    })),
    acceptedQuotes, touches, costs, sourceHealth, owner: true
  });
  const unavailable = feedRead.unavailable || opportunitiesRead.unavailable || bookingsRead.unavailable
    || acceptedFees.unavailable || touchesRead.unavailable || costsRead.unavailable || campaignsRead.unavailable;
  const incomplete = unavailable || Object.values(sourceHealth).some((available) => !available);
  return { result, campaigns, touches, costs, month, unavailable, incomplete };
}
