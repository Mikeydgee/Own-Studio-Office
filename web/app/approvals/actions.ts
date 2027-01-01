'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { recordApproval } from '../../lib/approval-memory';
import { featureVisible } from '../../lib/rollout/flags';
import { team, type Agent } from '../../lib/studio';
import {
  approvalDecisions, decide, issueApprovalConfirmation,
  type ApprovalActor, type ApprovalConfirmation, type ApprovalDecision
} from '../../lib/rollout/f06-approvals';
import { isIsoDateTime, safeText } from '../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }): ApprovalActor {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

function parseDecision(raw: string): ApprovalDecision | null {
  return approvalDecisions.includes(raw as ApprovalDecision) ? raw as ApprovalDecision : null;
}

function parseSnooze(raw: string): string | null | 'invalid' {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return 'invalid';
  const iso = parsed.toISOString();
  return isIsoDateTime(iso) ? iso : 'invalid';
}

type Db = Awaited<ReturnType<typeof requireMember>>['db'];

/**
 * Reload the source record named by `kind:<uuid>` so a decision can never be
 * recorded against a deleted, already-actioned or newer revision. Decisions are
 * recorded as non-binding owner notes; this function never changes the source.
 */
async function loadApprovalSource(db: Db, subjectRef: string, requestedVersion: number): Promise<{
  available: boolean;
  version: number | null;
  alreadyQueued: boolean;
  error: boolean;
}> {
  const match = /^(task|document|email_template|variation|sourcing):([0-9a-f-]{36})$/i.exec(subjectRef);
  if (!match) return { available: false, version: null, alreadyQueued: false, error: false };
  const [, kind, id] = match;
  if (kind === 'task') {
    const { data, error } = await db.from('studio_tasks').select('id,status').eq('id', id).maybeSingle();
    if (error) return { available: false, version: null, alreadyQueued: false, error: true };
    if (!data) return { available: false, version: null, alreadyQueued: false, error: false };
    const { data: queued, error: queueError } = await db.from('studio_outbox')
      .select('id').eq('task_id', id).in('status', ['review', 'queued', 'sending', 'sent']).limit(1);
    if (queueError) return { available: false, version: null, alreadyQueued: false, error: true };
    return {
      available: data.status === 'review', version: 1,
      alreadyQueued: (queued ?? []).length > 0, error: false
    };
  }
  if (kind === 'document') {
    const { data, error } = await db.from('studio_documents').select('id,status,version').eq('id', id).maybeSingle();
    if (error) return { available: false, version: null, alreadyQueued: false, error: true };
    return {
      available: data ? ['pending', 'submitted'].includes(String(data.status)) : false,
      version: data ? Number(data.version ?? 1) : null, alreadyQueued: false, error: false
    };
  }
  if (kind === 'email_template') {
    const { data, error } = await db.from('studio_email_templates').select('id,status,version').eq('id', id).maybeSingle();
    if (error) return { available: false, version: null, alreadyQueued: false, error: true };
    return {
      available: data ? ['pending', 'submitted'].includes(String(data.status)) : false,
      version: data ? Number(data.version ?? 1) : null, alreadyQueued: false, error: false
    };
  }
  if (kind === 'variation') {
    const { data, error } = await db.from('studio_client_variations').select('id,status').eq('id', id).maybeSingle();
    if (error) return { available: false, version: null, alreadyQueued: false, error: true };
    return {
      available: data ? ['requested', 'review', 'quoted'].includes(String(data.status)) : false,
      version: data ? 1 : null, alreadyQueued: false, error: false
    };
  }
  const { data, error } = await db.from('studio_sourcing_items').select('id,status,terms_revision').eq('id', id).maybeSingle();
  if (error) return { available: false, version: null, alreadyQueued: false, error: true };
  void requestedVersion;
  return {
    available: data ? ['proposed', 'shortlisted'].includes(String(data.status)) : false,
    version: data ? Number(data.terms_revision ?? 1) : null, alreadyQueued: false, error: false
  };
}

const agentKey = (value: unknown): Agent =>
  typeof value === 'string' && Object.hasOwn(team, value) ? value as Agent : 'michael';

async function projectTitle(db: Db, projectId: unknown): Promise<string> {
  if (typeof projectId !== 'string' || !/^[0-9a-f-]{36}$/i.test(projectId)) return '';
  const { data } = await db.from('studio_projects').select('title').eq('id', projectId).maybeSingle();
  return typeof data?.title === 'string' ? data.title.trim().slice(0, 160) : '';
}

/** Saves one owner approval from the approvals inbox as shared desk memory. */
async function recordInboxApproval(db: Db, ownerId: string, subjectRef: string) {
  const match = /^(task|document|email_template|variation|sourcing):([0-9a-f-]{36})$/i.exec(subjectRef);
  if (!match) return;
  const [, kind, id] = match;
  if (kind === 'task') {
    const { data } = await db.from('studio_tasks').select('title,agent').eq('id', id).maybeSingle();
    const title = typeof data?.title === 'string' ? data.title.trim().slice(0, 160) : '';
    if (!title) return;
    await recordApproval({
      ownerId, agent: agentKey(data?.agent), area: 'general', subject: title, subjectId: id,
      body: `The owner approved the task "${title}".`
    });
    return;
  }
  if (kind === 'document') {
    const { data } = await db.from('studio_documents').select('title,learning_project_id').eq('id', id).maybeSingle();
    if (!data || data.learning_project_id) return;
    const title = typeof data.title === 'string' ? data.title.trim().slice(0, 160) : '';
    if (!title) return;
    await recordApproval({
      ownerId, agent: 'iris', area: 'document', subject: title, subjectId: id,
      body: `The owner approved "${title}" for general use.`
    });
    return;
  }
  if (kind === 'email_template') {
    const { data } = await db.from('studio_email_templates').select('name').eq('id', id).maybeSingle();
    const name = typeof data?.name === 'string' ? data.name.trim().slice(0, 160) : '';
    if (!name) return;
    await recordApproval({
      ownerId, agent: 'angela', area: 'document', subject: name, subjectId: id,
      body: `The owner approved the email template "${name}" for sending.`
    });
    return;
  }
  if (kind === 'variation') {
    const { data } = await db.from('studio_client_variations').select('request_text,project_id').eq('id', id).maybeSingle();
    const project = await projectTitle(db, data?.project_id);
    if (!project) return;
    const label = typeof data?.request_text === 'string' ? data.request_text.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    await recordApproval({
      ownerId, agent: 'meredith', area: 'customer', subject: project,
      subjectId: typeof data?.project_id === 'string' ? data.project_id : null,
      body: `The owner accepted the client variation${label ? ` "${label}"` : ''} for "${project}".`
    });
    return;
  }
  if (kind === 'sourcing') {
    const { data } = await db.from('studio_sourcing_items').select('title,project_id').eq('id', id).maybeSingle();
    const project = await projectTitle(db, data?.project_id);
    const title = typeof data?.title === 'string' ? data.title.trim().slice(0, 100) : '';
    if (!project || !title) return;
    await recordApproval({
      ownerId, agent: 'oscar', area: 'customer', subject: project,
      subjectId: typeof data?.project_id === 'string' ? data.project_id : null,
      body: `The owner approved the sourcing item "${title}" for "${project}".`
    });
  }
}

export async function issueApproval(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  if (!featureVisible('F06', actorOf(member), process.env)) redirect('/approvals?notice=disabled');
  const subject = safeText(value(form, 'subject'), 200);
  const version = Number(value(form, 'version'));
  const decision = parseDecision(value(form, 'decision'));
  // Staff may prepare edit, request-changes and delegate confirmations for the owner to redeem.
  if (!owner && !(decision && ['edit', 'request_changes', 'delegate'].includes(decision))) {
    redirect('/approvals?notice=denied');
  }
  const delegate = safeText(value(form, 'delegate'), 120) ?? null;
  const snooze = parseSnooze(value(form, 'snooze'));
  if (!subject || !Number.isSafeInteger(version) || version < 1 || !decision || snooze === 'invalid') {
    redirect('/approvals?notice=invalid');
  }
  const source = await loadApprovalSource(db, subject, version);
  if (source.error) redirect('/approvals?notice=source-unavailable');
  if (!source.available) redirect('/approvals?notice=source-missing');
  if (source.version !== version) redirect('/approvals?notice=source-changed');
  const payload = { subjectRef: subject, version, decision, delegateTo: delegate, snoozeUntil: snooze };
  const issued = issueApprovalConfirmation({
    subjectRef: subject, version, decision, payload, actor: actorOf(member), now: new Date()
  });
  if (!issued.ok || !issued.confirmation) redirect('/approvals?notice=invalid');
  const confirmation = issued.confirmation;
  const { error } = await db.from('studio_approval_confirmation').insert({
    id: confirmation.id, actor_id: uid, subject_ref: subject, subject_version: version,
    decision, payload_hash: confirmation.payloadHash, expires_at: confirmation.expiresAt
  });
  if (error) redirect('/approvals?notice=failed');
  const query = new URLSearchParams({
    confirm: confirmation.id, subject, version: String(version), decision,
    delegate: delegate ?? '', snooze: snooze ?? ''
  });
  redirect(`/approvals?${query.toString()}`);
}

export async function decideApproval(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  if (!featureVisible('F06', actorOf(member), process.env)) redirect('/approvals?notice=disabled');
  if (!owner) redirect('/approvals?notice=denied');
  const confirmationId = safeText(value(form, 'confirmation'), 120);
  const subject = safeText(value(form, 'subject'), 200);
  const version = Number(value(form, 'version'));
  const decision = parseDecision(value(form, 'decision'));
  const delegate = safeText(value(form, 'delegate'), 120) ?? null;
  const snooze = parseSnooze(value(form, 'snooze'));
  if (!confirmationId || !subject || !Number.isSafeInteger(version) || version < 1 || !decision || snooze === 'invalid') {
    redirect('/approvals?notice=invalid');
  }
  const [confirmationResult, liveResult, priorResult] = await Promise.all([
    db.from('studio_approval_confirmation')
      .select('id,actor_id,subject_ref,subject_version,decision,payload_hash,expires_at,used_at,created_at')
      .eq('id', confirmationId).maybeSingle(),
    db.from('studio_approval_index').select('version,state').eq('source_key', subject).maybeSingle(),
    db.from('studio_approval_record').select('receipt_id,actor_id').eq('confirmation_id', confirmationId).maybeSingle()
  ]);
  const { data: row, error } = confirmationResult;
  if (error || !row) redirect('/approvals?notice=missing');
  if (priorResult.data) {
    redirect(`/approvals?notice=${priorResult.data.actor_id === uid ? 'replayed' : 'used'}`);
  }
  const live = liveResult.data as { version: number; state: string } | null;
  const sourceAvailable = !liveResult.error && Boolean(live);
  const confirmation: ApprovalConfirmation = {
    id: String(row.id), subjectRef: String(row.subject_ref), version: Number(row.subject_version),
    decision: String(row.decision) as ApprovalDecision, payloadHash: String(row.payload_hash),
    actorId: String(row.actor_id), issuedAt: String(row.created_at), expiresAt: String(row.expires_at),
    usedAt: row.used_at ? String(row.used_at) : null, expiresInMs: 600_000
  };
  const { data: memberRows } = await db.from('studio_members').select('user_id,role,enabled')
    .eq('enabled', true).limit(100);
  const permittedPeople = ((memberRows ?? []) as { user_id: string; role: string }[]).map((memberRow) => ({
    id: memberRow.user_id, name: memberRow.user_id.slice(0, 8), canSee: true, owner: memberRow.role === 'owner'
  }));
  const source = await loadApprovalSource(db, subject, version);
  if (source.error) redirect('/approvals?notice=source-unavailable');
  const payload = { subjectRef: subject, version, decision, delegateTo: delegate, snoozeUntil: snooze };
  const result = decide(subject, version, decision, confirmationId, {
    confirmations: [confirmation], actor: actorOf(member),
    subjectVersion: source.version ?? live?.version ?? version, payload,
    now: new Date(), delegateTo: delegate, permittedPeople, snoozeUntil: snooze,
    sourceAvailable: sourceAvailable && source.available, currentState: live?.state ?? null,
    alreadyQueued: source.alreadyQueued
  });
  if (result.status === 'accepted' || result.status === 'replayed') {
    if (decision === 'approve') {
      // The source transition is atomic and checks the live version again.
      const { data: applied, error: applyError } = await db.rpc('studio_approval_apply_source', {
        p_subject: subject, p_version: version, p_decision: decision
      });
      if (applyError) redirect('/approvals?notice=failed');
      if (applied !== 'applied') redirect('/approvals?notice=stale');
    }
    const now = new Date().toISOString();
    const { error: recordError } = await db.from('studio_approval_record').insert({
      confirmation_id: confirmationId, actor_id: uid, subject_ref: subject, subject_version: version,
      decision, payload_hash: result.payloadHash, receipt_id: result.id, result
    });
    if (recordError && recordError.code !== '23505') redirect('/approvals?notice=failed');
    if (result.status === 'accepted') {
      await db.from('studio_approval_confirmation').update({ used_at: now }).eq('id', confirmationId).is('used_at', null);
      if (decision === 'approve') await recordInboxApproval(db, uid, subject);
    }
    if (decision === 'snooze' && result.wakeAt) {
      await db.from('studio_approval_preference').upsert({
        user_id: uid, source_key: subject, wake_at: result.wakeAt
      }, { onConflict: 'user_id,source_key' });
    }
    redirect(`/approvals?notice=${result.status}`);
  }
  redirect(`/approvals?notice=${result.code ?? result.status}`);
}
