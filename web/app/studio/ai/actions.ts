'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { systemClient } from '../../../lib/supabase';
import { featureVisible } from '../../../lib/rollout/flags';
import { prepareModelRun, type AiPolicyInput } from '../../../lib/rollout/f02-ai-policy';
import { isIsoDateTime, safeText, wholeNumber } from '../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

function mapPolicy(row: Record<string, unknown>): AiPolicyInput {
  return {
    purpose: String(row.purpose ?? ''),
    provider: String(row.provider ?? ''),
    allowedFields: Array.isArray(row.allowed_fields) ? row.allowed_fields as string[] : [],
    permittedActions: Array.isArray(row.permitted_actions) ? row.permitted_actions as string[] : [],
    mode: String(row.mode ?? 'off') as AiPolicyInput['mode'],
    version: Number(row.version ?? 1),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    retentionDays: row.retention_days === null || row.retention_days === undefined ? null : Number(row.retention_days),
    termsKnown: row.terms_known === true,
    processingRegion: row.processing_region ? String(row.processing_region) : null
  };
}

export async function saveAiPolicy(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  if (!featureVisible('F02', actorOf(member), process.env)) redirect('/studio/ai?notice=disabled');
  if (!owner) redirect('/studio/ai?notice=denied');
  const purpose = safeText(value(form, 'purpose'), 80);
  const provider = safeText(value(form, 'provider'), 80);
  const version = wholeNumber(Number(value(form, 'version')), 1, 100000);
  const mode = value(form, 'mode');
  const allowedFields = value(form, 'allowed_fields').split(',').map((item) => item.trim()).filter(Boolean);
  const permittedActions = value(form, 'permitted_actions').split(',').map((item) => item.trim()).filter(Boolean);
  const retentionDays = wholeNumber(Number(value(form, 'retention_days')), 1, 3650);
  const processingRegion = safeText(value(form, 'processing_region'), 80);
  const expiresRaw = value(form, 'expires_at');
  let expiresAt: string | null = null;
  if (expiresRaw) {
    const parsed = new Date(expiresRaw);
    if (!Number.isFinite(parsed.getTime())) redirect('/studio/ai?notice=invalid');
    expiresAt = parsed.toISOString();
    if (!isIsoDateTime(expiresAt)) redirect('/studio/ai?notice=invalid');
  }
  if (!purpose || !provider || version === null || !['off', 'shadow', 'pilot', 'live'].includes(mode)
    || allowedFields.length === 0 || retentionDays === null || !processingRegion
    || form.get('terms_known') !== 'yes') {
    redirect('/studio/ai?notice=invalid');
  }
  const { error } = await db.from('studio_ai_policy').insert({
    purpose, provider, allowed_fields: allowedFields, permitted_actions: permittedActions,
    mode, retention_days: retentionDays, processing_region: processingRegion,
    terms_known: true, approved_by: uid, expires_at: expiresAt, version, created_by: uid
  });
  if (error) redirect(`/studio/ai?notice=${error.code === '23505' ? 'conflict' : 'failed'}`);
  redirect('/studio/ai?notice=saved');
}

export async function recordAiRun(form: FormData) {
  const member = await requireMember();
  const { db, uid } = member;
  if (!featureVisible('F02', actorOf(member), process.env)) redirect('/studio/ai?notice=disabled');
  const purpose = safeText(value(form, 'purpose'), 80);
  const subject = safeText(value(form, 'subject'), 200);
  const version = safeText(value(form, 'version'), 120);
  if (!purpose || !subject || !version) redirect('/studio/ai?notice=invalid');
  let fields: Record<string, unknown>;
  try {
    const parsed = JSON.parse(value(form, 'fields') || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) redirect('/studio/ai?notice=invalid');
    fields = parsed as Record<string, unknown>;
  } catch {
    redirect('/studio/ai?notice=invalid');
  }
  const { data: policyRow, error: policyError } = await db.from('studio_ai_policy').select('*')
    .eq('purpose', purpose).order('version', { ascending: false }).limit(1).maybeSingle();
  if (policyError) redirect('/studio/ai?notice=failed');
  const policy = policyRow ? mapPolicy(policyRow as Record<string, unknown>) : null;
  const prepared = prepareModelRun(purpose, subject, version, fields, { policy, now: new Date() });
  const admin = systemClient();
  const { error } = await admin.from('studio_ai_run').insert({
    purpose: prepared.purpose,
    subject_ref: prepared.subjectRef,
    input_revision: prepared.inputVersion || prepared.inputHash,
    requested_generation: 1,
    policy_version: Number(policy?.version ?? 1),
    provider: policy?.provider ?? 'unconfigured',
    schema_version: 'v1',
    token_counts: { approved_fields: prepared.approvedFields.length, tokens: Object.keys(prepared.tokens).length },
    result_code: prepared.ok ? 'ok' : 'blocked',
    created_by: uid
  });
  if (error) redirect(`/studio/ai?notice=${error.code === '23505' ? 'replay' : 'failed'}`);
  redirect(`/studio/ai?notice=${prepared.ok ? 'run-recorded' : 'run-blocked'}`);
}
