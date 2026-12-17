import { isIsoDate, isIsoDateTime, londonDate, safeText, sha256, uniqueBy } from './shared.ts';

export type UpdateChangeKind =
  | 'milestone' | 'current_work' | 'decision' | 'delivery' | 'budget' | 'appointment' | 'delivery_note'
  | 'private_margin' | 'supplier_negotiation' | 'internal_note' | 'draft' | 'provisional_date'
  | 'other_client' | 'other' | string;

export interface UpdateProject {
  id: string;
  title?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  currentStage?: string | null;
  nextStep?: string | null;
  status?: string | null;
  nextAppointmentOn?: string | null;
  nextAppointmentAt?: string | null;
  optedIn?: boolean;
  portalPublished?: boolean;
}

export interface UpdateChange {
  id?: string;
  kind: UpdateChangeKind;
  title?: string | null;
  text?: string | null;
  detail?: string | null;
  note?: string | null;
  occurredAt?: string | null;
  occurredOn?: string | null;
  at?: string | null;
  on?: string | null;
  verified?: boolean;
  clientSafe?: boolean;
  confirmed?: boolean;
  approved?: boolean;
  status?: string | null;
  provisional?: boolean;
  projectId?: string | null;
  clientId?: string | null;
  otherClient?: boolean;
  audienceProjectId?: string | null;
  evidenceRef?: string | null;
  urgent?: boolean;
  deliveryNote?: string | null;
}

export interface UpdateAudienceMember {
  id?: string;
  userId?: string | null;
  name?: string | null;
  email?: string | null;
  projectId?: string | null;
  active?: boolean;
  portalAccess?: boolean;
  revokedAt?: string | null;
  contactValid?: boolean;
}

export interface ChannelDelivery {
  status?: 'queued' | 'sending' | 'sent' | 'delivered' | 'accepted' | 'failed' | 'skipped' | string;
  receiptRef?: string | null;
  audienceHash?: string | null;
  evidenceHash?: string | null;
  deliveredAt?: string | null;
  attemptedAt?: string | null;
  failureReason?: string | null;
}

export interface PreviousDeliveryState {
  evidenceHash?: string | null;
  audienceHash?: string | null;
  email?: ChannelDelivery | null;
  portal?: ChannelDelivery | null;
  channels?: { email?: ChannelDelivery | null; portal?: ChannelDelivery | null } | null;
}

export interface PrepareUpdateContext {
  project?: UpdateProject | null;
  changes?: UpdateChange[];
  audience?: UpdateAudienceMember[];
  selectedAudienceIds?: string[];
  portalRevoked?: string[];
  lastSuccessful?: {
    periodEnd?: string | null;
    publishedAt?: string | null;
    watermark?: string | null;
    evidenceHash?: string | null;
    audienceHash?: string | null;
    channels?: { email?: ChannelDelivery | null; portal?: ChannelDelivery | null } | null;
    email?: ChannelDelivery | null;
    portal?: ChannelDelivery | null;
  } | null;
  previouslyDelivered?: PreviousDeliveryState | null;
  previousDraft?: { periodEnd?: string | null; evidenceHash?: string | null; state?: string | null } | null;
  draftedEvidenceHash?: string | null;
  channelErrors?: { email?: string | null; portal?: string | null } | null;
  verifiedDeliveryNote?: string | null;
  now?: string;
  urgent?: boolean;
  previousVersion?: number | null;
  runAfter?: string;
}

export interface ClientSafeChange {
  kind: string;
  label: string;
  title: string;
  text: string;
  date: string;
  datetime: string;
}

export interface ChannelPlan {
  status: 'ready' | 'already_delivered' | 'queued' | 'failed' | 'skipped_no_audience' | 'skipped_no_access';
  preview: string | null;
  subject: string | null;
  recipients: Array<{ id: string; name: string | null; email: string | null }>;
  audienceHash: string;
  receiptRef?: string | null;
  error?: string | null;
  retryable?: boolean;
  queuedIsNotDelivered?: true;
}

const privateKinds = new Set([
  'private_margin', 'margin', 'supplier_negotiation', 'supplier_negotiations', 'internal_note',
  'internal_notes', 'draft', 'draft_change', 'draft_changes', 'other_client', 'provisional_date', 'unverified'
]);
const allowedKinds = new Set([
  'milestone', 'completed_milestone', 'current_work', 'decision', 'client_decision',
  'delivery', 'delivery_change', 'confirmed_delivery', 'budget', 'budget_change',
  'approved_budget_change', 'appointment', 'next_appointment', 'delivery_note'
]);
const kindLabels: Record<string, string> = {
  milestone: 'Completed milestone',
  completed_milestone: 'Completed milestone',
  current_work: 'Current work',
  decision: 'Client decision',
  client_decision: 'Client decision',
  delivery: 'Delivery update',
  delivery_change: 'Delivery update',
  confirmed_delivery: 'Delivery update',
  budget: 'Approved budget change',
  budget_change: 'Approved budget change',
  approved_budget_change: 'Approved budget change',
  appointment: 'Next appointment',
  next_appointment: 'Next appointment',
  delivery_note: 'Delivery note'
};
const kindOrder = ['milestone', 'completed_milestone', 'current_work', 'decision', 'client_decision',
  'delivery', 'delivery_change', 'confirmed_delivery', 'budget', 'budget_change', 'approved_budget_change',
  'appointment', 'next_appointment', 'delivery_note'];

const normaliseKind = (kind: unknown): string =>
  typeof kind === 'string' ? kind.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';

function changeDay(change: UpdateChange): string | null {
  const raw = change.occurredAt ?? change.occurredOn ?? change.at ?? change.on ?? null;
  if (typeof raw !== 'string') return null;
  if (isIsoDate(raw)) return raw;
  if (isIsoDateTime(raw)) { try { return londonDate(raw); } catch { return null; } }
  return null;
}
function changeInstant(change: UpdateChange): string | null {
  const raw = change.occurredAt ?? change.occurredOn ?? change.at ?? change.on ?? null;
  if (typeof raw === 'string' && isIsoDateTime(raw)) return raw;
  return null;
}

function canonicalKind(kind: string): string {
  if (kind === 'completed_milestone') return 'milestone';
  if (kind === 'client_decision') return 'decision';
  if (kind === 'delivery_change' || kind === 'confirmed_delivery') return 'delivery';
  if (kind === 'budget_change' || kind === 'approved_budget_change') return 'budget';
  if (kind === 'next_appointment') return 'appointment';
  return kind;
}

function sanitiseText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

function previousChannel(context: PrepareUpdateContext, channel: 'email' | 'portal'): ChannelDelivery | null {
  return context.previouslyDelivered?.[channel]
    ?? context.previouslyDelivered?.channels?.[channel]
    ?? context.lastSuccessful?.channels?.[channel]
    ?? context.lastSuccessful?.[channel]
    ?? null;
}

const successfulStatuses = new Set(['sent', 'delivered', 'accepted']);
const queuedStatuses = new Set(['queued', 'sending']);

function previewText(projectTitle: string, periodEnd: string, changes: ClientSafeChange[], nextStep: string | null, greetingName: string, noMaterial: boolean) {
  const lines: string[] = [`Hello ${greetingName},`, ''];
  if (noMaterial) {
    lines.push(`There are no material changes to report for ${projectTitle} this week.`);
    if (nextStep) lines.push('', `Next step: ${nextStep}`);
  } else {
    lines.push(`Here is the latest update for ${projectTitle} (week ending ${periodEnd}).`, '');
    for (const change of changes) lines.push(`• ${kindLabels[change.kind] ?? 'Update'}: ${change.title}${change.text ? ` — ${change.text}` : ''} (${change.date})`);
    if (nextStep) lines.push('', `Next step: ${nextStep}`);
  }
  lines.push('', 'With best wishes,', 'Own. Interior Design');
  return lines.join('\n');
}

/**
 * Prepare separate email and portal previews from a client-safe projection.
 * Private margin, supplier negotiations, internal notes, drafts, other clients
 * and provisional dates are removed before any prose is assembled. Pure.
 */
export function prepareUpdate(
  projectId: string, periodEnd: string, audienceRef: string, context: PrepareUpdateContext = {}
) {
  try {
    if (!safeText(projectId, 120) || !isIsoDate(periodEnd) || !safeText(audienceRef, 160)) {
      return { ok: false as const, code: 'invalid_input', pack: null, channels: null };
    }
    const project = context.project;
    if (!project || project.id !== projectId) {
      return { ok: false as const, code: 'project_not_found', pack: null, channels: null };
    }
    const now = isIsoDateTime(context.now) ? context.now! : (context.now && isIsoDate(context.now) ? `${context.now}T12:00:00.000Z` : new Date().toISOString());
    const nowDay = londonDate(now);
    const lastSuccessful = context.lastSuccessful ?? null;
    const lastWatermark = lastSuccessful?.watermark ?? lastSuccessful?.publishedAt
      ?? (lastSuccessful?.periodEnd ? `${lastSuccessful.periodEnd}T23:59:59.000Z` : null);
    const draftedEvidenceHash = context.draftedEvidenceHash ?? null;

    // 1. Build the client-safe projection before any preview.
    const changes = Array.isArray(context.changes) ? context.changes : [];
    const clientSafe: ClientSafeChange[] = [];
    const excludedPrivateKinds = new Set<string>();
    let otherProjectExcluded = 0;
    let undatedExcluded = 0;
    let futureExcluded = 0;
    for (const change of changes) {
      if (!change || typeof change !== 'object') continue;
      const rawKind = normaliseKind(change.kind);
      const kind = canonicalKind(rawKind);
      if (privateKinds.has(rawKind) || privateKinds.has(kind)) { excludedPrivateKinds.add(rawKind); continue; }
      if (change.otherClient === true) { excludedPrivateKinds.add('other_client'); continue; }
      if (change.clientSafe === false || change.verified === false) { excludedPrivateKinds.add('unverified'); continue; }
      if (change.projectId && change.projectId !== projectId) { otherProjectExcluded += 1; continue; }
      if (change.audienceProjectId && change.audienceProjectId !== projectId) { otherProjectExcluded += 1; continue; }
      if (change.clientId && project.clientId && change.clientId !== project.clientId) { otherProjectExcluded += 1; continue; }
      if (!allowedKinds.has(rawKind) && !allowedKinds.has(kind)) { excludedPrivateKinds.add(rawKind || 'other'); continue; }
      if (change.provisional === true) { excludedPrivateKinds.add('provisional_date'); continue; }
      if (kind === 'budget' && !(change.approved === true || change.status === 'approved')) {
        excludedPrivateKinds.add('unapproved_budget'); continue;
      }
      if ((kind === 'delivery' || kind === 'appointment') && change.confirmed === false) {
        excludedPrivateKinds.add('unconfirmed'); continue;
      }
      if (kind === 'delivery_note' && !(change.verified === true && change.confirmed !== false)) {
        excludedPrivateKinds.add('unverified_delivery_note'); continue;
      }
      const day = changeDay(change);
      if (!day) { undatedExcluded += 1; continue; }
      if (day > periodEnd) { futureExcluded += 1; continue; }
      if (lastWatermark) {
        const watermarkIsDate = isIsoDate(lastWatermark);
        if (watermarkIsDate) { if (day <= lastWatermark) continue; }
        else if (isIsoDateTime(lastWatermark)) {
          const instant = changeInstant(change) ?? `${day}T23:59:59.000Z`;
          if (Date.parse(instant) <= Date.parse(lastWatermark)) continue;
        }
      }
      const rawTitle = sanitiseText(change.title, 140);
      const rawText = sanitiseText(change.text ?? change.detail ?? change.note ?? change.deliveryNote, 600);
      if (!rawTitle && !rawText) continue;
      const title = rawTitle || (kind === 'delivery_note' ? 'Verified delivery note' : kindLabels[kind] ?? 'Update');
      clientSafe.push({
        kind, label: kindLabels[kind] ?? 'Update', title,
        text: rawText, date: day, datetime: changeInstant(change) ?? `${day}T12:00:00.000Z`
      });
    }
    const safeUnique = uniqueBy(clientSafe, (item) => `${item.kind}|${item.date}|${item.title.toLowerCase()}|${item.text.toLowerCase()}`);
    const sorted = safeUnique.sort((a, b) => a.date.localeCompare(b.date) || a.datetime.localeCompare(b.datetime)
      || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || a.title.localeCompare(b.title));
    // Optional verified F19 delivery note, only when explicitly verified.
    const verifiedNote = context.verifiedDeliveryNote && projectId
      ? sanitiseText(context.verifiedDeliveryNote, 400) : '';
    if (verifiedNote && !sorted.some((item) => item.kind === 'delivery_note' && item.text === verifiedNote)) {
      sorted.push({ kind: 'delivery_note', label: kindLabels.delivery_note, title: 'Delivery note',
        text: verifiedNote, date: periodEnd, datetime: `${periodEnd}T12:00:00.000Z` });
    }
    const noMaterialChange = sorted.length === 0;
    const urgent = context.urgent === true || changes.some((change) => change
      && change.urgent === true && change.verified !== false && change.clientSafe !== false
      && allowedKinds.has(normaliseKind(change.kind)) && !privateKinds.has(normaliseKind(change.kind)));

    // 2. Select the intended active audience for this project only.
    const selectedIds = new Set((context.selectedAudienceIds ?? []).filter((id) => typeof id === 'string'));
    const revokedSet = new Set((context.portalRevoked ?? []).filter((id) => typeof id === 'string'));
    const allAudience = (context.audience ?? []).filter((member) => member && member.projectId === projectId);
    const scopedAudience = context.selectedAudienceIds?.length
      ? allAudience.filter((member) => selectedIds.has(member.id ?? member.userId ?? member.email ?? ''))
      : allAudience;
    const activeMembers = scopedAudience.filter((member) => member.active !== false
      && !member.revokedAt && !revokedSet.has(member.id ?? member.userId ?? member.email ?? ''));
    const emailRecipients = activeMembers.filter((member) => member.contactValid !== false
      && typeof member.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email));
    const portalRecipients = activeMembers.filter((member) => member.portalAccess !== false
      && member.revokedAt == null && !revokedSet.has(member.id ?? member.userId ?? member.email ?? '')
      && !(member.email && revokedSet.has(member.email)));
    const audience = emailRecipients.map((member) => ({
      id: String(member.id ?? member.userId ?? member.email ?? ''),
      name: safeText(member.name, 120), email: member.email ?? null,
      portalAccess: portalRecipients.some((item) => (item.id ?? item.userId ?? item.email) === (member.id ?? member.userId ?? member.email))
    }));
    const portalAudience = portalRecipients.map((member) => ({
      id: String(member.id ?? member.userId ?? member.email ?? ''),
      name: safeText(member.name, 120), email: member.email ?? null
    }));
    const emailAudienceHash = sha256({
      projectId, channel: 'email', selectedAudienceIds: [...selectedIds].sort(),
      members: emailRecipients.map((member) => ({
        id: String(member.id ?? member.userId ?? member.email ?? ''),
        email: member.email ?? null
      })).sort((a, b) => a.id.localeCompare(b.id))
    });
    const portalAudienceHash = sha256({
      projectId, channel: 'portal', selectedAudienceIds: [...selectedIds].sort(),
      members: portalRecipients.map((member) => ({
        id: String(member.id ?? member.userId ?? member.email ?? ''),
        email: member.email ?? null
      })).sort((a, b) => a.id.localeCompare(b.id))
    });
    const audienceHash = sha256({ email: emailAudienceHash, portal: portalAudienceHash });
    const evidenceHash = sha256({
      projectId, periodEnd, projectTitle: safeText(project.title, 160),
      nextStep: safeText(project.nextStep, 300), appointment: project.nextAppointmentAt ?? project.nextAppointmentOn ?? null,
      changes: sorted.map((item) => ({ kind: item.kind, title: item.title, text: item.text, date: item.date }))
    });
    const greetingName = safeText(project.clientName, 80)?.split(/\s+/)[0] ?? 'there';
    const projectTitle = safeText(project.title, 160) ?? 'your project';
    const nextStep = safeText(project.nextStep, 300);
    const emailBody = previewText(projectTitle, periodEnd, sorted, nextStep, greetingName, noMaterialChange);
    const subject = noMaterialChange ? `A short check-in on ${projectTitle}` : `Weekly update on ${projectTitle} (${periodEnd})`;
    const portalProjection = {
      title: projectTitle, periodEnd, noMaterialChange,
      intro: noMaterialChange ? 'No material changes this week.' : 'Here are the latest verified project updates.',
      sections: sorted.map((item) => ({ kind: item.kind, label: item.label, title: item.title, text: item.text, date: item.date })),
      nextStep, nextAppointment: project.nextAppointmentOn ?? null,
      nextAppointmentAt: project.nextAppointmentAt ?? null
    };
    const portalPreview = JSON.stringify(portalProjection);

    // 3. Recheck previous channel watermarks independently.
    const prevEmail = previousChannel(context, 'email');
    const prevPortal = previousChannel(context, 'portal');
    const prevEvidence = context.previouslyDelivered?.evidenceHash ?? lastSuccessful?.evidenceHash ?? null;
    const prevAudience = context.previouslyDelivered?.audienceHash ?? lastSuccessful?.audienceHash ?? null;
    const sameEvidence = prevEvidence !== null && prevEvidence === evidenceHash;
    const channelErrors = context.channelErrors ?? {};
    const emailAudienceMatches = prevEmail?.audienceHash
      ? prevEmail.audienceHash === emailAudienceHash
      : prevAudience !== null && prevAudience === audienceHash;
    const portalAudienceMatches = prevPortal?.audienceHash
      ? prevPortal.audienceHash === portalAudienceHash
      : prevAudience !== null && prevAudience === audienceHash;
    const alreadyEmail = Boolean(prevEmail && successfulStatuses.has(String(prevEmail.status))
      && sameEvidence && emailAudienceMatches);
    const alreadyPortal = Boolean(prevPortal && successfulStatuses.has(String(prevPortal.status))
      && sameEvidence && portalAudienceMatches && portalRecipients.length > 0);
    const emailFailed = Boolean(channelErrors.email);
    const portalFailed = Boolean(channelErrors.portal);
    const emailQueued = Boolean(prevEmail && queuedStatuses.has(String(prevEmail.status))
      && sameEvidence && emailAudienceMatches);

    const emailStatus: ChannelPlan['status'] = emailRecipients.length === 0 ? 'skipped_no_audience'
      : alreadyEmail ? 'already_delivered'
        : emailQueued ? 'queued'
          : emailFailed ? 'failed' : 'ready';
    const portalStatus: ChannelPlan['status'] = portalRecipients.length === 0 ? 'skipped_no_access'
      : alreadyPortal ? 'already_delivered'
        : portalFailed ? 'failed' : 'ready';

    const emailPlan: ChannelPlan = {
      status: emailStatus, preview: emailRecipients.length ? emailBody : null, subject,
      recipients: emailRecipients.map((member) => ({
        id: String(member.id ?? member.userId ?? member.email ?? ''),
        name: safeText(member.name, 120), email: member.email ?? null
      })),
      audienceHash: emailAudienceHash,
      receiptRef: alreadyEmail ? prevEmail?.receiptRef ?? null : null,
      error: emailFailed ? safeText(channelErrors.email, 300) : null,
      retryable: emailStatus === 'failed',
      queuedIsNotDelivered: true as const
    };
    const portalPlan: ChannelPlan = {
      status: portalStatus,
      preview: portalRecipients.length ? portalPreview : null,
      subject: null,
      recipients: portalAudience,
      audienceHash: portalAudienceHash,
      receiptRef: alreadyPortal ? prevPortal?.receiptRef ?? null : null,
      error: portalFailed ? safeText(channelErrors.portal, 300) : null,
      retryable: portalStatus === 'failed'
    };
    const successfulChannels: string[] = [];
    if (alreadyEmail) successfulChannels.push('email');
    if (alreadyPortal) successfulChannels.push('portal');
    const channelsToSend: string[] = [];
    if (emailStatus === 'ready') channelsToSend.push('email');
    if (portalStatus === 'ready') channelsToSend.push('portal');
    const failedChannels: string[] = [];
    if (emailStatus === 'failed') failedChannels.push('email');
    if (portalStatus === 'failed') failedChannels.push('portal');
    const retryOnlyFailedChannels: string[] = [];
    if (alreadyEmail && !alreadyPortal && (portalStatus === 'ready' || portalStatus === 'failed')) retryOnlyFailedChannels.push('portal');
    if (alreadyPortal && !alreadyEmail && (emailStatus === 'ready' || emailStatus === 'failed')) retryOnlyFailedChannels.push('email');
    const duplicateSuppressed = alreadyEmail || alreadyPortal;
    const approvalReset = Boolean(draftedEvidenceHash && draftedEvidenceHash !== evidenceHash);
    const previousDraft = context.previousDraft ?? null;
    const staleUnsentDraft = Boolean(previousDraft && previousDraft.state === 'draft'
      && previousDraft.evidenceHash && previousDraft.evidenceHash !== evidenceHash);
    const version = Number.isInteger(context.previousVersion) && context.previousVersion! >= 0
      ? context.previousVersion! + 1 : 1;
    const packState = urgent ? 'urgent_review' : noMaterialChange ? 'optional_check_in' : 'review';
    const watermarks = {
      email: emailStatus === 'already_delivered' || (successfulChannels.includes('email')) ? null : null,
      portal: portalStatus === 'already_delivered' || (successfulChannels.includes('portal')) ? null : null
    };
    return {
      ok: true as const,
      pack: {
        id: `update-${sha256({ projectId, periodEnd, version, evidenceHash }).slice(0, 24)}`,
        projectId, periodEnd, audienceRef, version, state: packState,
        evidenceHash, audienceHash, noMaterialChange, urgent, immediateDecision: urgent,
        requiresOwnerApproval: true as const,
        autoSent: false as const,
        stateCheck: { urgent, noMaterialChange }
      },
      projection: {
        projectId, projectTitle, periodEnd, changes: sorted,
        excludedPrivateKinds: [...excludedPrivateKinds], otherProjectExcluded,
        undatedExcluded, futureExcluded, nextStep,
        nextAppointmentOn: project.nextAppointmentOn ?? null,
        nextAppointmentAt: project.nextAppointmentAt ?? null
      },
      channels: { email: emailPlan, portal: portalPlan },
      deliveryChecks: {
        recheckRequiredAtDelivery: true as const,
        audienceHash, emailAudienceHash, portalAudienceHash, audience, portalAudience,
        revokedPortalCount: scopedAudience.length - portalRecipients.length,
        changedSinceDraft: approvalReset
      },
      watermarks: {
        email: emailPlan.status === 'ready' || emailPlan.status === 'failed' ? (lastSuccessful?.periodEnd ?? null) : periodEnd,
        portal: portalPlan.status === 'ready' || portalPlan.status === 'failed' ? (lastSuccessful?.periodEnd ?? null) : periodEnd
      },
      approvalReset, requiresFreshApproval: approvalReset,
      duplicateSuppressed, successfulChannels, channelsToSend, failedChannels,
      retryOnlyFailedChannels: [...new Set(retryOnlyFailedChannels)],
      queuedIsNotDelivered: true as const,
      staleUnsentDraft,
      scheduleKey: 'weekly-thursday-14-london',
      sourceRefs: sorted.map((item) => `${item.kind}:${item.date}:${item.title}`)
    };
  } catch {
    return { ok: false as const, code: 'invalid_input', pack: null, channels: null };
  }
}
