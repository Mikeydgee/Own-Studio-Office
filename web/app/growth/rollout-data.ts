import type { sessionClient } from '../../lib/supabase';
import { prepareCampaign, type CampaignProject } from '../../lib/rollout/f27-campaigns';
import { attributeCohort } from '../../lib/rollout/f28-attribution';
import { londonToday } from '../../lib/rollout/shared';

type Db = Awaited<ReturnType<typeof sessionClient>>;

export async function loadContentData(db: Db, today = londonToday(), projectId?: string, rightsVersion = 'v1', channels = ['website', 'instagram']) {
  const [projectsResult, packsResult, variantsResult, rightsResult, derivativesResult] = await Promise.all([
    db.from('studio_projects').select('id,title,status,completed_on,signoff_status,location,project_type,source_enquiry_id')
      .order('updated_at', { ascending: false }).limit(300),
    db.from('studio_content_pack').select('*').order('created_at', { ascending: false }).limit(50),
    db.from('studio_content_variant').select('*').order('created_at', { ascending: false }).limit(300),
    db.from('studio_asset_right').select('*').limit(500),
    db.from('studio_derivative').select('*').limit(500)
  ]);
  const projects = projectsResult.data ?? [];
  const selectedProject = projects.find((row: any) => row.id === projectId) ?? projects[0] ?? null;
  const project: CampaignProject | null = selectedProject ? {
    id: selectedProject.id, title: selectedProject.title, status: selectedProject.status,
    completedOn: selectedProject.completed_on,
    closeoutApproved: String(selectedProject.signoff_status ?? '').toLowerCase() === 'approved',
    manualSelection: false, service: selectedProject.project_type,
    location: selectedProject.location, broadLocation: selectedProject.location,
    approvedServices: [], approvedLocations: [], facts: [], beforeAfter: [], quotes: [], awards: [],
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
  const preview = selectedProject && project
    ? prepareCampaign(selectedProject.id, rightsVersion, channels, {
      project, rights, derivatives, asOf: today,
      version: existingPack ? Number(existingPack.version) + 1 : 1,
      packId: existingPack?.id ?? null, existingPublications
    })
    : null;
  return { projects, selectedProject, packs, variants, rights, derivatives, preview, rightsVersion, channels };
}

export async function loadAttributionData(db: Db, month: string, today = londonToday()) {
  const [feedResult, opportunitiesResult, bookingsResult, quotesResult, touchesResult, costsResult, campaignsResult] = await Promise.all([
    db.from('studio_enquiry_feed').select('id,reference,contact_name,email,enquiry_type,brief,status,received_at,company,account_status,account_match,recorded_at')
      .order('received_at', { ascending: false }).limit(1000),
    db.from('studio_opportunities').select('id,name,channel,stage,value_pence,source_enquiry_id,campaign_id,created_at').limit(500),
    db.from('studio_bookings').select('id,name,email,starts_at,status,task_id').limit(500),
    db.from('studio_quote_documents').select('id,enquiry_id,version,total_pence,status,sent_on').limit(500),
    db.from('studio_campaign_touch').select('*').order('observed_at', { ascending: false }).limit(1000),
    db.from('studio_campaign_cost').select('*').limit(500),
    db.from('studio_campaigns').select('id,name,channel').limit(200)
  ]);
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
    id: row.id, enquiryId: null, status: row.status, startsAt: row.starts_at
  }));
  const acceptedQuotes = (quotesResult.data ?? [])
    .filter((row: any) => ['accepted', 'won'].includes(String(row.status ?? '').toLowerCase()))
    .map((row: any) => ({
      id: row.id, quoteId: row.id, enquiryId: row.enquiry_id, revision: row.version,
      status: row.status, accepted: true, acceptedAt: row.sent_on,
      netFeePence: row.total_pence, voided: false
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
    acceptedQuotes, touches, costs, owner: true
  });
  return { result, campaigns, touches, costs, month };
}
