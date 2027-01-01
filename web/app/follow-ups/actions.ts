'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { planAftercare, recordReferral } from '../../lib/rollout/f26-aftercare';
import { londonToday } from '../../lib/rollout/shared';
import { generateText } from '../../lib/model';
import { modelConfigured, outboundProblem } from '../../lib/config';
import { suggestedBody, writingContext, writingInstructions } from '../../lib/followup-writing';
import { demoFollowupsEnabled, getFollowupRepository } from '../../lib/followup-data';
import { followupDeliveryPending, type Followup, followupDraft, isFollowupId, isFollowupSnoozeDays } from '../../lib/followups';
import { isEmail } from '../../lib/studio';

export interface FollowupMessageState {
  error?: string;
  values?: { recipient: string; subject: string; body: string };
}

const sectionAnchors = ['due', 'upcoming', 'contacted', 'snoozed', 'closed', 'exceptions'] as const;
type SectionAnchor = typeof sectionAnchors[number];

const anchorOf = (form: FormData, fallback: SectionAnchor): SectionAnchor => {
  const value = form.get('anchor');
  return typeof value === 'string' && (sectionAnchors as readonly string[]).includes(value)
    ? value as SectionAnchor : fallback;
};

const idOf = (form: FormData) => {
  const value = form.get('followup');
  return typeof value === 'string' && isFollowupId(value) ? value : null;
};

const back = (path: string, notice: string, anchor: SectionAnchor = 'due') => {
  const joiner = path.includes('?') ? '&' : '?';
  return `${path}${joiner}notice=${notice}#${anchor}`;
};

/** Keep the page, Today's counts and the preview in step after a change. */
function refresh(repoPath: string) {
  revalidatePath('/follow-ups');
  revalidatePath('/');
  if (repoPath.startsWith('/preview')) revalidatePath('/preview');
}

export async function markContacted(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const anchor = anchorOf(form, 'due');
  if (!id) redirect(back(repo.path, 'invalid', anchor));
  const changed = await repo.contact(id);
  if (changed) refresh(repo.path);
  redirect(back(repo.path, changed ? 'contacted' : 'failed', changed ? 'contacted' : anchor));
}

export async function queueFollowupMessage(
  _previous: FollowupMessageState | undefined, form: FormData
): Promise<FollowupMessageState> {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const recipient = String(form.get('recipient') ?? '').trim().toLowerCase();
  const subject = String(form.get('subject') ?? '').trim();
  const body = String(form.get('body') ?? '').trim();
  const values = { recipient, subject, body };
  if (!id || !isEmail(recipient) || !subject || subject.length > 160
    || /[\u0000-\u001f\u007f]/.test(subject) || !body || body.length > 10000) {
    return {
      error: 'Check the email address, subject and message. The subject can be up to 160 characters and the message up to 10,000.',
      values
    };
  }
  if (form.get('confirmed') !== 'yes') {
    return { error: 'Tick the approval box to confirm you have read this exact message and recipient.', values };
  }
  const issue = outboundProblem();
  if (!repo.path.startsWith('/preview') && issue) {
    return {
      error: `Email is not configured, so this message cannot be queued yet. ${issue} You can still mark the person as contacted and send the message from your own email.`,
      values
    };
  }
  const queued = await repo.queueMessage(id, recipient, subject, body);
  if (!queued) {
    return { error: 'That message could not be queued. Check the email address and try again.', values };
  }
  refresh(repo.path);
  redirect(back(repo.path, 'message-queued', 'contacted'));
}

export async function snoozeFollowup(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const days = Number(form.get('days'));
  const anchor = anchorOf(form, 'due');
  if (!id || !isFollowupSnoozeDays(days)) redirect(back(repo.path, 'invalid', anchor));
  const changed = await repo.snooze(id, days);
  if (changed) refresh(repo.path);
  redirect(back(repo.path, changed ? 'snoozed' : 'failed', changed ? 'snoozed' : anchor));
}

export async function closeFollowup(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const anchor = anchorOf(form, 'due');
  if (!id) redirect(back(repo.path, 'invalid', anchor));
  const changed = await repo.close(id);
  if (changed) refresh(repo.path);
  redirect(back(repo.path, changed ? 'closed' : 'failed', changed ? 'closed' : anchor));
}

export async function suggestFollowup(id: string) {
  if (typeof id !== 'string' || !isFollowupId(id) || demoFollowupsEnabled()) return null;
  const { db, owner } = await requireMember();
  if (!owner || !modelConfigured()) return null;
  try {
    const { data, error } = await db.from('studio_followups').select('id,customer_name,reason,detail,message_status,message_sent_at')
      .eq('id', id).in('status', ['open', 'snoozed']).maybeSingle();
    const row = data as Followup | null;
    if (error || !row || followupDeliveryPending(row)) return null;
    const text = await generateText(row.id, writingInstructions, writingContext(row), 300, false);
    return suggestedBody(followupDraft(row).body, text);
  } catch {
    return null;
  }
}

function rolloutActor(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const, owner: member.owner, enabled: true, aal: member.aal ?? null };
}

const isUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export async function planAftercareAction(form: FormData) {
  const member = await requireMember();
  const { db } = member;
  if (!featureVisible('F26', rolloutActor(member))) redirect('/follow-ups?notice=feature-off#aftercare');
  const projectId = String(form.get('project') ?? '');
  if (!isUuid(projectId)) redirect('/follow-ups?notice=aftercare-invalid#aftercare');
  const revision = Number(form.get('revision') ?? 0);
  if (!Number.isSafeInteger(revision) || revision < 0) redirect('/follow-ups?notice=aftercare-invalid#aftercare');
  const today = londonToday();
  const { data: project } = await db.from('studio_projects').select('id,title,completed_on,completion_handover_revision,status').eq('id', projectId).maybeSingle();
  if (!project) redirect('/follow-ups?notice=aftercare-invalid#aftercare');
  const { data: handover } = await db.from('studio_client_handover').select('project_id,revision,issued_at').eq('project_id', projectId).order('revision', { ascending: false }).limit(1).maybeSingle();
  const { data: receipt } = await db.from('studio_client_handover_receipts').select('project_id,revision,signed_at,completed_on').eq('project_id', projectId).order('revision', { ascending: false }).limit(1).maybeSingle();
  const { data: existingCycle } = await db.from('studio_aftercare_cycle').select('*').eq('project_id', projectId).eq('state', 'active').limit(1).maybeSingle();
  const { data: snags } = await db.from('studio_client_snags').select('id,description,closed_at').eq('project_id', projectId).is('closed_at', null).limit(50);
  const { data: feedback } = await db.from('studio_client_feedback').select('id,body,resolved_at').eq('project_id', projectId).is('resolved_at', null).limit(50);
  const { data: drafts } = await db.from('studio_client_aftercare_drafts').select('project_id,purpose,due_on').eq('project_id', projectId).limit(50);
  const handoverContext = handover ? {
    revision: handover.revision, acceptedAt: receipt?.signed_at ?? handover.issued_at,
    completedOn: receipt?.completed_on ?? project.completed_on, state: 'accepted' as const
  } : null;
  const result = planAftercare(projectId, revision, today, {
    handover: handoverContext,
    completion: { verified: Boolean(project.completed_on), verifiedOn: project.completed_on },
    existingCycle: existingCycle ? {
      id: existingCycle.id, projectId: existingCycle.project_id, handoverRevision: existingCycle.handover_revision,
      anchorOn: existingCycle.anchor_on, reason: existingCycle.reason, state: existingCycle.state, nextCheck: existingCycle.next_check
    } : null,
    existingDrafts: (drafts ?? []).map((row: Record<string, unknown>) => ({ id: String(row.purpose ?? 'draft'), purpose: row.purpose ? String(row.purpose) : null, dueOn: row.due_on ? String(row.due_on) : null, projectId })),
    openSnags: (snags ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), description: row.description ? String(row.description) : null, closedAt: row.closed_at ? String(row.closed_at) : null })),
    complaints: (feedback ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), description: row.body ? String(row.body) : null, closedAt: row.resolved_at ? String(row.resolved_at) : null })),
    optOut: form.get('opt_out') === 'yes',
    contactPermission: form.get('contact_permission') === 'yes',
    referralPolicyAllowed: form.get('referral_policy') === 'yes',
    contactCheckedAt: form.get('contact_checked') === 'yes' ? new Date().toISOString() : null,
    asOf: today
  });
  if (!result.ok) redirect('/follow-ups?notice=aftercare-invalid#aftercare');
  if (result.action === 'supersede' && existingCycle && isUuid(existingCycle.id)) {
    await db.from('studio_aftercare_cycle').update({ state: 'complete', updated_at: new Date().toISOString() }).eq('id', existingCycle.id);
  }
  const payload = {
    project_id: projectId, handover_revision: result.revision, anchor_on: result.anchorOn, reason: result.anchorReason ?? 'legacy_completion',
    state: result.state === 'invalid' ? 'paused' : result.state, next_check: result.nextCheck,
    suspension_reason: result.reason, checkpoints: result.checkpoints, contact_checked_at: form.get('contact_checked') === 'yes' ? new Date().toISOString() : null,
    updated_at: new Date().toISOString()
  };
  const { error } = result.action === 'unchanged' && existingCycle
    ? await db.from('studio_aftercare_cycle').update(payload).eq('id', existingCycle.id)
    : await db.from('studio_aftercare_cycle').insert(payload);
  revalidatePath('/follow-ups');
  redirect(`/follow-ups?notice=${error ? 'aftercare-failed' : 'aftercare-saved'}#aftercare`);
}

export async function recordReferralAction(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  if (!owner) redirect('/follow-ups?notice=denied#aftercare');
  if (!featureVisible('F26', rolloutActor(member))) redirect('/follow-ups?notice=feature-off#aftercare');
  const originProject = String(form.get('origin_project') ?? '');
  const enquiryId = String(form.get('enquiry') ?? '');
  const permissionRef = String(form.get('permission_ref') ?? '').trim();
  if (!isUuid(originProject) || !isUuid(enquiryId) || !permissionRef) redirect('/follow-ups?notice=referral-invalid#aftercare');
  const contactPermission = form.get('contact_permission') === 'yes';
  const policyAllowed = form.get('policy_allowed') === 'yes';
  const result = recordReferral(originProject, enquiryId, { contactPermission, policyAllowed, permissionRef });
  if (!result.ok) redirect('/follow-ups?notice=referral-denied#aftercare');
  const payload = {
    origin_project: originProject, enquiry_id: enquiryId, permission_ref: permissionRef,
    contact_permission: contactPermission, policy_allowed: policyAllowed,
    details: { evidenceRef: result.referral?.evidenceRef ?? null, recordedOn: result.referral?.recordedOn ?? londonToday() },
    updated_at: new Date().toISOString()
  };
  const { data: existing } = await db.from('studio_referral_link').select('id').eq('origin_project', originProject).eq('enquiry_id', enquiryId).maybeSingle();
  const { error } = existing
    ? await db.from('studio_referral_link').update(payload).eq('id', existing.id)
    : await db.from('studio_referral_link').insert(payload);
  revalidatePath('/follow-ups');
  redirect(`/follow-ups?notice=${error ? 'referral-failed' : 'referral-saved'}#aftercare`);
}
