'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { featureVisible } from '../../../lib/rollout/flags';
import { isIsoDate, isIsoDateTime, isUuid, safeText, wholeNumber } from '../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' : 'staff', owner: member.owner, enabled: true, aal: member.aal };
}

export async function saveCapacityRule(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  if (!featureVisible('F18', actorOf(member), process.env)) redirect('/projects/capacity?notice=disabled');
  if (!owner) redirect('/projects/capacity?notice=denied');
  const memberId = value(form, 'member_id');
  const weekday = wholeNumber(Number(value(form, 'weekday')), 0, 6);
  const effectiveFrom = value(form, 'effective_from');
  const startMinute = wholeNumber(Number(value(form, 'start_minute')), 0, 1440);
  const endMinute = wholeNumber(Number(value(form, 'end_minute')), 0, 1440);
  const reserveBps = wholeNumber(Number(value(form, 'reserve_bps') || '0'), 0, 10000);
  const weeklyRaw = value(form, 'weekly_minutes');
  const weeklyMinutes = weeklyRaw ? wholeNumber(Number(weeklyRaw), 0, 10080) : null;
  const skills = value(form, 'skills').split(',').map((item) => item.trim()).filter(Boolean);
  if (!isUuid(memberId) || weekday === null || !isIsoDate(effectiveFrom) || startMinute === null
    || endMinute === null || endMinute <= startMinute || reserveBps === null
    || (weeklyRaw && weeklyMinutes === null)) {
    redirect('/projects/capacity?notice=invalid');
  }
  const { error } = await db.from('studio_capacity_rule').insert({
    member_id: memberId, weekday, effective_from: effectiveFrom, start_minute: startMinute,
    end_minute: endMinute, reserve_bps: reserveBps, weekly_minutes: weeklyMinutes,
    skills, working_days: [1, 2, 3, 4, 5], created_by: member.uid
  });
  if (error) redirect(`/projects/capacity?notice=${error.code === '23505' ? 'invalid' : 'failed'}`);
  redirect('/projects/capacity?notice=rule');
}

export async function saveCapacityBlock(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  if (!featureVisible('F18', actorOf(member), process.env)) redirect('/projects/capacity?notice=disabled');
  if (!owner) redirect('/projects/capacity?notice=denied');
  const memberId = value(form, 'member_id');
  const origin = value(form, 'origin');
  const startsRaw = value(form, 'starts_at');
  const endsRaw = value(form, 'ends_at');
  const starts = new Date(startsRaw);
  const ends = new Date(endsRaw);
  const title = safeText(value(form, 'title'), 160);
  const projectRef = value(form, 'project_ref') || null;
  if (!isUuid(memberId) || !['leave', 'travel', 'admin', 'manual', 'calendar'].includes(origin)
    || !Number.isFinite(starts.getTime()) || !Number.isFinite(ends.getTime())
    || !isIsoDateTime(starts.toISOString()) || !isIsoDateTime(ends.toISOString())
    || ends.getTime() <= starts.getTime() || (projectRef && !isUuid(projectRef))) {
    redirect('/projects/capacity?notice=invalid');
  }
  const { error } = await db.from('studio_capacity_block').insert({
    origin, member_id: memberId, starts_at: starts.toISOString(), ends_at: ends.toISOString(),
    title, project_ref: projectRef
  });
  if (error) redirect(`/projects/capacity?notice=${error.code === '23505' ? 'invalid' : 'failed'}`);
  redirect('/projects/capacity?notice=block');
}
