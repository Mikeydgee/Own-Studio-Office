'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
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
  const payload = { subjectRef: subject, version, decision, delegateTo: delegate, snoozeUntil: snooze };
  const result = decide(subject, version, decision, confirmationId, {
    confirmations: [confirmation], actor: actorOf(member), subjectVersion: live?.version ?? version, payload,
    now: new Date(), delegateTo: delegate, permittedPeople, snoozeUntil: snooze,
    sourceAvailable, currentState: live?.state ?? null, alreadyQueued: false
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
