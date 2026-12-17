import { authoriseUse, type AssetRightRecord, type DerivativeRecord } from './f25-rights.ts';
import { addDays, isIsoDate, londonDate, safeText, sha256 } from './shared.ts';

export interface CampaignFact {
  key: string;
  label?: string | null;
  value: string;
  sourceRef: string;
  approved?: boolean;
}

export interface BeforeAfterPair {
  beforeHash: string;
  afterHash: string;
  room?: string | null;
  roomIdentity?: string | null;
  viewpointConfirmed?: boolean;
  sameRoom?: boolean;
  approved?: boolean;
}

export interface CampaignQuote {
  text: string;
  client?: string | null;
  sourceRef?: string | null;
  approved?: boolean;
}

export interface CampaignAward {
  title: string;
  sourceRef?: string | null;
  verified?: boolean;
}

export interface CampaignProject {
  id: string;
  title: string;
  status?: string | null;
  completedOn?: string | null;
  closeoutApproved?: boolean;
  manualSelection?: boolean;
  service?: string | null;
  serviceApproved?: boolean;
  location?: string | null;
  broadLocation?: string | null;
  approvedServices?: string[];
  approvedLocations?: string[];
  challenge?: string | null;
  outcome?: string | null;
  outcomeSourceRef?: string | null;
  facts?: CampaignFact[];
  beforeAfter?: BeforeAfterPair[];
  quotes?: CampaignQuote[];
  awards?: CampaignAward[];
  visualReview?: Record<string, { approved?: boolean; room?: string | null; viewpointConfirmed?: boolean }>;
}

export interface CampaignApproval {
  channel: string;
  kind?: string | null;
  contentHash: string;
  approvalRef?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
}

export interface CampaignPublication {
  channel: string;
  publishKey: string;
  kind?: string | null;
  url?: string | null;
  receipt?: string | null;
  publishedAt?: string | null;
  distributionDate?: string | null;
  campaignTag?: string | null;
}

export interface PrepareCampaignContext {
  project?: CampaignProject | null;
  packId?: string | null;
  version?: number;
  rights?: AssetRightRecord[];
  assetRights?: AssetRightRecord[];
  derivatives?: DerivativeRecord[];
  approval?: CampaignApproval | null;
  approvals?: CampaignApproval[];
  editing?: boolean | { textChanged?: boolean; assetChanged?: boolean; channelChanged?: boolean; timeChanged?: boolean };
  providerAvailable?: Record<string, boolean>;
  existingPublications?: CampaignPublication[];
  previousPack?: { id: string; version: number; variants?: Array<{ channel: string; kind?: string; body: string; assetHashes?: string[] }> } | null;
  asOf?: string | Date;
  modelProse?: string | null;
  requestedQuote?: string | null;
  approvedServiceTerms?: string[];
  approvedLocationTerms?: string[];
}

export interface CampaignVariant {
  id: string;
  channel: string;
  kind: string;
  title: string;
  body: string;
  assetHashes: string[];
  citations: string[];
  rightsExpiry: string[];
  length: number;
  lengthLimit: number;
  issues: Array<{ code: string; message: string }>;
  state: 'draft' | 'approved' | 'export_only' | 'published' | 'blocked';
  supported: boolean;
  publishable: boolean;
  approvalRef: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  scheduledAt: string | null;
  publicationRef: string | null;
  publicationUrl: string | null;
  distributionDate: string | null;
  campaignTag: string | null;
  publishKey: string;
  contentHash: string;
  alreadyPublished: boolean;
}

export interface PrepareCampaignResult {
  ok: boolean;
  error?: string;
  projectId: string | null;
  packId: string | null;
  version: number;
  sourceHash: string | null;
  variants: CampaignVariant[];
  previews: CampaignVariant[];
  issues: Array<{ code: string; message: string; channel?: string; kind?: string }>;
  blocked: boolean;
  publishKeys: string[];
  requiresApproval: true;
  releaseCalendar: Array<{ channel: string; suggestedOn: string; note: string }>;
  editingResetsApproval: boolean;
  asOf: string | null;
}

const supportedChannels = new Set(['website', 'instagram', 'pinterest', 'google_business']);
const lengthLimits: Record<string, number> = {
  case_study: 12_000, search_title: 60, search_description: 155, release_calendar: 1_000,
  instagram: 2_200, pinterest: 500, gbp_update: 1_500, alt_text: 125, export_pack: 20_000
};
const unsafeLocationPattern = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b|\b(street|road|avenue|lane|drive|close|court|terrace|place)\b/i;
const claimPattern = /\b(award[- ]winning|best in class|number one|#1|guaranteed|guarantee|voted|accredited)\b/i;

function channelKey(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'google' || normalized === 'gbp') return 'google_business';
  return normalized;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (Number.isFinite(Date.parse(value))) return londonDate(value);
  return null;
}

/**
 * F27 — Marketing pack and publishing review.
 * Builds channel previews from verified project facts and rights-cleared assets.
 * Approval is per destination and exact content version. Unsupported channels
 * export only; a download is not a publication.
 */
export function prepareCampaign(
  projectId: string,
  rightsVersion: string,
  channels: string[],
  context: PrepareCampaignContext = {}
): PrepareCampaignResult {
  const empty: PrepareCampaignResult = {
    ok: false, projectId: null, packId: null, version: 1, sourceHash: null, variants: [], previews: [],
    issues: [], blocked: false, publishKeys: [], requiresApproval: true, releaseCalendar: [],
    editingResetsApproval: false, asOf: null
  };
  const project = context.project;
  if (!project || project.id !== projectId || typeof projectId !== 'string' || !projectId.trim()) return { ...empty, error: 'project_not_found' };
  if (typeof rightsVersion !== 'string' || !rightsVersion.trim()) return { ...empty, projectId, error: 'rights_version_required' };
  if (!Array.isArray(channels) || !channels.length) return { ...empty, projectId, error: 'channels_required' };
  const asOfCandidate = context.asOf instanceof Date ? (Number.isFinite(context.asOf.getTime()) ? londonDate(context.asOf) : null)
    : typeof context.asOf === 'string' && isIsoDate(context.asOf) ? context.asOf : londonDate(new Date());
  const asOf: string = asOfCandidate ?? londonDate(new Date());
  const version = Number.isSafeInteger(context.version) && context.version! > 0 ? context.version! : 1;
  const packId = safeText(context.packId, 120) ?? `pack:${sha256({ projectId, rightsVersion, version }).slice(0, 24)}`;
  const eligible = Boolean(project.completedOn && isIsoDate(project.completedOn.slice(0, 10))) || project.closeoutApproved === true || project.manualSelection === true;
  if (!eligible) return { ...empty, projectId, packId, version, asOf, error: 'project_not_eligible' };

  const issues: PrepareCampaignResult['issues'] = [];
  const addIssue = (code: string, message: string, extra: { channel?: string; kind?: string } = {}) => {
    if (!issues.some((row) => row.code === code && row.channel === extra.channel && row.kind === extra.kind)) {
      issues.push({ code, message, ...extra });
    }
  };

  const approvedFacts = (project.facts ?? []).filter((fact) => fact.approved === true && safeText(fact.sourceRef, 300) && safeText(fact.value, 1000));
  const approvedQuotes = (project.quotes ?? []).filter((quote) => quote.approved === true && safeText(quote.sourceRef, 300) && safeText(quote.text, 1000));
  if (context.requestedQuote) {
    const requested = context.requestedQuote.trim().toLowerCase();
    if (!approvedQuotes.some((quote) => quote.text.trim().toLowerCase() === requested)) {
      addIssue('unsupported_quote', 'A client quote needs approval and a source reference before it can be used.');
    }
  }
  for (const award of project.awards ?? []) {
    if (!award.verified || !safeText(award.sourceRef, 300)) addIssue('unsupported_award', `Award "${award.title}" is not verified with a source.`);
  }
  const verifiedAwards = (project.awards ?? []).filter((award) => award.verified === true && safeText(award.sourceRef, 300));
  const outcomeVerified = Boolean(project.outcome && safeText(project.outcomeSourceRef, 300));
  if (project.outcome && !outcomeVerified) addIssue('unsupported_outcome', 'The project outcome needs a verified source before publication.');
  if (context.modelProse && claimPattern.test(context.modelProse)) addIssue('unsupported_claim', 'The draft contains a claim that is not supported by approved facts.');

  const approvedServiceTerms = context.approvedServiceTerms ?? project.approvedServices ?? [];
  const service = safeText(project.service, 120);
  if (service && approvedServiceTerms.length && !approvedServiceTerms.some((term) => term.toLowerCase() === service.toLowerCase())) {
    addIssue('disallowed_service', `Service "${service}" is not in the approved service terms.`);
  } else if (service && claimPattern.test(service)) {
    addIssue('unsupported_claim', 'The service name contains an unsupported claim.');
  }
  const candidateLocation = safeText(project.broadLocation, 120) ?? safeText(project.location, 120);
  const approvedLocationTerms = context.approvedLocationTerms ?? project.approvedLocations ?? [];
  let broadLocation: string | null = null;
  if (candidateLocation) {
    if (unsafeLocationPattern.test(candidateLocation) || (project.broadLocation && project.broadLocation !== candidateLocation)) {
      addIssue('disallowed_location', 'Use a broad location term, not a street address or postcode.');
    } else if (approvedLocationTerms.length && !approvedLocationTerms.some((term) => term.toLowerCase() === candidateLocation.toLowerCase())) {
      addIssue('disallowed_location', `Location "${candidateLocation}" is not in the approved location terms.`);
    } else {
      broadLocation = candidateLocation;
    }
  }

  const visualReview = project.visualReview ?? {};
  const assetHashes = new Set<string>();
  for (const pair of project.beforeAfter ?? []) {
    const room = safeText(pair.roomIdentity, 120) ?? safeText(pair.room, 120);
    const sameRoom = pair.sameRoom !== false && Boolean(room) && pair.viewpointConfirmed === true;
    if (!sameRoom || pair.approved === false || (pair.beforeHash && visualReview[pair.beforeHash]?.approved === false)
      || (pair.afterHash && visualReview[pair.afterHash]?.approved === false)) {
      addIssue('mixed_room_images', 'Before and after images need a confirmed room, viewpoint and visual review.');
      continue;
    }
    if (pair.beforeHash) assetHashes.add(pair.beforeHash.trim().toLowerCase());
    if (pair.afterHash) assetHashes.add(pair.afterHash.trim().toLowerCase());
  }
  const approvedDerivatives = (context.derivatives ?? []).filter((derivative) => derivative.projectId === projectId
    && derivative.reviewState === 'approved' && derivative.metadataStripped && safeText(derivative.assetHash, 128));
  for (const derivative of approvedDerivatives) assetHashes.add(derivative.assetHash.trim().toLowerCase());
  if (!approvedDerivatives.length && !(project.beforeAfter ?? []).length && context.derivatives?.length) {
    addIssue('rights_not_cleared', 'Only approved rights-cleared derivatives can be used.');
  }

  const editingFlag = context.editing === true || Boolean(context.editing && (context.editing.textChanged || context.editing.assetChanged || context.editing.channelChanged || context.editing.timeChanged));
  const approvals = context.approval ? [context.approval, ...(context.approvals ?? [])] : (context.approvals ?? []);
  const rights = context.rights ?? context.assetRights ?? [];
  const existingPublications = context.existingPublications ?? [];
  const factualText = [
    project.title,
    service ?? '',
    broadLocation ?? '',
    ...approvedFacts.map((fact) => fact.value),
    outcomeVerified ? project.outcome ?? '' : '',
    ...approvedQuotes.map((quote) => quote.text),
    ...verifiedAwards.map((award) => award.title)
  ].filter(Boolean).join(' ');

  const buildBody = (kind: string): { title: string; body: string } => {
    const serviceText = service ? service : 'interior design';
    const placeText = broadLocation ? ` in ${broadLocation}` : '';
    const factLines = approvedFacts.map((fact) => `- ${fact.label ? `${fact.label}: ` : ''}${fact.value}`).join('\n');
    const quoteLines = approvedQuotes.map((quote) => `“${quote.text}”${quote.client ? ` — ${quote.client}` : ''}`).join('\n');
    const awardLines = verifiedAwards.map((award) => `- ${award.title}`).join('\n');
    if (kind === 'search_title') {
      return { title: 'Search title', body: `${project.title} | ${serviceText}${placeText}`.slice(0, 60) };
    }
    if (kind === 'search_description') {
      return { title: 'Search description', body: `A ${serviceText} project${placeText}: ${approvedFacts[0]?.value ?? 'a considered interior by Own. Interior Design.'}`.slice(0, 155) };
    }
    if (kind === 'instagram') {
      const body = [`${project.title} — ${serviceText}${placeText}.`, project.challenge && approvedFacts.some((fact) => fact.key === 'challenge') ? project.challenge : '', factLines, quoteLines, '#interiordesign #owninteriordesign'].filter(Boolean).join('\n\n');
      return { title: 'Instagram caption', body };
    }
    if (kind === 'pinterest') {
      return { title: 'Pinterest description', body: `${project.title}: ${serviceText}${placeText}. ${approvedFacts[0]?.value ?? 'A considered interior design project.'}`.slice(0, 500) };
    }
    if (kind === 'gbp_update') {
      return { title: 'Google Business Profile update', body: `${project.title} — ${serviceText}${placeText}.\n\n${approvedFacts.map((fact) => fact.value).join(' ')}${outcomeVerified && project.outcome ? ` ${project.outcome}` : ''}`.slice(0, 1500) };
    }
    if (kind === 'alt_text') {
      return { title: 'Image alt text', body: `${project.title}, ${serviceText}${placeText}${(project.beforeAfter ?? []).length ? ' before and after views' : ''}`.slice(0, 125) };
    }
    if (kind === 'release_calendar') {
      const dates = channels.map((channel) => `${channelKey(channel)}: ${addDays(asOf, 7)}`).join('\n');
      return { title: 'Release calendar', body: `Suggested release window:\n${dates}` };
    }
    const sections = [
      `# ${project.title}`,
      `${serviceText}${placeText}.`,
      project.challenge && approvedFacts.some((fact) => fact.key === 'challenge') ? `## The challenge\n${project.challenge}` : '',
      approvedFacts.length ? `## Approved project facts\n${factLines}` : '',
      outcomeVerified && project.outcome ? `## The outcome\n${project.outcome}` : '',
      quoteLines ? `## Client view\n${quoteLines}` : '',
      awardLines ? `## Recognition\n${awardLines}` : '',
      broadLocation ? `## Location\n${broadLocation}` : '',
      '## Sources\n' + [...approvedFacts.map((fact) => fact.sourceRef), ...approvedQuotes.map((quote) => quote.sourceRef!), ...verifiedAwards.map((award) => award.sourceRef!), ...(outcomeVerified && project.outcomeSourceRef ? [project.outcomeSourceRef] : [])].filter(Boolean).map((ref) => `- ${ref}`).join('\n')
    ];
    return { title: 'Case study', body: sections.filter(Boolean).join('\n\n') };
  };

  const variants: CampaignVariant[] = [];
  const previews: CampaignVariant[] = [];
  const publishKeys: string[] = [];
  for (const rawChannel of channels) {
    if (typeof rawChannel !== 'string' || !rawChannel.trim()) continue;
    const requested = rawChannel.trim();
    const channel = channelKey(requested);
    const supported = supportedChannels.has(channel);
    const kinds = channel === 'website'
      ? ['case_study', 'search_title', 'search_description', 'alt_text', 'release_calendar']
      : channel === 'instagram' ? ['instagram']
        : channel === 'pinterest' ? ['pinterest']
          : channel === 'google_business' ? ['gbp_update']
            : ['export_pack'];
    for (const kind of kinds) {
      const localIssues: Array<{ code: string; message: string }> = [];
      if (!supported) localIssues.push({ code: 'export_only', message: 'No approved publishing connector exists for this channel. Export the pack instead.' });
      const rightsExpiry: string[] = [];
      let assetCleared = true;
      for (const hash of assetHashes) {
        const matchedRight = rights.find((row) => row.assetHash.toLowerCase() === hash && row.state !== 'withdrawn' && !row.revokedAt);
        const decision = authoriseUse(hash, 'marketing', channel === 'google_business' ? 'google_business' : channel, asOf, {
          rights, derivative: approvedDerivatives.find((row) => row.assetHash.toLowerCase() === hash) ?? null
        });
        if (!decision.allowed) {
          assetCleared = false;
          localIssues.push({ code: 'rights_not_cleared', message: `Asset ${hash.slice(0, 10)} has no permission for ${channel}: ${decision.code}.` });
        } else if (decision.allowedUntil) rightsExpiry.push(decision.allowedUntil);
        if (matchedRight?.allowedUntil) rightsExpiry.push(matchedRight.allowedUntil);
      }
      if (kind === 'case_study' && !approvedFacts.length && !outcomeVerified) {
        localIssues.push({ code: 'no_approved_facts', message: 'The case study needs at least one approved fact or verified outcome.' });
      }
      if (kind === 'alt_text' && !assetHashes.size) {
        localIssues.push({ code: 'no_cleared_assets', message: 'Alt text needs a rights-cleared derivative.' });
      }
      const { title, body } = buildBody(kind);
      const limit = lengthLimits[kind] ?? 12_000;
      if (body.length > limit) localIssues.push({ code: 'too_long', message: `${title} is ${body.length} characters; the limit is ${limit}.` });
      const bodyClaims = claimPattern.test(body);
      const unsupportedBodyClaim = bodyClaims && !factualText.toLowerCase().includes(body.match(claimPattern)?.[0]?.toLowerCase() ?? '');
      if (unsupportedBodyClaim) localIssues.push({ code: 'unsupported_claim', message: 'The draft contains a claim without an approved source.' });
      const hashes = [...assetHashes].sort();
      const contentHash = sha256({ channel, kind, body, assetHashes: hashes, rightsVersion, version });
      const publishKey = sha256({ packId, channel, kind, version, contentHash }).slice(0, 32);
      const matchingApproval = approvals.find((approval) => channelKey(approval.channel) === channel
        && (!approval.kind || approval.kind === kind) && approval.contentHash === contentHash);
      const editingReset = editingFlag && approvals.some((approval) => channelKey(approval.channel) === channel && (!approval.kind || approval.kind === kind));
      if (editingReset) localIssues.push({ code: 'approval_reset_after_edit', message: 'Editing text, asset, channel or time reset approval.' });
      const staleApproval = approvals.find((approval) => channelKey(approval.channel) === channel && (!approval.kind || approval.kind === kind) && approval.contentHash !== contentHash);
      if (staleApproval && !matchingApproval) localIssues.push({ code: 'approval_stale', message: 'The approved content version no longer matches this variant.' });
      const providerAvailable = supported ? context.providerAvailable?.[channel] !== false : false;
      const blockingCodes = ['rights_not_cleared', 'unsupported_claim', 'unsupported_quote', 'unsupported_award', 'unsupported_outcome', 'mixed_room_images', 'disallowed_location', 'disallowed_service'];
      const globalBlocking = issues.some((issue) => blockingCodes.includes(issue.code));
      const localBlocking = !assetCleared || localIssues.some((issue) => blockingCodes.includes(issue.code));
      let state: CampaignVariant['state'] = 'draft';
      if (!supported) state = 'export_only';
      else if (localBlocking || globalBlocking) state = 'blocked';
      else if (matchingApproval && !editingReset) state = providerAvailable ? 'approved' : 'export_only';
      const existing = existingPublications.find((publication) => channelKey(publication.channel) === channel
        && publication.publishKey === publishKey && (publication.kind === kind || !publication.kind));
      let alreadyPublished = false;
      if (existing && supported && !localBlocking && !globalBlocking) {
        alreadyPublished = true;
        state = 'published';
      }
      for (const issue of localIssues) addIssue(issue.code, issue.message, { channel, kind });
      const variant: CampaignVariant = {
        id: `variant:${publishKey.slice(0, 24)}`, channel, kind, title, body,
        assetHashes: hashes, citations: [...new Set([
          ...approvedFacts.map((fact) => fact.sourceRef),
          ...approvedQuotes.map((quote) => quote.sourceRef!),
          ...verifiedAwards.map((award) => award.sourceRef!),
          ...(outcomeVerified && project.outcomeSourceRef ? [project.outcomeSourceRef] : [])
        ])].sort(),
        rightsExpiry: [...new Set(rightsExpiry)].sort(), length: body.length, lengthLimit: limit, issues: localIssues,
        state, supported, publishable: supported && providerAvailable && assetCleared && !localIssues.some((issue) => issue.code === 'rights_not_cleared'),
        approvalRef: state === 'approved' || state === 'published' ? matchingApproval?.approvalRef ?? `approval:${publishKey.slice(0, 16)}` : null,
        approvedBy: state === 'approved' || state === 'published' ? matchingApproval?.approvedBy ?? null : null,
        approvedAt: state === 'approved' || state === 'published' ? matchingApproval?.approvedAt ?? null : null,
        scheduledAt: state === 'approved' || state === 'published' ? context.approvals?.find((row) => row.contentHash === contentHash)?.approvedAt ?? null : null,
        publicationRef: alreadyPublished ? existing?.receipt ?? existing?.url ?? existing?.publishKey ?? null : null,
        publicationUrl: alreadyPublished ? existing?.url ?? null : null,
        distributionDate: alreadyPublished ? existing?.distributionDate ?? existing?.publishedAt ?? null : null,
        campaignTag: alreadyPublished ? existing?.campaignTag ?? channel : channel,
        publishKey, contentHash, alreadyPublished
      };
      variants.push(variant);
      if (variant.kind !== 'release_calendar') previews.push(variant);
      if (state !== 'published') publishKeys.push(publishKey);
    }
  }

  const releaseCalendar = [-1, 0, 7].map((offset, index) => ({
    channel: channels[index] ? channelKey(channels[index]) : 'website',
    suggestedOn: addDays(asOf, offset),
    note: index === 0 ? 'Internal preview and approval' : index === 1 ? 'Approved website release window' : 'Follow-up distribution after approval'
  }));
  const blocked = variants.some((variant) => variant.state === 'blocked');
  return {
    ok: true, projectId, packId, version,
    sourceHash: sha256({ projectId, rightsVersion, version, facts: approvedFacts, quotes: approvedQuotes }).slice(0, 64),
    variants, previews, issues, blocked, publishKeys, requiresApproval: true, releaseCalendar,
    editingResetsApproval: editingFlag, asOf
  };
}
