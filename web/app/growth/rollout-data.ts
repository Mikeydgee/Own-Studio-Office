import type { sessionClient } from '../../lib/supabase';
import { loadAcceptedFees } from '../../lib/rollout/accepted-fees.ts';
import { prepareCampaign, type CampaignProject } from '../../lib/rollout/f27-campaigns.ts';
import { attributeCohort } from '../../lib/rollout/f28-attribution.ts';
import { anyUnhealthy, readRows } from '../../lib/rollout/reads.ts';
import { londonToday } from '../../lib/rollout/shared.ts';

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
  const projectsRead = readRows<any>(projectsResult, 300);
  const packsRead = readRows<any>(packsResult, 50);
  const variantsRead = readRows<any>(variantsResult, 300);
  const rightsRead = readRows<any>(rightsResult, 500);
  const derivativesRead = readRows<any>(derivativesResult, 500);
  const projects = projectsRead.rows;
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
  const preview = selectedProject && project
    ? prepareCampaign(selectedProject.id, rightsVersion, channels, {
      project, rights, derivatives, asOf: today,
      version: existingPack ? Number(existingPack.version) + 1 : 1,
      packId: existingPack?.id ?? null, existingPublications
    })
    : null;
  const unavailable = projectsRead.unavailable || packsRead.unavailable || variantsRead.unavailable
    || rightsRead.unavailable || derivativesRead.unavailable;
  const incomplete = unavailable || anyUnhealthy(projectsRead, packsRead, variantsRead, rightsRead, derivativesRead);
  return {
    projects, selectedProject, packs, variants, rights, derivatives, preview, rightsVersion, channels,
    unavailable, incomplete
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
