import { randomBytes } from 'node:crypto';
import { compareDates, isIsoDateTime, safeText, sha256, type Receipt, type RolloutActor } from './shared.ts';

export type ApprovalDecision = 'approve' | 'edit' | 'request_changes' | 'delegate' | 'snooze';
export const approvalDecisions: ApprovalDecision[] = ['approve', 'edit', 'request_changes', 'delegate', 'snooze'];

export interface ApprovalConfirmation {
  id: string;
  subjectRef: string;
  version: number;
  decision: ApprovalDecision;
  payloadHash: string;
  actorId: string;
  issuedAt: string;
  expiresAt: string;
  usedAt: string | null;
  usedBy?: string | null;
  receiptId?: string | null;
  expiresInMs: number;
}

export interface ApprovalActor extends RolloutActor {
  uid: string;
  role: 'owner' | 'staff';
  enabled?: boolean;
  aal?: string | null;
}

export interface IssueConfirmationInput {
  subjectRef: string;
  version: number;
  decision: ApprovalDecision;
  payload: unknown;
  actor: ApprovalActor | null | undefined;
  now?: string | Date;
  ttlMs?: number;
  id?: string;
}

export interface IssueConfirmationResult {
  ok: boolean;
  reason?: string;
  confirmation: ApprovalConfirmation | null;
}

export interface ApprovalContext {
  confirmations?: Record<string, ApprovalConfirmation> | ApprovalConfirmation[];
  receipts?: Record<string, unknown>;
  actor: ApprovalActor | null | undefined;
  subjectVersion: number;
  payload: unknown;
  now?: string | Date;
  delegateTo?: string | null;
  permittedPeople?: Array<{ id: string; name?: string; canSee: boolean; owner?: boolean }>;
  snoozeUntil?: string | null;
  dueAt?: string | null;
  currentState?: string | null;
  alreadyQueued?: boolean;
  sourceAvailable?: boolean;
  /** When true the decision is an audit note only; no source record is changed. */
  recordOnly?: boolean;
}

export interface ApprovalDecisionReceipt {
  id: string;
  subjectRef: string;
  version: number;
  decision: ApprovalDecision;
  actorId: string;
  confirmationId: string;
  payloadHash: string;
  queued: boolean;
  externalEffect: boolean;
  replayed: boolean;
  /** True when the decision is recorded as a non-binding note only. */
  nonBinding?: boolean;
  status: 'accepted' | 'replayed' | 'conflict' | 'denied';
  code?: string;
  message?: string;
  underlyingDeadline?: string | null;
  delegateTo?: string | null;
  wakeAt?: string | null;
  confirmation?: ApprovalConfirmation;
  nextEligible?: { skipSubjectRef: string; returnTo: 'next'; cursor?: string | null };
}

function cleanActor(actor: ApprovalActor | null | undefined): { ok: boolean; reason?: string } {
  if (!actor || !safeText(actor.uid, 120)) return { ok: false, reason: 'actor_missing' };
  if (actor.enabled === false) return { ok: false, reason: 'membership_revoked' };
  if (actor.role !== 'owner' && actor.role !== 'staff') return { ok: false, reason: 'role_not_allowed' };
  if (actor.aal !== undefined && actor.aal !== null && actor.aal !== 'aal2') return { ok: false, reason: 'mfa_required' };
  return { ok: true };
}

function findConfirmation(context: ApprovalContext, id: string): ApprovalConfirmation | undefined {
  if (!context.confirmations) return undefined;
  if (Array.isArray(context.confirmations)) return context.confirmations.find((item) => item.id === id);
  return Object.hasOwn(context.confirmations, id) ? context.confirmations[id] : undefined;
}

/** Issue a single-use owner confirmation bound to the exact reviewed payload. */
export function issueApprovalConfirmation(input: IssueConfirmationInput): IssueConfirmationResult {
  const subjectRef = safeText(input.subjectRef, 200);
  const actorCheck = cleanActor(input.actor);
  const nowDate = input.now === undefined ? new Date() : new Date(input.now);
  const nowMs = nowDate.getTime();
  if (!subjectRef) return { ok: false, reason: 'subject_invalid', confirmation: null };
  if (!actorCheck.ok) return { ok: false, reason: actorCheck.reason, confirmation: null };
  if (!Number.isSafeInteger(input.version) || input.version < 1) return { ok: false, reason: 'version_invalid', confirmation: null };
  if (!approvalDecisions.includes(input.decision)) return { ok: false, reason: 'decision_invalid', confirmation: null };
  // Staff may prepare edit, request-changes and delegate confirmations; the owner redeems them.
  const staffCanPrepare = input.actor!.role === 'staff' && ['edit', 'request_changes', 'delegate'].includes(input.decision);
  if (input.actor!.role !== 'owner' && !input.actor!.owner && !staffCanPrepare) {
    return { ok: false, reason: 'owner_required', confirmation: null };
  }
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'now_invalid', confirmation: null };
  const expiresInMs = Number.isSafeInteger(input.ttlMs) && input.ttlMs! > 0 && input.ttlMs! <= 600_000 ? input.ttlMs! : 600_000;
  const payloadHash = sha256(input.payload ?? null);
  const confirmation: ApprovalConfirmation = {
    id: safeText(input.id, 120) ?? `conf_${randomBytes(16).toString('hex')}`,
    subjectRef,
    version: input.version,
    decision: input.decision,
    payloadHash,
    actorId: input.actor!.uid,
    issuedAt: nowDate.toISOString(),
    expiresAt: new Date(nowMs + expiresInMs).toISOString(),
    usedAt: null,
    usedBy: null,
    receiptId: null,
    expiresInMs
  };
  return { ok: true, confirmation };
}

/**
 * Redeem a single-use confirmation against the current revision and payload.
 * Replaying the same confirmation returns the original receipt without a second
 * queue/send; any changed payload, decision, version or external address conflicts.
 */
export function decide(
  subjectRef: string,
  version: number,
  decision: ApprovalDecision,
  confirmationId: string,
  context: ApprovalContext
): ApprovalDecisionReceipt {
  const cleanSubject = safeText(subjectRef, 200) ?? '';
  const nowDate = context.now === undefined ? new Date() : new Date(context.now);
  const nowIso = nowDate.toISOString();
  const reject = (status: 'conflict' | 'denied', code: string, message: string, extra: Partial<ApprovalDecisionReceipt> = {}): ApprovalDecisionReceipt => ({
    id: `denied:${sha256({ cleanSubject, version, decision, confirmationId }).slice(0, 16)}`,
    subjectRef: cleanSubject,
    version,
    decision,
    actorId: context.actor?.uid ?? 'unknown',
    confirmationId: String(confirmationId ?? ''),
    payloadHash: sha256(context.payload ?? null),
    queued: false,
    externalEffect: false,
    replayed: false,
    status,
    code,
    message,
    ...extra
  });
  if (!cleanSubject) return reject('denied', 'subject_invalid', 'A subject is required.');
  if (!Number.isSafeInteger(version) || version < 1) return reject('denied', 'version_invalid', 'A valid revision is required.');
  if (!approvalDecisions.includes(decision)) return reject('denied', 'decision_invalid', 'That decision is not allowed.');
  const actorCheck = cleanActor(context.actor);
  if (!actorCheck.ok) return reject('denied', actorCheck.reason ?? 'actor_invalid', 'That member cannot make this decision.');
  if (context.actor!.role !== 'owner' && !context.actor!.owner) {
    return reject('denied', 'owner_required', 'Only John can approve, edit, change or delegate a decision. Staff can prepare only.');
  }
  if (!Number.isFinite(nowDate.getTime())) return reject('denied', 'now_invalid', 'The review window could not be checked.');
  if (!context.sourceAvailable) return reject('conflict', 'source_unavailable', 'The source record is unavailable. No decision was changed.');
  const confirmation = findConfirmation(context, String(confirmationId ?? ''));
  if (!confirmation) return reject('conflict', 'confirmation_missing', 'This confirmation was not issued by the server.');
  if (confirmation.subjectRef !== cleanSubject || confirmation.version !== version || confirmation.decision !== decision) {
    return reject('conflict', 'confirmation_mismatch', 'This confirmation belongs to a different record, revision or action.');
  }
  if (confirmation.actorId !== context.actor!.uid) {
    // Staff may prepare edit, request-changes or delegate confirmations. Only
    // the owner can redeem them; approval and snooze stay owner-issued.
    const staffPrepared = context.actor!.role === 'owner'
      && ['edit', 'request_changes', 'delegate'].includes(confirmation.decision);
    if (!staffPrepared) return reject('denied', 'confirmation_actor_mismatch', 'This confirmation belongs to another member.');
  }
  const payloadHash = sha256(context.payload ?? null);
  if (payloadHash !== confirmation.payloadHash) {
    return reject('conflict', 'payload_changed', 'The reviewed content changed. Request a fresh review before deciding.');
  }
  if (confirmation.usedAt) {
    if (confirmation.receiptId && confirmation.usedBy === context.actor!.uid) {
      return {
        id: confirmation.receiptId,
        subjectRef: cleanSubject,
        version,
        decision,
        actorId: context.actor!.uid,
        confirmationId: confirmation.id,
        payloadHash,
        queued: false,
        externalEffect: false,
        replayed: true,
        status: 'replayed',
        code: 'already_queued',
        message: 'This decision was already recorded. No second action was queued.',
        confirmation,
        nextEligible: { skipSubjectRef: cleanSubject, returnTo: 'next' }
      };
    }
    return reject('conflict', 'confirmation_used', 'This confirmation was already used for a different decision.');
  }
  if (Date.parse(confirmation.expiresAt) <= nowDate.getTime()) {
    return reject('conflict', 'confirmation_expired', 'The ten-minute review window expired. Reopen the item and confirm again.');
  }
  if (context.subjectVersion !== version) {
    return reject('conflict', 'stale_version', 'A newer revision is open. Compare the current record before deciding.');
  }
  if (context.alreadyQueued && decision === 'approve' && !context.recordOnly) {
    return {
      id: `receipt:${cleanSubject}:${version}:approved`,
      subjectRef: cleanSubject,
      version,
      decision,
      actorId: context.actor!.uid,
      confirmationId: confirmation.id,
      payloadHash,
      queued: false,
      externalEffect: false,
      replayed: true,
      status: 'replayed',
      code: 'already_queued',
      message: 'This exact action is already queued once.',
      confirmation,
      nextEligible: { skipSubjectRef: cleanSubject, returnTo: 'next' }
    };
  }

  let delegateTo: string | null = null;
  let wakeAt: string | null = null;
  if (decision === 'delegate') {
    const targetId = safeText(context.delegateTo, 120);
    const target = context.permittedPeople?.find((person) => person.id === targetId);
    if (!targetId || !target || !target.canSee || target.owner) {
      return reject('conflict', 'delegate_not_permitted', 'Choose a member who can already see this record. Owner authority cannot be delegated.');
    }
    delegateTo = targetId;
  }
  if (decision === 'snooze') {
    if (!isIsoDateTime(context.snoozeUntil)) {
      return reject('denied', 'wake_at_invalid', 'Choose a valid snooze time. The underlying deadline stays unchanged.');
    }
    wakeAt = context.snoozeUntil!;
  }

  const receiptId = `receipt:${sha256({ subjectRef: cleanSubject, version, decision, confirmationId, payloadHash }).slice(0, 32)}`;
  const accepted: ApprovalDecisionReceipt = {
    id: receiptId,
    subjectRef: cleanSubject,
    version,
    decision,
    actorId: context.actor!.uid,
    confirmationId: confirmation.id,
    payloadHash,
    queued: decision === 'approve' && !context.recordOnly,
    externalEffect: false,
    replayed: false,
    nonBinding: Boolean(context.recordOnly),
    status: 'accepted',
    message: context.recordOnly
      ? 'Decision recorded as a non-binding note. The source record is unchanged and must be actioned in its own area.'
      : undefined,
    underlyingDeadline: context.dueAt ?? null,
    delegateTo,
    wakeAt,
    confirmation,
    nextEligible: { skipSubjectRef: cleanSubject, returnTo: 'next' }
  };
  // Mark the server-side confirmation consumed. A second tab gets a replay
  // receipt, never a second external effect.
  confirmation.usedAt = nowIso;
  confirmation.usedBy = context.actor!.uid;
  confirmation.receiptId = receiptId;
  if (context.receipts) context.receipts[confirmation.id] = { ...accepted };
  return accepted;
}

export interface ApprovalItem {
  id: string;
  kind: string;
  subjectRef: string;
  version: number;
  dueAt?: string | null;
  blocked?: boolean;
  ageAt?: string | null;
  client?: string | null;
  assignee?: string | null;
  informational?: boolean;
  severity?: 'low' | 'medium' | 'high' | 'critical';
  consequence?: string | null;
  evidenceRefs?: string[];
  href?: string | null;
}

export interface ApprovalGroup {
  key: 'blocked' | 'overdue' | 'due_today' | 'upcoming' | 'informational';
  label: string;
  items: ApprovalItem[];
}

/** Group decisions by deadline/blocked/age and keep informational alerts separate. */
export function approvalGroups(items: ApprovalItem[], options: { today?: string; filters?: { client?: string; kind?: string; assignee?: string; informational?: boolean } } = {}): ApprovalGroup[] {
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const filters = options.filters ?? {};
  const filtered = items.filter((item) => {
    if (filters.informational !== undefined && Boolean(item.informational) !== filters.informational) return false;
    if (filters.client && (item.client ?? '').toLowerCase() !== filters.client.toLowerCase()) return false;
    if (filters.kind && item.kind !== filters.kind) return false;
    if (filters.assignee && item.assignee !== filters.assignee) return false;
    return true;
  });
  const sorted = [...filtered].sort((a, b) => {
    if (Boolean(a.blocked) !== Boolean(b.blocked)) return a.blocked ? -1 : 1;
    const due = compareDates(a.dueAt ?? '9999', b.dueAt ?? '9999');
    if (due) return due;
    const age = compareDates(a.ageAt ?? '9999', b.ageAt ?? '9999');
    if (age) return age;
    return a.id.localeCompare(b.id);
  });
  const groups: ApprovalGroup[] = [
    { key: 'blocked', label: 'Blocked work', items: [] },
    { key: 'overdue', label: 'Overdue decisions', items: [] },
    { key: 'due_today', label: 'Due today', items: [] },
    { key: 'upcoming', label: 'Upcoming', items: [] },
    { key: 'informational', label: 'Informational alerts', items: [] }
  ];
  for (const item of sorted) {
    if (item.informational) groups.find((group) => group.key === 'informational')!.items.push(item);
    else if (item.blocked) groups.find((group) => group.key === 'blocked')!.items.push(item);
    else if (item.dueAt && item.dueAt.slice(0, 10) < today) groups.find((group) => group.key === 'overdue')!.items.push(item);
    else if (item.dueAt && item.dueAt.slice(0, 10) === today) groups.find((group) => group.key === 'due_today')!.items.push(item);
    else groups.find((group) => group.key === 'upcoming')!.items.push(item);
  }
  return groups.filter((group) => group.items.length > 0);
}

export function approvalCountSummary(groups: ApprovalGroup[], failedSources = 0): { total: number | null; label: string; complete: boolean } {
  if (failedSources > 0) return { total: null, label: 'Unavailable', complete: false };
  const total = groups.filter((group) => group.key !== 'informational').reduce((sum, group) => sum + group.items.length, 0);
  return { total, label: total === 0 ? 'All clear' : `${total} waiting`, complete: true };
}
