'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import {
  formatPounds, growthChannels, growthHref, growthMoneyPence, isCampaignStatus, isGrowthChannel,
  isOpportunityStage, isSocialPostStatus, londonToday, parseGrowthLeadFilter, type Opportunity
} from '../../lib/growth';
import { isEnquiryId, studioDate, type Agent } from '../../lib/studio';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const growthUrl = (notice: string, anchor: string, leads?: string) =>
  `${growthHref({ notice, leads: parseGrowthLeadFilter(leads) })}#${anchor}`;

function revalidateGrowth() {
  revalidatePath('/growth');
  revalidatePath('/brief');
  revalidatePath('/');
}

function money(raw: string): number | null | undefined {
  const pence = growthMoneyPence(raw);
  if (pence === undefined || (pence !== null && pence > 100_000_000)) return undefined;
  return pence;
}

function dateValue(raw: string): string | null | undefined {
  if (!raw) return null;
  const date = studioDate(raw);
  return date ? date.slice(0, 10) : undefined;
}

function campaignValue(form: FormData): string | null | undefined {
  const campaign = value(form, 'campaign');
  if (!campaign) return null;
  return isEnquiryId(campaign) ? campaign : undefined;
}

/** Re-read a lead so quick moves keep every other recorded field intact. */
async function loadLead(db: Awaited<ReturnType<typeof requireMember>>['db'], id: string): Promise<Opportunity | null> {
  const { data, error } = await db.from('studio_opportunities').select('*').eq('id', id).maybeSingle();
  return error || !data ? null : data as Opportunity;
}

async function saveLead(db: Awaited<ReturnType<typeof requireMember>>['db'], id: string, lead: Opportunity, next: {
  stage: Opportunity['stage']; lesson?: string | null; lastContact?: string | null;
}) {
  return db.rpc('studio_update_opportunity', {
    op: id,
    op_stage: next.stage,
    op_value_pence: lead.value_pence,
    op_next_step: lead.next_step ?? null,
    op_next_on: lead.next_on,
    op_last_contact: next.lastContact === undefined ? lead.last_contact_on : next.lastContact,
    op_lesson: next.lesson === undefined ? lead.lesson ?? null : next.lesson
  });
}

export async function createOpportunity(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const leads = value(form, 'leads');
  const name = value(form, 'name');
  const channel = value(form, 'channel');
  const stage = value(form, 'stage');
  const contact = value(form, 'contact_name');
  const nextStep = value(form, 'next_step');
  const source = value(form, 'source_note');
  const nextOn = dateValue(value(form, 'next_on'));
  const pence = money(value(form, 'value'));
  const campaign = campaignValue(form);
  if (!name || name.length > 120 || !isGrowthChannel(channel) || !isOpportunityStage(stage) ||
      contact.length > 120 || nextStep.length > 300 || source.length > 200 || nextOn === undefined ||
      pence === undefined || campaign === undefined) {
    redirect(growthUrl('invalid', 'pipeline', leads));
  }
  const { data, error } = await db.rpc('studio_create_opportunity', {
    op_name: name, op_channel: channel, op_stage: stage, op_value_pence: pence,
    op_contact: contact || null, op_next_step: nextStep || null, op_next_on: nextOn, op_source: source || null
  });
  const id = typeof data === 'string' ? data : null;
  if (error || !id) redirect(growthUrl('failed', 'pipeline', leads));

  let linked = true;
  if (campaign) {
    const { data: set, error: linkError } = await db.rpc('studio_set_lead_campaign', { op: id, camp: campaign });
    linked = !linkError && set === true;
  }
  revalidateGrowth();
  redirect(growthUrl(linked ? 'lead-added' : 'campaign-failed', `lead-${id}`, leads));
}

export async function updateOpportunity(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const leads = value(form, 'leads');
  const id = value(form, 'lead');
  const stage = value(form, 'stage');
  const nextStep = value(form, 'next_step');
  const lesson = value(form, 'lesson');
  const nextOn = dateValue(value(form, 'next_on'));
  const lastContact = dateValue(value(form, 'last_contact_on'));
  const pence = money(value(form, 'value'));
  const campaign = campaignValue(form);
  if (!isEnquiryId(id) || !isOpportunityStage(stage) || nextStep.length > 300 || lesson.length > 800 ||
      nextOn === undefined || lastContact === undefined || pence === undefined || campaign === undefined) {
    redirect(growthUrl('invalid', 'pipeline', leads));
  }
  const { data, error } = await db.rpc('studio_update_opportunity', {
    op: id, op_stage: stage, op_value_pence: pence, op_next_step: nextStep || null,
    op_next_on: nextOn, op_last_contact: lastContact, op_lesson: lesson || null
  });
  if (error || !data) redirect(growthUrl('failed', 'pipeline', leads));

  const { data: set, error: linkError } = await db.rpc('studio_set_lead_campaign', { op: id, camp: campaign });
  revalidateGrowth();
  redirect(growthUrl(!linkError && set === true ? 'lead-updated' : 'campaign-failed', `lead-${id}`, leads));
}

/** One-click stage move from a card or dialog. Keeps every other field intact. */
export async function moveLeadStage(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const leads = value(form, 'leads');
  const id = value(form, 'lead');
  const stage = value(form, 'stage');
  if (!isEnquiryId(id) || !isOpportunityStage(stage) || stage === 'lost') redirect(growthUrl('invalid', 'pipeline', leads));
  const lead = await loadLead(db, id);
  if (!lead) redirect(growthUrl('failed', 'pipeline', leads));
  const { data, error } = await saveLead(db, id, lead, { stage });
  if (error || !data) redirect(growthUrl('failed', 'pipeline', leads));
  revalidateGrowth();
  redirect(growthUrl('lead-moved', `lead-${id}`, leads));
}

/** Record that the studio contacted this lead today (London date). */
export async function markLeadContacted(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const leads = value(form, 'leads');
  const id = value(form, 'lead');
  if (!isEnquiryId(id)) redirect(growthUrl('invalid', 'pipeline', leads));
  const lead = await loadLead(db, id);
  if (!lead) redirect(growthUrl('failed', 'pipeline', leads));
  const { data, error } = await saveLead(db, id, lead, { stage: lead.stage, lastContact: londonToday() });
  if (error || !data) redirect(growthUrl('failed', 'pipeline', leads));
  revalidateGrowth();
  redirect(growthUrl('lead-contacted', `lead-${id}`, leads));
}

/** Save or correct the lesson on a won or lost lead. */
export async function saveLeadLesson(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const leads = value(form, 'leads');
  const id = value(form, 'lead');
  const lesson = value(form, 'lesson');
  if (!isEnquiryId(id) || !lesson || lesson.length > 800) redirect(growthUrl('invalid', 'pipeline', leads));
  const lead = await loadLead(db, id);
  if (!lead) redirect(growthUrl('failed', 'pipeline', leads));
  const { data, error } = await saveLead(db, id, lead, { stage: lead.stage, lesson });
  if (error || !data) redirect(growthUrl('failed', 'pipeline', leads));
  revalidateGrowth();
  redirect(growthUrl('lead-updated', `lead-${id}`, leads));
}

/** Mark an open lead lost and record why, in one step. */
export async function markLeadLost(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const leads = value(form, 'leads');
  const id = value(form, 'lead');
  const lesson = value(form, 'lesson');
  if (!isEnquiryId(id) || !lesson || lesson.length > 800) redirect(growthUrl('invalid', 'pipeline', leads));
  const lead = await loadLead(db, id);
  if (!lead || lead.stage === 'won' || lead.stage === 'lost') redirect(growthUrl('failed', 'pipeline', leads));
  const { data, error } = await saveLead(db, id, lead, { stage: 'lost', lesson });
  if (error || !data) redirect(growthUrl('failed', 'pipeline', leads));
  revalidateGrowth();
  redirect(growthUrl('lead-updated', `lead-${id}`, leads));
}

export async function createCampaign(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const name = value(form, 'name');
  const goal = value(form, 'goal');
  const channel = value(form, 'channel');
  const status = value(form, 'status');
  const starts = dateValue(value(form, 'starts_on'));
  const ends = dateValue(value(form, 'ends_on'));
  const notes = value(form, 'notes');
  const budget = money(value(form, 'budget'));
  if (!name || name.length > 120 || !goal || goal.length > 500 || !isGrowthChannel(channel) ||
      !isCampaignStatus(status) || starts === undefined || ends === undefined || notes.length > 800 ||
      budget === undefined || (starts && ends && ends < starts)) {
    redirect(growthUrl('invalid', 'campaigns'));
  }
  const { data, error } = await db.rpc('studio_create_campaign', {
    c_name: name, c_goal: goal, c_channel: channel, c_status: status,
    c_starts: starts, c_ends: ends, c_budget_pence: budget, c_notes: notes || null
  });
  const id = typeof data === 'string' ? data : null;
  if (!error && id) revalidateGrowth();
  redirect(error || !id ? growthUrl('failed', 'campaigns') : growthUrl('campaign-added', `campaign-${id}`));
}

export async function updateCampaign(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const id = value(form, 'campaign');
  const status = value(form, 'status');
  const notes = value(form, 'notes');
  if (!isEnquiryId(id) || !isCampaignStatus(status) || notes.length > 800) {
    redirect(growthUrl('invalid', 'campaigns'));
  }
  const { data, error } = await db.rpc('studio_update_campaign', {
    camp: id, c_status: status, c_notes: notes || null
  });
  if (!error && data) revalidateGrowth();
  redirect(error || !data ? growthUrl('failed', 'campaigns') : growthUrl('campaign-updated', `campaign-${id}`));
}

/** One-click status change that keeps the saved notes. */
export async function setCampaignStatus(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const id = value(form, 'campaign');
  const status = value(form, 'status');
  if (!isEnquiryId(id) || !isCampaignStatus(status)) redirect(growthUrl('invalid', 'campaigns'));
  const { data: row, error: readError } = await db.from('studio_campaigns').select('notes').eq('id', id).maybeSingle();
  if (readError || !row) redirect(growthUrl('failed', 'campaigns'));
  const { data, error } = await db.rpc('studio_update_campaign', {
    camp: id, c_status: status, c_notes: (row as { notes: string | null }).notes
  });
  if (!error && data) revalidateGrowth();
  redirect(error || !data ? growthUrl('failed', 'campaigns') : growthUrl('campaign-updated', `campaign-${id}`));
}

export async function createSocialPost(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const channel = value(form, 'channel');
  const idea = value(form, 'idea');
  const planned = dateValue(value(form, 'planned_on'));
  const campaign = campaignValue(form);
  if (!isGrowthChannel(channel) || !idea || idea.length > 500 || planned === undefined || planned === null
    || campaign === undefined) {
    redirect(growthUrl('social-invalid', 'social-plan'));
  }
  const { data, error } = await db.rpc('studio_create_social_post', {
    s_channel: channel, s_idea: idea, s_planned: planned, s_campaign: campaign
  });
  const id = typeof data === 'string' ? data : null;
  if (!error && id) revalidateGrowth();
  redirect(error || !id ? growthUrl('failed', 'social-plan') : growthUrl('post-added', `post-${id}`));
}

export async function updateSocialPost(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const id = value(form, 'post');
  const status = value(form, 'status');
  const result = value(form, 'result');
  if (!isEnquiryId(id) || !isSocialPostStatus(status) || result.length > 500) {
    redirect(growthUrl('social-invalid', 'social-plan'));
  }
  const { data, error } = await db.rpc('studio_update_social_post', {
    p: id, s_status: status, s_result: result || null
  });
  if (!error && data) revalidateGrowth();
  redirect(error || !data ? growthUrl('failed', 'social-plan') : growthUrl('post-updated', `post-${id}`));
}

export async function saveGrowthReview(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const month = value(form, 'month');
  const focus = value(form, 'focus');
  const date = studioDate(month);
  if (!date || !/^\d{4}-\d{2}-01$/.test(month) || !focus || focus.length > 500) {
    redirect(growthUrl('review-invalid', 'missed'));
  }
  const { data, error } = await db.rpc('studio_save_growth_review', {
    review_month: month, review_focus: focus
  });
  if (!error && data) revalidateGrowth();
  redirect(error || !data ? growthUrl('failed', 'missed') : growthUrl('review-saved', 'missed'));
}

export async function queueAngela(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const campaignId = value(form, 'campaign');
  const focus = value(form, 'focus');
  if ((campaignId && !isEnquiryId(campaignId)) || focus.length > 500) redirect(growthUrl('invalid', 'campaigns'));

  let campaign: {
    name: string; goal: string; channel: keyof typeof growthChannels; status: string;
    starts_on: string | null; ends_on: string | null; budget_pence: number | null; notes: string | null;
  } | null = null;
  if (campaignId) {
    const { data, error } = await db.from('studio_campaigns')
      .select('name,goal,channel,status,starts_on,ends_on,budget_pence,notes')
      .eq('id', campaignId).maybeSingle();
    if (error || !data) redirect(growthUrl('failed', 'campaigns'));
    campaign = data;
  }

  const detail = [
    campaign ? `Campaign: ${campaign.name}` : 'New campaign plan for the studio.',
    campaign ? `Goal: ${campaign.goal}` : '',
    campaign ? `Channel: ${growthChannels[campaign.channel]}` : '',
    campaign ? `Status: ${campaign.status}` : '',
    campaign?.starts_on ? `Starts: ${campaign.starts_on}` : '',
    campaign?.ends_on ? `Ends: ${campaign.ends_on}` : '',
    campaign?.budget_pence !== null && campaign?.budget_pence !== undefined ? `Budget: ${formatPounds(campaign.budget_pence)}` : '',
    campaign?.notes ? `Notes: ${campaign.notes}` : '',
    focus ? `John asks: ${focus}` : '',
    'Return a short plan for John: who to reach, the channel, three content ideas, one simple measure and the next action. Do not invent results, reach or spend.'
  ].filter(Boolean).join('\n').slice(0, 8000);

  const { data, error } = await db.from('studio_tasks').insert({
    title: (campaign ? `Marketing plan: ${campaign.name}` : 'Plan the next marketing campaign').slice(0, 160),
    detail, lane: 'Studio', agent: 'angela' satisfies Agent, source_ref: 'growth'
  }).select('id').single();
  if (!error && data) startAgentWorkNow(data.id);
  redirect(error ? growthUrl('failed', 'campaigns') : growthUrl('angela', campaignId ? `campaign-${campaignId}` : 'campaigns'));
}

// GR-05: the owner records and approves the evidence that F27 packs may use.
const evidenceKinds = ['fact', 'quote', 'award', 'before_after', 'visual_review', 'service_term', 'location_term', 'outcome'] as const;
type EvidenceKind = typeof evidenceKinds[number];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function evidenceRedirect(projectId: string, notice: string) {
  const project = uuidPattern.test(projectId) ? `&project=${projectId}` : '';
  redirect(`/growth?view=content${project}&notice=${notice}#evidence`);
}

export async function saveProjectEvidence(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/growth?view=content&notice=denied#evidence');
  const project = value(form, 'project');
  const kind = value(form, 'kind') as EvidenceKind;
  if (!uuidPattern.test(project) || !evidenceKinds.includes(kind)) {
    evidenceRedirect(project, 'evidence-invalid');
  }
  const evidenceKey = value(form, 'evidence_key');
  const label = value(form, 'label');
  const textValue = value(form, 'value');
  const sourceRef = value(form, 'source_ref');
  const clientLabel = value(form, 'client_label');
  const beforeHash = value(form, 'before_hash');
  const afterHash = value(form, 'after_hash');
  const room = value(form, 'room');
  const viewpointConfirmed = value(form, 'viewpoint') === 'yes';
  const approved = value(form, 'approved') === 'yes';
  const verified = value(form, 'verified') === 'yes';
  if (evidenceKey.length > 120 || label.length > 160 || textValue.length > 2000 ||
      sourceRef.length > 300 || clientLabel.length > 120 || beforeHash.length > 120 ||
      afterHash.length > 120 || room.length > 160) {
    evidenceRedirect(project, 'evidence-invalid');
  }
  const needsValue = kind !== 'before_after' && kind !== 'visual_review';
  const needsSource = kind === 'fact' || kind === 'quote' || kind === 'award' || kind === 'outcome';
  if ((needsValue && !textValue) || (needsSource && !sourceRef)) {
    evidenceRedirect(project, 'evidence-invalid');
  }
  if (kind === 'before_after' && (!beforeHash || !afterHash)) {
    evidenceRedirect(project, 'evidence-invalid');
  }
  if (kind === 'visual_review' && !evidenceKey) {
    evidenceRedirect(project, 'evidence-invalid');
  }
  const metadata = kind === 'before_after'
    ? { beforeHash, afterHash, room: room || null, roomIdentity: evidenceKey || room || null,
      viewpointConfirmed, sameRoom: true }
    : kind === 'visual_review'
      ? { room: room || null, viewpointConfirmed }
      : {};
  const { error } = await db.from('studio_project_evidence').insert({
    project_id: project, kind,
    evidence_key: evidenceKey || null,
    label: label || null,
    value: textValue || null,
    source_ref: sourceRef || null,
    client_label: kind === 'quote' ? clientLabel || null : null,
    approved, verified: kind === 'award' || kind === 'outcome' ? verified : false,
    metadata
  });
  evidenceRedirect(project, error ? 'failed' : 'evidence-saved');
}

export async function deleteProjectEvidence(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/growth?view=content&notice=denied#evidence');
  const id = value(form, 'evidence');
  const project = value(form, 'project');
  if (!uuidPattern.test(id)) evidenceRedirect(project, 'evidence-invalid');
  const { error } = await db.from('studio_project_evidence').delete().eq('id', id);
  evidenceRedirect(project, error ? 'failed' : 'evidence-deleted');
}

export async function setProjectEvidenceApproval(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/growth?view=content&notice=denied#evidence');
  const id = value(form, 'evidence');
  const project = value(form, 'project');
  const approved = value(form, 'approved') === 'yes';
  if (!uuidPattern.test(id)) evidenceRedirect(project, 'evidence-invalid');
  const { error } = await db.from('studio_project_evidence').update({ approved }).eq('id', id);
  evidenceRedirect(project, error ? 'failed' : 'evidence-saved');
}
