import {
  addDays, isIsoDate, isIsoDateTime, londonDate, nextWorkingDay, safeText, sha256
} from './shared.ts';

export interface AftercareHandover {
  revision: number;
  acceptedAt?: string | null;
  completedOn?: string | null;
  state?: 'accepted' | 'draft' | 'pending' | 'superseded' | string | null;
  clientUserId?: string | null;
}

export interface AftercareCompletion {
  verifiedOn?: string | null;
  eventId?: string | null;
  verified?: boolean;
}

export interface AftercareCycle {
  id?: string;
  projectId?: string;
  handoverRevision?: number | null;
  anchorOn?: string;
  reason?: string;
  state?: 'active' | 'paused' | 'suppressed' | 'complete' | string;
  nextCheck?: string | null;
}

export interface AftercareDraft {
  id: string;
  purpose?: string | null;
  dueOn?: string | null;
  state?: string | null;
  handoverRevision?: number | null;
  projectId?: string | null;
}

export interface AftercareIssue {
  id: string;
  description?: string | null;
  closedAt?: string | null;
}

export interface PlanAftercareContext {
  handover?: AftercareHandover | null;
  completion?: AftercareCompletion | null;
  existingCycle?: AftercareCycle | null;
  existingDrafts?: AftercareDraft[];
  openSnags?: AftercareIssue[];
  complaints?: AftercareIssue[];
  optOut?: boolean;
  clientRepliedAt?: string | null;
  contactCheckedAt?: string | null;
  contactPermission?: boolean;
  referralPolicyAllowed?: boolean;
  praise?: string | null;
  existingTasks?: Array<{ key: string; id?: string; taskRef?: string }>;
  duplicateCompletionEvents?: number;
  asOf?: string | Date;
}

export interface AftercareCheckpoint {
  purpose: 'check_in' | 'feedback';
  dueOn: string;
  state: 'scheduled' | 'due' | 'suppressed' | 'paused' | 'draft_exists';
  reason: string | null;
  existingDraftId: string | null;
  invitation: string | null;
}

export interface PlanAftercareResult {
  ok: boolean;
  state: 'active' | 'paused' | 'suppressed' | 'pending' | 'complete' | 'invalid';
  reason: string | null;
  projectId: string | null;
  revision: number | null;
  cycleId: string | null;
  action: 'create' | 'unchanged' | 'supersede' | 'none';
  supersedesId: string | null;
  anchorOn: string | null;
  anchorReason: 'handover' | 'legacy_completion' | null;
  checkpoints: AftercareCheckpoint[];
  nextCheck: string | null;
  internalServiceTasks: Array<{ key: string; issueId: string; status: 'open' | 'existing'; taskRef: string | null; reason: string }>;
  retiredDraftIds: string[];
  existingDraftIds: string[];
  referralAllowed: boolean;
  referralDeniedReason: string | null;
  publicationRightsInferred: false;
  duplicateCompletionIgnored: number;
  events: Array<{ kind: string; at: string; purpose?: string; issueId?: string }>;
  asOf: string | null;
}

function dateValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (isIsoDateTime(value)) return londonDate(value);
  if (Number.isFinite(Date.parse(value))) return londonDate(value);
  return null;
}

const checkInInvitation = 'Hello, we hope the space is settling in well. Is there anything you would like us to check or adjust? We are happy to help.';
const feedbackInvitation = 'Hello, thank you for choosing Own. Interior Design. If you have a moment, we would welcome your honest feedback about the process and the finished space. Every reply helps us improve, whatever your experience.';

/**
 * F26 — Aftercare, feedback and referrals.
 * One active cycle per project. An accepted handover revision is preferred;
 * verified completion is used only for legacy projects with no named handover.
 */
export function planAftercare(
  projectId: string,
  revision: number,
  asOf: string | Date,
  context: PlanAftercareContext = {}
): PlanAftercareResult {
  const empty: PlanAftercareResult = {
    ok: false, state: 'invalid', reason: null, projectId: null, revision: null, cycleId: null,
    action: 'none', supersedesId: null, anchorOn: null, anchorReason: null, checkpoints: [],
    nextCheck: null, internalServiceTasks: [], retiredDraftIds: [], existingDraftIds: [],
    referralAllowed: false, referralDeniedReason: null, publicationRightsInferred: false,
    duplicateCompletionIgnored: 0, events: [], asOf: null
  };
  if (typeof projectId !== 'string' || !projectId.trim() || !Number.isSafeInteger(revision) || revision < 0) {
    return { ...empty, reason: 'invalid_input' };
  }
  const today = asOf instanceof Date ? (Number.isFinite(asOf.getTime()) ? londonDate(asOf) : null) : dateValue(asOf);
  if (!today) return { ...empty, projectId, revision, reason: 'invalid_as_of' };

  const handover = context.handover ?? null;
  let anchorOn: string | null = null;
  let anchorReason: 'handover' | 'legacy_completion' | null = null;
  let handoverRevision: number | null = null;
  if (handover) {
    if (handover.revision !== revision) return { ...empty, projectId, revision, state: 'suppressed', reason: 'handover_revision_mismatch', asOf: today };
    if (!['accepted', undefined].includes(String(handover.state ?? 'accepted').toLowerCase())) {
      return { ...empty, projectId, revision, state: 'pending', reason: 'handover_not_accepted', asOf: today };
    }
    anchorOn = dateValue(handover.completedOn ?? handover.acceptedAt);
    if (!anchorOn) return { ...empty, projectId, revision, state: 'pending', reason: 'handover_date_missing', asOf: today };
    anchorReason = 'handover';
    handoverRevision = handover.revision;
  } else if (context.completion?.verified && dateValue(context.completion.verifiedOn)) {
    anchorOn = dateValue(context.completion.verifiedOn);
    anchorReason = 'legacy_completion';
    handoverRevision = null;
  } else {
    return { ...empty, projectId, revision, state: 'pending', reason: 'no_anchor', asOf: today };
  }

  if (!anchorOn) return { ...empty, projectId, revision, state: 'pending', reason: 'no_anchor', asOf: today };
  const cycleKey = sha256({ projectId, handoverRevision, anchorOn, reason: anchorReason }).slice(0, 32);
  const existing = context.existingCycle;
  let action: PlanAftercareResult['action'] = 'create';
  let supersedesId: string | null = null;
  let cycleId = `aftercare:${cycleKey}`;
  if (existing && existing.state === 'active') {
    const sameAnchor = existing.anchorOn === anchorOn && (existing.handoverRevision ?? null) === handoverRevision;
    if (sameAnchor) {
      action = 'unchanged';
      cycleId = safeText(existing.id, 120) ?? `aftercare:${cycleKey}`;
    } else {
      action = 'supersede';
      supersedesId = safeText(existing.id, 120) ?? null;
      cycleId = `aftercare:${cycleKey}`;
    }
  }
  const duplicateCompletionIgnored = Math.max(0, (context.duplicateCompletionEvents ?? 1) - 1);

  const allDrafts = context.existingDrafts ?? [];
  const matchingDrafts = action === 'unchanged' ? allDrafts.filter((draft) => !draft.projectId || draft.projectId === projectId) : [];
  const retiredDraftIds = action === 'supersede'
    ? allDrafts.filter((draft) => !draft.projectId || draft.projectId === projectId)
      .filter((draft) => ['draft', 'scheduled', 'queued', 'open', null, undefined].includes(String(draft.state ?? 'draft').toLowerCase()))
      .map((draft) => draft.id)
    : [];
  const retainedDraftIds = matchingDrafts.filter((draft) => ['draft', 'scheduled', 'queued', 'open'].includes(String(draft.state ?? 'draft').toLowerCase()))
    .map((draft) => draft.id);

  const existingTaskMap = new Map((context.existingTasks ?? []).map((task) => [task.key, task.taskRef ?? task.id ?? null]));
  const openIssues = [
    ...(context.openSnags ?? []).filter((issue) => !issue.closedAt),
    ...(context.complaints ?? []).filter((issue) => !issue.closedAt)
  ];
  const closedIssues = [
    ...(context.openSnags ?? []).filter((issue) => Boolean(issue.closedAt)),
    ...(context.complaints ?? []).filter((issue) => Boolean(issue.closedAt))
  ];
  const internalServiceTasks = openIssues.map((issue) => {
    const key = `aftercare-service:${projectId}:${issue.id}`;
    return {
      key, issueId: issue.id, status: existingTaskMap.has(key) ? 'existing' as const : 'open' as const,
      taskRef: existingTaskMap.get(key) ?? null,
      reason: safeText(issue.description, 240) ?? 'Open snag or complaint needs an internal service task before invitations resume.'
    };
  });

  const checkInDue = addDays(anchorOn, 42);
  const feedbackDue = addDays(anchorOn, 56);
  const replyAt = dateValue(context.clientRepliedAt);
  const checkAt = dateValue(context.contactCheckedAt);
  const latestClose = closedIssues.map((issue) => dateValue(issue.closedAt)).filter((value): value is string => Boolean(value)).sort().pop() ?? null;
  const freshContactCheck = Boolean(checkAt && (!latestClose || checkAt >= latestClose));
  const optOut = Boolean(context.optOut);

  const referralAllowed = !optOut && context.contactPermission === true && context.referralPolicyAllowed === true;
  const referralDeniedReason = referralAllowed ? null
    : context.optOut ? 'client_opted_out'
      : context.contactPermission !== true ? 'contact_permission_missing'
        : 'referral_policy_not_approved';

  const baseCheckpoints = [
    { purpose: 'check_in' as const, dueOn: checkInDue, invitation: checkInInvitation },
    { purpose: 'feedback' as const, dueOn: feedbackDue, invitation: feedbackInvitation }
  ];
  let state: PlanAftercareResult['state'] = 'active';
  let reason: string | null = null;
  let nextCheck: string | null = null;
  const events: PlanAftercareResult['events'] = [];
  const checkpoints: AftercareCheckpoint[] = baseCheckpoints.map((checkpoint) => {
    const draft = matchingDrafts.find((row) => row.purpose === checkpoint.purpose && ['draft', 'scheduled', 'queued', 'open'].includes(String(row.state ?? 'draft').toLowerCase()));
    const suppressedReason = optOut ? 'client_opted_out'
      : openIssues.length > 0 ? 'open_service_issue'
        : openIssues.length === 0 && latestClose && !freshContactCheck ? 'fresh_contact_check_required'
          : replyAt && replyAt >= anchorOn && (checkpoint.purpose === 'check_in' || replyAt >= checkpoint.dueOn) ? 'client_replied'
            : null;
    if (suppressedReason) {
      return { purpose: checkpoint.purpose, dueOn: checkpoint.dueOn, state: 'suppressed' as const, reason: suppressedReason, existingDraftId: draft?.id ?? null, invitation: null };
    }
    if (draft) {
      return { purpose: checkpoint.purpose, dueOn: checkpoint.dueOn, state: 'draft_exists' as const, reason: 'existing_draft_reused', existingDraftId: draft.id, invitation: checkpoint.invitation };
    }
    const due = checkpoint.dueOn <= today;
    return { purpose: checkpoint.purpose, dueOn: checkpoint.dueOn, state: due ? 'due' as const : 'scheduled' as const, reason: null, existingDraftId: null, invitation: checkpoint.invitation };
  });

  if (optOut) { state = 'suppressed'; reason = 'client_opted_out'; }
  else if (openIssues.length > 0) { state = 'paused'; reason = 'open_service_issue'; }
  else if (latestClose && !freshContactCheck) { state = 'paused'; reason = 'fresh_contact_check_required'; }
  else {
    const activeCheckpoints = checkpoints.filter((row) => row.state === 'due' || row.state === 'scheduled' || row.state === 'draft_exists');
    if (!activeCheckpoints.length) {
      state = 'complete'; reason = 'all_checkpoints_suppressed';
    } else {
      nextCheck = activeCheckpoints[0].dueOn;
      for (const checkpoint of activeCheckpoints) {
        if (checkpoint.state === 'due' || checkpoint.dueOn <= today) {
          events.push({ kind: 'aftercare.checkpoint.due', at: today, purpose: checkpoint.purpose });
        }
      }
    }
  }
  if (openIssues.length) {
    for (const task of internalServiceTasks) events.push({ kind: 'aftercare.service_task', at: today, issueId: task.issueId });
  }
  if (action === 'supersede' && supersedesId) events.push({ kind: 'aftercare.cycle_superseded', at: today });
  if (action === 'unchanged') events.push({ kind: 'aftercare.duplicate_ignored', at: today });

  return {
    ok: true, state, reason, projectId, revision, cycleId, action, supersedesId, anchorOn, anchorReason,
    checkpoints, nextCheck, internalServiceTasks, retiredDraftIds, existingDraftIds: retainedDraftIds,
    referralAllowed, referralDeniedReason, publicationRightsInferred: false, duplicateCompletionIgnored,
    events, asOf: today
  };
}

export function recordReferral(
  originProject: string,
  enquiryId: string,
  permission: { contactPermission?: boolean; policyAllowed?: boolean; permissionRef?: string | null; evidenceRef?: string | null } | null,
  context: { existing?: { originProject: string; enquiryId: string; permissionRef: string }[]; asOf?: string | Date } = {}
): { ok: boolean; code: 'recorded' | 'replayed' | 'denied' | 'invalid'; referral?: { originProject: string; enquiryId: string; permissionRef: string; evidenceRef: string | null; recordedOn: string; outboundContact: false }; reason?: string } {
  if (typeof originProject !== 'string' || !originProject.trim() || typeof enquiryId !== 'string' || !enquiryId.trim()) {
    return { ok: false, code: 'invalid', reason: 'invalid_referral_identity' };
  }
  if (!permission || permission.contactPermission !== true || permission.policyAllowed !== true || !safeText(permission.permissionRef, 200)) {
    return { ok: false, code: 'denied', reason: 'referral_permission_missing' };
  }
  const permissionRef = safeText(permission.permissionRef, 200)!;
  const existing = context.existing?.find((row) => row.originProject === originProject && row.enquiryId === enquiryId && row.permissionRef === permissionRef);
  if (existing) {
    return {
      ok: true, code: 'replayed',
      referral: { originProject, enquiryId, permissionRef, evidenceRef: safeText(permission.evidenceRef, 200), recordedOn: context.asOf instanceof Date ? londonDate(context.asOf) : dateValue(context.asOf) ?? londonDate(new Date()), outboundContact: false }
    };
  }
  const recordedOn = context.asOf instanceof Date ? londonDate(context.asOf) : dateValue(context.asOf) ?? londonDate(new Date());
  return {
    ok: true, code: 'recorded',
    referral: { originProject, enquiryId, permissionRef, evidenceRef: safeText(permission.evidenceRef, 200), recordedOn, outboundContact: false }
  };
}
