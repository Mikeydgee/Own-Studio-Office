'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { createCampaignCode } from '../../lib/rollout/f28-attribution';
import { isIsoDate, londonToday, sha256 } from '../../lib/rollout/shared';
import { loadContentData } from './rollout-data';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const, enabled: true, aal: member.aal ?? null };
}

function money(raw: string): number | null {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export async function prepareContentPack(form: FormData) {
  const member = await requireMember();
  if (!featureVisible('F27', actorOf(member), process.env)) redirect('/growth?view=content&notice=denied');
  const projectId = value(form, 'project');
  const rightsVersion = value(form, 'rights_version') || 'v1';
  const channels = form.getAll('channels').map(String).filter(Boolean);
  if (!projectId || !channels.length) redirect(`/growth?view=content&project=${projectId}&notice=invalid`);
  const today = londonToday();
  const data = await loadContentData(member.db, today, projectId, rightsVersion, channels);
  if (!data.preview?.ok || !data.preview.sourceHash) {
    redirect(`/growth?view=content&project=${projectId}&notice=blocked`);
  }
  const preview = data.preview;
  const { data: pack, error: packError } = await member.db.from('studio_content_pack').insert({
    project_id: projectId, source_hash: preview.sourceHash, version: preview.version,
    state: preview.blocked ? 'review' : 'draft',
    facts: {
      rightsVersion, issues: preview.issues, releaseCalendar: preview.releaseCalendar,
      previews: preview.previews.map((variant) => ({
        channel: variant.channel, kind: variant.kind, title: variant.title,
        state: variant.state, issues: variant.issues, publishKey: variant.publishKey
      }))
    }
  }).select('id').single();
  if (packError || !pack?.id) redirect(`/growth?view=content&project=${projectId}&notice=failed`);
  for (const variant of preview.variants) {
    await member.db.from('studio_content_variant').insert({
      pack_id: pack.id, channel: variant.channel, body: variant.body,
      asset_hashes: variant.assetHashes, publish_key: variant.publishKey,
      state: variant.state === 'blocked' ? 'blocked' : 'draft'
    });
  }
  revalidatePath('/growth');
  redirect(`/growth?view=content&project=${projectId}&notice=pack-created`);
}

export async function approveContentVariant(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F27', actorOf(member), process.env)) {
    redirect('/growth?view=content&notice=denied');
  }
  const id = value(form, 'variant');
  if (!id) redirect('/growth?view=content&notice=invalid');
  const { data: variant } = await member.db.from('studio_content_variant')
    .select('id,publish_key,state').eq('id', id).maybeSingle();
  if (!variant || variant.state === 'blocked') redirect('/growth?view=content&notice=invalid');
  const { error } = await member.db.from('studio_content_variant').update({
    state: 'approved', approval_ref: `approval:${variant.publish_key}`,
    approved_by: member.uid, approved_at: new Date().toISOString()
  }).eq('id', id);
  if (error) redirect('/growth?view=content&notice=failed');
  revalidatePath('/growth');
  redirect('/growth?view=content&notice=variant-approved');
}

export async function publishContentVariant(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F27', actorOf(member), process.env)) {
    redirect('/growth?view=content&notice=denied');
  }
  const id = value(form, 'variant');
  const url = value(form, 'publication_url');
  if (!id) redirect('/growth?view=content&notice=invalid');
  const { data: variant } = await member.db.from('studio_content_variant')
    .select('id,publish_key,state').eq('id', id).maybeSingle();
  if (!variant || variant.state !== 'approved') redirect('/growth?view=content&notice=invalid');
  const { error } = await member.db.from('studio_content_variant').update({
    state: 'published', publication_ref: `receipt:${variant.publish_key}`,
    publication_url: url || null
  }).eq('id', id);
  if (error) redirect('/growth?view=content&notice=failed');
  revalidatePath('/growth');
  redirect('/growth?view=content&notice=variant-published');
}

export async function withdrawContentVariant(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F27', actorOf(member), process.env)) {
    redirect('/growth?view=content&notice=denied');
  }
  const id = value(form, 'variant');
  if (!id) redirect('/growth?view=content&notice=invalid');
  const { error } = await member.db.from('studio_content_variant').update({ state: 'withdrawn' }).eq('id', id);
  if (error) redirect('/growth?view=content&notice=failed');
  revalidatePath('/growth');
  redirect('/growth?view=content&notice=variant-withdrawn');
}

export async function addCampaignTouch(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F28', actorOf(member), process.env)) {
    redirect('/growth?view=results&notice=denied');
  }
  const enquiryId = value(form, 'enquiry_id');
  const channel = value(form, 'channel');
  const kind = value(form, 'kind') || 'other';
  const basis = value(form, 'basis') || 'voluntary';
  const sourceCode = value(form, 'source_code');
  const campaignId = value(form, 'campaign_id');
  if (!enquiryId || !channel || !['first_touch', 'assist', 'manual_correction', 'voluntary'].includes(basis)
    || !['referral', 'social', 'search', 'direct', 'campaign', 'event', 'other'].includes(kind)) {
    redirect('/growth?view=results&notice=invalid');
  }
  const { error } = await member.db.from('studio_campaign_touch').insert({
    enquiry_id: enquiryId, channel, kind, basis, source_code: sourceCode || null,
    campaign_id: campaignId || null, observed_at: new Date().toISOString()
  });
  if (error) redirect('/growth?view=results&notice=failed');
  revalidatePath('/growth');
  redirect('/growth?view=results&notice=touch-saved');
}

export async function addCampaignCost(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F28', actorOf(member), process.env)) {
    redirect('/growth?view=results&notice=denied');
  }
  const period = value(form, 'period');
  const campaignId = value(form, 'campaign_id');
  const pence = money(value(form, 'amount'));
  const evidenceRef = value(form, 'evidence_ref');
  if (!campaignId || pence === null || !/^\d{4}-\d{2}$/.test(period)) {
    redirect('/growth?view=results&notice=invalid');
  }
  const { error } = await member.db.from('studio_campaign_cost').upsert({
    period: `${period}-01`, campaign_id: campaignId, pence, evidence_ref: evidenceRef || null
  }, { onConflict: 'period,campaign_id' });
  if (error) redirect('/growth?view=results&notice=failed');
  revalidatePath('/growth');
  redirect('/growth?view=results&notice=cost-saved');
}

export async function createAttributionCode(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F28', actorOf(member), process.env)) {
    redirect('/growth?view=results&notice=denied');
  }
  const channel = value(form, 'channel');
  if (!channel) redirect('/growth?view=results&notice=invalid');
  const code = createCampaignCode(channel);
  redirect(`/growth?view=results&code=${encodeURIComponent(code)}`);
}
