'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { briefPayload, loadWeeklyBrief } from '../../lib/brief';
import { londonToday } from '../../lib/growth';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { featureVisible } from '../../lib/rollout/flags';
import { isIsoDate } from '../../lib/rollout/shared';
import { systemClient } from '../../lib/supabase';

const clean = (value: FormDataEntryValue | null) => String(value ?? '').trim();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Queue the brief through the existing owner email path. No direct send. */
export async function emailBrief() {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!ownerNotificationConfigured()) redirect('/brief?notice=email-off');

  const brief = await loadWeeklyBrief(db, londonToday());
  const { error } = await systemClient().from('studio_notifications').insert({
    event_key: `brief:${brief.window.from}:manual:${randomUUID()}`,
    kind: 'weekly_brief',
    payload: briefPayload(brief)
  });
  redirect(`/brief?notice=${error ? 'email-failed' : 'email-queued'}`);
}

function ownerActor(uid: string, owner: boolean, aal: string | null | undefined) {
  return { uid, role: owner ? 'owner' as const : 'staff' as const, owner, enabled: true, aal };
}

/** Save one immutable snapshot of the ranked daily brief for this owner and day. */
export async function saveBriefSnapshot(form: FormData) {
  const { db, owner, uid, aal } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!featureVisible('F07', ownerActor(uid, owner, aal), process.env)) redirect('/brief?notice=f07-off');

  const localDay = clean(form.get('localDay'));
  const summary = clean(form.get('summary')).slice(0, 1500);
  if (!isIsoDate(localDay) || !summary) redirect('/brief?notice=snapshot-failed');

  let cardRefs: unknown;
  let sourceStatus: unknown;
  try {
    cardRefs = JSON.parse(clean(form.get('cardRefs')) || '[]');
    sourceStatus = JSON.parse(clean(form.get('sourceStatus')) || '{}');
  } catch {
    redirect('/brief?notice=snapshot-failed');
  }
  if (!Array.isArray(cardRefs) || cardRefs.length > 100
    || !sourceStatus || typeof sourceStatus !== 'object' || Array.isArray(sourceStatus)
    || JSON.stringify(cardRefs).length > 50_000 || JSON.stringify(sourceStatus).length > 20_000) {
    redirect('/brief?notice=snapshot-failed');
  }

  const { data: latest, error: latestError } = await db.from('studio_brief_snapshot')
    .select('revision').eq('local_day', localDay).eq('audience_id', uid)
    .order('revision', { ascending: false }).limit(1).maybeSingle();
  if (latestError) redirect('/brief?notice=snapshot-failed');
  const revision = (typeof latest?.revision === 'number' ? latest.revision : 0) + 1;

  const { error } = await db.from('studio_brief_snapshot').insert({
    local_day: localDay,
    audience_id: uid,
    as_of: new Date().toISOString(),
    source_status: sourceStatus,
    card_refs: cardRefs,
    revision,
    summary
  });
  if (error) redirect('/brief?notice=snapshot-failed');
  revalidatePath('/brief');
  redirect('/brief?notice=snapshot-saved');
}

/** Create at most one task for a ranked commercial recommendation. */
export async function createRecommendationTask(form: FormData) {
  const { db, owner, uid, aal } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!featureVisible('F23', ownerActor(uid, owner, aal), process.env)) redirect('/brief?notice=f23-off');

  const recommendationId = clean(form.get('recommendationId'));
  if (!/^[a-z0-9:_-]{8,80}$/i.test(recommendationId)) redirect('/brief?notice=task-failed');

  type RecommendationRow = {
    id: string; title: string | null; action_text: string | null; status: string;
    task_ref: string | null; evidence: unknown;
  };
  let recommendation: RecommendationRow | null = null;
  if (uuidPattern.test(recommendationId)) {
    const { data, error: readError } = await db.from('studio_recommendation')
      .select('id,title,action_text,status,task_ref,evidence')
      .eq('id', recommendationId).maybeSingle();
    if (readError) redirect('/brief?notice=task-failed');
    recommendation = (data as RecommendationRow | null) ?? null;
  }
  if (recommendation?.status === 'task_created' && recommendation.task_ref) {
    redirect('/brief?notice=task-exists');
  }

  const sourceRef = `recommendation:${recommendationId}`;
  const { data: existingTask, error: existingError } = await db.from('studio_tasks')
    .select('id').eq('source_ref', sourceRef).limit(1).maybeSingle();
  if (existingError) redirect('/brief?notice=task-failed');

  let taskId = typeof existingTask?.id === 'string' ? existingTask.id : null;
  if (!taskId) {
    const title = (recommendation?.title || clean(form.get('title')) || recommendation?.action_text
      || clean(form.get('actionText')) || 'Commercial follow-up').slice(0, 180);
    const detail = (recommendation?.action_text || clean(form.get('actionText'))
      || 'Review the weekly commercial report.').slice(0, 4000);
    const { data: task, error: taskError } = await db.from('studio_tasks').insert({
      title,
      detail,
      lane: 'owner',
      agent: 'robin',
      status: 'queued',
      source_ref: sourceRef,
      owner_only: true
    }).select('id').single();
    if (taskError || !task?.id) redirect('/brief?notice=task-failed');
    taskId = task.id;
  }

  if (recommendation) {
    const { error: updateError } = await db.from('studio_recommendation')
      .update({ status: 'task_created', task_ref: taskId })
      .eq('id', recommendationId);
    if (updateError) redirect('/brief?notice=task-failed');
  }
  revalidatePath('/brief');
  redirect('/brief?notice=task-created');
}

/** Dismiss a recommendation with a reason and optional review date. */
export async function dismissRecommendation(form: FormData) {
  const { db, owner, uid, aal } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!featureVisible('F23', ownerActor(uid, owner, aal), process.env)) redirect('/brief?notice=f23-off');

  const recommendationId = clean(form.get('recommendationId'));
  const reason = clean(form.get('reason')).slice(0, 300);
  const reviewOn = clean(form.get('reviewOn'));
  if (!uuidPattern.test(recommendationId) || reason.length < 2 || (reviewOn && !isIsoDate(reviewOn))) {
    redirect('/brief?notice=dismiss-failed');
  }

  const { data: recommendation, error: readError } = await db.from('studio_recommendation')
    .select('id,evidence').eq('id', recommendationId).maybeSingle();
  if (readError || !recommendation) redirect('/brief?notice=dismiss-failed');
  const evidence = recommendation.evidence && typeof recommendation.evidence === 'object' && !Array.isArray(recommendation.evidence)
    ? recommendation.evidence as Record<string, unknown> : {};

  const { error } = await db.from('studio_recommendation').update({
    status: 'dismissed',
    review_on: reviewOn || null,
    evidence: { ...evidence, dismissReason: reason }
  }).eq('id', recommendationId);
  if (error) redirect('/brief?notice=dismiss-failed');
  revalidatePath('/brief');
  redirect('/brief?notice=dismissed');
}
