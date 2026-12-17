'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { systemClient } from '../../../../lib/supabase';
import { featureVisible } from '../../../../lib/rollout/flags';
import { confirmTime, startTimer, type TimeActor, type TimeEntry, type TimeRate } from '../../../../lib/rollout/f13-time';
import { calculateLinePence, isUuid, safeText, wholeNumber } from '../../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }): TimeActor {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

function defaultRatePence(): number {
  const raw = Number(process.env.STUDIO_DEFAULT_HOURLY_RATE_PENCE ?? '4000');
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 4000;
}

function mapEntry(row: Record<string, unknown>): TimeEntry {
  return {
    id: String(row.id), memberId: String(row.member_id), projectId: row.project_id ? String(row.project_id) : null,
    taskId: row.task_id ? String(row.task_id) : null, stage: row.stage ? String(row.stage) : null,
    activity: row.activity ? String(row.activity) : null,
    startedAt: row.started_at ? String(row.started_at) : null, endedAt: row.ended_at ? String(row.ended_at) : null,
    minutes: row.minutes === null || row.minutes === undefined ? null : Number(row.minutes),
    version: Number(row.version ?? 1), state: String(row.state ?? 'submitted'),
    reversesId: row.reverses_id ? String(row.reverses_id) : null,
    correctionReason: row.correction_reason ? String(row.correction_reason) : null,
    createdAt: row.created_at ? String(row.created_at) : null, updatedAt: row.updated_at ? String(row.updated_at) : null
  };
}

export async function startTimerAction(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  if (!featureVisible('F13', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  const projectId = value(form, 'project');
  if (!isUuid(projectId)) redirect(`/projects/${projectId}/time?notice=invalid`);
  const taskId = value(form, 'task') || null;
  if (taskId && !isUuid(taskId)) redirect(`/projects/${projectId}/time?notice=invalid`);
  const stage = safeText(value(form, 'stage'), 120);
  const activity = safeText(value(form, 'activity'), 200);
  const { data: runningRows, error } = await db.from('studio_time_entry').select('*')
    .eq('member_id', uid).eq('state', 'running').limit(5);
  if (error) redirect(`/projects/${projectId}/time?notice=failed`);
  const started = startTimer(uid, projectId, taskId, {
    actor: actorOf(member), running: ((runningRows ?? []) as Record<string, unknown>[]).map(mapEntry),
    now: new Date().toISOString()
  });
  if (!started.ok || !started.timer) {
    redirect(`/projects/${projectId}/time?notice=${started.code ?? 'failed'}`);
  }
  const { error: insertError } = await db.from('studio_time_entry').insert({
    member_id: uid, project_id: projectId, task_id: taskId, stage, activity,
    started_at: started.timer.startedAt, state: 'running', version: 1
  });
  if (insertError) redirect(`/projects/${projectId}/time?notice=${insertError.code === '23505' ? 'stop-prior-required' : 'failed'}`);
  redirect(`/projects/${projectId}/time?notice=started`);
}

export async function stopTimerAction(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  if (!featureVisible('F13', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  const entryId = value(form, 'entry');
  const version = wholeNumber(Number(value(form, 'version')), 1, 100000);
  if (!isUuid(entryId) || version === null) redirect('/projects?notice=invalid');
  const { data: row, error } = await db.from('studio_time_entry').select('*').eq('id', entryId).maybeSingle();
  if (error || !row) redirect('/projects?notice=failed');
  const projectId = String(row.project_id ?? '');
  if (!owner && String(row.member_id) !== uid) redirect(`/projects/${projectId}/time?notice=own-time-only`);
  if (row.state !== 'running') redirect(`/projects/${projectId}/time?notice=stale-version`);
  const now = new Date();
  const started = row.started_at ? new Date(String(row.started_at)) : now;
  const minutes = Math.max(1, Math.min(1440, Math.round((now.getTime() - started.getTime()) / 60000)));
  const { error: updateError } = await db.from('studio_time_entry').update({
    state: 'submitted', ended_at: now.toISOString(), minutes, version: Number(row.version ?? 1) + 1
  }).eq('id', entryId).eq('version', Number(row.version ?? 1));
  if (updateError) redirect(`/projects/${projectId}/time?notice=failed`);
  redirect(`/projects/${projectId}/time?notice=stopped`);
}

export async function addManualTime(form: FormData) {
  const member = await requireMember();
  const { db, uid } = member;
  if (!featureVisible('F13', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  const projectId = value(form, 'project');
  const minutes = wholeNumber(Number(value(form, 'minutes')), 1, 1440);
  if (!isUuid(projectId) || minutes === null) redirect(`/projects/${projectId}/time?notice=invalid`);
  const stage = safeText(value(form, 'stage'), 120);
  const activity = safeText(value(form, 'activity'), 200);
  const now = new Date();
  const startedAt = new Date(now.getTime() - minutes * 60000).toISOString();
  const { error } = await db.from('studio_time_entry').insert({
    member_id: uid, project_id: projectId, stage, activity, started_at: startedAt,
    ended_at: now.toISOString(), minutes, state: 'submitted', version: 1
  });
  if (error) redirect(`/projects/${projectId}/time?notice=failed`);
  redirect(`/projects/${projectId}/time?notice=added`);
}

export async function confirmTimeAction(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner } = member;
  if (!featureVisible('F13', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  const entryId = value(form, 'entry');
  const minutes = wholeNumber(Number(value(form, 'minutes')), 1, 1440);
  const version = wholeNumber(Number(value(form, 'version')), 1, 100000);
  if (!isUuid(entryId) || minutes === null || version === null) redirect('/projects?notice=invalid');
  const { data: row, error } = await db.from('studio_time_entry').select('*').eq('id', entryId).maybeSingle();
  if (error || !row) redirect('/projects?notice=failed');
  const projectId = String(row.project_id ?? '');
  if (!owner && String(row.member_id) !== uid) redirect(`/projects/${projectId}/time?notice=own-time-only`);
  const entry = mapEntry(row);
  const rate = defaultRatePence();
  const rates: TimeRate[] = [{ rateVersion: 'default-v1', hourlyRatePence: rate, effectiveFrom: '2020-01-01' }];
  const now = new Date().toISOString();
  const result = confirmTime(entryId, minutes, version, {
    entry, rates, actor: actorOf(member), now
  });
  if (!result.ok || !result.entry) redirect(`/projects/${projectId}/time?notice=${result.code ?? 'failed'}`);
  const startedAt = entry.startedAt ?? new Date(Date.now() - minutes * 60000).toISOString();
  const endedAt = entry.endedAt ?? now;
  const { error: updateError } = await db.from('studio_time_entry').update({
    state: 'confirmed', minutes, version: result.entry.version ?? version + 1,
    started_at: startedAt, ended_at: endedAt
  }).eq('id', entryId).eq('version', version);
  if (updateError) redirect(`/projects/${projectId}/time?notice=stale-version`);
  const costPence = result.cost?.costPence ?? calculateLinePence({ method: 'minutes', minutes, hourlyRatePence: rate });
  const admin = systemClient();
  const { error: costError } = await admin.from('studio_private_cost').upsert({
    entry_id: entryId, rate_version: result.cost?.rateVersion ?? 'default-v1',
    rate_pence: result.cost?.ratePence ?? rate, cost_pence: costPence, calculated_by: uid
  }, { onConflict: 'entry_id', ignoreDuplicates: true });
  if (costError) redirect(`/projects/${projectId}/time?notice=cost-failed`);
  redirect(`/projects/${projectId}/time?notice=confirmed`);
}

export async function saveEffortPlan(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  if (!featureVisible('F13', actorOf(member), process.env)) redirect('/projects?notice=disabled');
  if (!owner) redirect('/projects?notice=denied');
  const projectId = value(form, 'project');
  const stage = safeText(value(form, 'stage'), 120);
  const role = safeText(value(form, 'role'), 80);
  const parseOptional = (raw: string) => raw === '' ? null : wholeNumber(Number(raw), 0, 1_000_000);
  const remaining = parseOptional(value(form, 'remaining_minutes'));
  const base = parseOptional(value(form, 'base_minutes'));
  const unapproved = parseOptional(value(form, 'unapproved_minutes'));
  if (!isUuid(projectId) || !stage || !role
    || (value(form, 'remaining_minutes') !== '' && remaining === null)
    || (value(form, 'base_minutes') !== '' && base === null)
    || (value(form, 'unapproved_minutes') !== '' && unapproved === null)) {
    redirect(`/projects/${projectId}/time?notice=invalid`);
  }
  const { error } = await db.from('studio_effort_plan').upsert({
    project_id: projectId, stage, role, remaining_minutes: remaining, base_minutes: base,
    unapproved_minutes: unapproved, as_of: new Date().toISOString(), updated_by: member.uid
  }, { onConflict: 'project_id,stage,role' });
  if (error) redirect(`/projects/${projectId}/time?notice=failed`);
  redirect(`/projects/${projectId}/time?notice=plan-saved`);
}
