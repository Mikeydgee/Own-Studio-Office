'use server';

import { createHash, randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { upsertResponse, type ResponseObligation } from '../../lib/rollout/f03-response';
import { qualify, type QualificationPolicy } from '../../lib/rollout/f09-qualification';
import { compileOffer, recordProposalDecision, type ProposalBriefRevision } from '../../lib/rollout/f12-proposal';
import type { PriceLineInput, ServicePolicyRevision } from '../../lib/rollout/f10-pricing';
import { sha256 } from '../../lib/rollout/shared';
import { outboundConfigured } from '../../lib/config';
import { getEnquiry } from '../../lib/enquiries';
import { enquiryStatuses, parseEnquiryFilter, type EnquiryActionState } from '../../lib/enquiry-pipeline';
import { growthMoneyPence, londonToday } from '../../lib/growth';
import { fileBucket } from '../../lib/intake-files';
import {
  defaultValidUntil, maxItemDescription, maxQuotePence, quoteItemsFromForm, quoteScope, quoteTotal
} from '../../lib/quote-document';
import { buildQuotePdf } from '../../lib/quote-pdf';
import { systemClient } from '../../lib/supabase';
import { isEnquiryId, studioDate } from '../../lib/studio';

const destinationFor = (enquiryId: string, filter: unknown) => {
  const safe = parseEnquiryFilter(filter);
  return `/enquiries?enquiry=${enquiryId}${safe === 'all' ? '' : `&filter=${safe}`}`;
};

const pick = (form: FormData, keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, String(form.get(key) ?? '')]));

const proposalFields = [
  'client_name', 'project_title', 'scope', 'sent_on', 'valid_until',
  'item_0_description', 'item_0_amount', 'item_1_description', 'item_1_amount', 'item_2_description', 'item_2_amount'
];

/** Owner-only. Move the pipeline and keep the note. Validation errors keep the input. */
export async function updateEnquiry(_previous: EnquiryActionState | undefined, form: FormData): Promise<EnquiryActionState> {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = destinationFor(enquiryId, form.get('filter'));
  const status = String(form.get('status') ?? '');
  const note = String(form.get('note') ?? '').trim();
  const values = { status, note };
  if (!Object.hasOwn(enquiryStatuses, status) || note.length > 2000) {
    return { error: 'Choose a pipeline status and keep the note under 2,000 characters.', values };
  }
  if (!await getEnquiry(enquiryId).catch(() => null)) {
    return { error: 'The website enquiry could not be read. Try again when the feed is available.', values };
  }
  const { error } = await db.from('studio_enquiries').upsert({ enquiry_id: enquiryId, status, owner_note: note });
  if (error) return { error: 'The pipeline could not be updated. Refresh and try again.', values };
  redirect(`${destination}&notice=saved#enquiry-detail`);
}

/** Owner-only. Record the quote amount and date; the database moves the pipeline to Quoted. */
export async function recordEnquiryQuote(_previous: EnquiryActionState | undefined, form: FormData): Promise<EnquiryActionState> {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = destinationFor(enquiryId, form.get('filter'));
  const amount = String(form.get('amount') ?? '');
  const sentOn = String(form.get('sent_on') ?? '');
  const values = { amount, sent_on: sentOn };
  const pence = growthMoneyPence(amount.trim());
  const sent = studioDate(sentOn.trim());
  if (pence === undefined || pence === null || pence > 100_000_000 || !sent) {
    return { error: 'Enter a quote amount in pounds, for example 2400, and a valid sent date.', values };
  }
  const { data, error } = await db.rpc('studio_record_enquiry_quote', {
    e: enquiryId, e_pence: pence, e_sent: sent.slice(0, 10)
  });
  if (error || !data) {
    return { error: 'The quote could not be saved. The enquiry may already be won or lost.', values };
  }
  redirect(`${destination}&notice=quote-saved#enquiry-detail`);
}

/** Owner-only. Make a stored proposal PDF version. Earlier versions stay. */
export async function createQuoteDocument(_previous: EnquiryActionState | undefined, form: FormData): Promise<EnquiryActionState> {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = destinationFor(enquiryId, form.get('filter'));
  const values = pick(form, proposalFields);
  const enquiry = await getEnquiry(enquiryId).catch(() => null);
  if (!enquiry) {
    return { error: 'The website enquiry could not be read, so the PDF was not made.', values };
  }

  const { data: pipeline } = await db.from('studio_enquiries')
    .select('quote_pence,quote_sent_on').eq('enquiry_id', enquiryId).maybeSingle();
  const recorded = pipeline?.quote_pence ?? null;
  const sentOn = studioDate(values.sent_on.trim())?.slice(0, 10)
    ?? pipeline?.quote_sent_on ?? londonToday();
  const validUntil = studioDate(values.valid_until.trim())?.slice(0, 10)
    ?? defaultValidUntil(sentOn);

  const items = quoteItemsFromForm((name) => values[name] ?? '');
  if (!items.length && recorded !== null) {
    items.push({
      description: `Design services${enquiry.enquiry_type ? ` — ${enquiry.enquiry_type}` : ''}`.slice(0, maxItemDescription),
      amount_pence: recorded
    });
  }
  const total = quoteTotal(items);
  const clientName = (values.client_name.trim() || enquiry.contact_name || 'Customer').slice(0, 120);
  const projectTitle = (values.project_title.trim()
    || `${enquiry.enquiry_type || 'Interior design'} project`).slice(0, 160);
  const scope = quoteScope(values.scope, enquiry.enquiry_type);
  if (!items.length || total <= 0 || total > maxQuotePence || validUntil < sentOn) {
    return {
      error: 'Add at least one line with a description and a positive amount. The valid-until date must be on or after the quote date.',
      values
    };
  }

  const { data: latest, error: versionError } = await db.from('studio_quote_documents')
    .select('version').eq('enquiry_id', enquiryId).order('version', { ascending: false }).limit(1).maybeSingle();
  if (versionError) return { error: 'The proposal PDF could not be saved. Try again.', values };
  const version = (latest?.version ?? 0) + 1;
  if (version > 999) return { error: 'This enquiry already has the maximum number of proposal versions.', values };

  const id = randomUUID();
  const path = `quotes/${enquiryId}/${id}.pdf`;
  const pdf = buildQuotePdf({
    reference: enquiry.reference, clientName, projectTitle, scope, items,
    totalPence: total, sentOn, validUntil, version
  });
  const digest = createHash('sha256').update(pdf).digest('hex');

  let storage: ReturnType<typeof systemClient>;
  try {
    storage = systemClient();
  } catch {
    return { error: 'The PDF could not be stored. Check the Supabase keys in Integrations, then try again.', values };
  }
  const { error: uploadError } = await storage.storage.from(fileBucket)
    .upload(path, Buffer.from(pdf), { contentType: 'application/pdf', upsert: false, cacheControl: '0' });
  if (uploadError) {
    return { error: 'The PDF could not be stored. Check the Supabase keys in Integrations, then try again.', values };
  }

  const { error } = await db.rpc('studio_create_quote_document', {
    doc: id, doc_version: version, e: enquiryId, doc_client: clientName, doc_title: projectTitle,
    doc_scope: scope, doc_items: items, doc_sent: sentOn, doc_valid: validUntil,
    doc_path: path, doc_digest: digest, doc_bytes: pdf.length
  });
  if (error) {
    await storage.storage.from(fileBucket).remove([path]).catch(() => undefined);
    return { error: 'The proposal PDF could not be saved. Try again.', values };
  }
  redirect(`${destination}&notice=quote-created#quote-documents`);
}

/** Owner-only. Queue the exact approved proposal email. Never sends directly. */
export async function sendQuoteDocument(_previous: EnquiryActionState | undefined, form: FormData): Promise<EnquiryActionState> {
  const { db, owner } = await requireMember();
  const documentId = form.get('document');
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(documentId) || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = destinationFor(enquiryId, form.get('filter'));
  const recipient = String(form.get('recipient') ?? '');
  const subject = String(form.get('subject') ?? '');
  const body = String(form.get('body') ?? '');
  const values = { recipient, subject, body };
  if (!outboundConfigured()) {
    return { error: 'Email sending is not configured. The PDF is still saved and can be downloaded.', values };
  }

  const to = recipient.trim().toLowerCase();
  const cleanSubject = subject.trim();
  const cleanBody = body.trim();
  if (!to || to.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)
    || !cleanSubject || cleanSubject.length > 160 || /[\u0000-\u001f\u007f]/.test(cleanSubject)
    || !cleanBody || cleanBody.length > 10000 || form.get('confirmed') !== 'yes') {
    return { error: 'Check the recipient, subject, message and approval box.', values };
  }

  const { data, error } = await db.rpc('studio_queue_quote_document', {
    doc: documentId, q_recipient: to, q_subject: cleanSubject, q_body: cleanBody
  });
  if (error) {
    return {
      error: error.code === '23505' ? 'This version is already queued.' : 'The message could not be queued. Try again.',
      values
    };
  }
  if (data !== true) {
    return { error: 'This version could not be queued. It may already be sent.', values };
  }
  redirect(`${destination}&notice=quote-queued#quote-documents`);
}

/** Owner-only. Remember that this enquiry is not a lead. Growth uses this action too. */
export async function skipEnquiryLead(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const from = form.get('from') === 'growth' ? 'growth' : 'enquiries';
  const filter = parseEnquiryFilter(form.get('filter'));
  const { data, error } = await db.rpc('studio_skip_enquiry_lead', { e: enquiryId });
  const saved = !error && data === true;
  redirect(from === 'growth'
    ? `/growth?notice=${saved ? 'lead-skipped' : 'failed'}#pipeline`
    : `/enquiries?enquiry=${enquiryId}&notice=${saved ? 'lead-skipped' : 'lead-skip-failed'}${filter === 'all' ? '' : `&filter=${filter}`}#enquiry-detail`);
}

function rolloutActor(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const, owner: member.owner, enabled: true, aal: member.aal ?? null };
}

function mapObligation(row: Record<string, unknown> | null): ResponseObligation | null {
  if (!row) return null;
  const enquiryId = String(row.enquiry_id ?? '');
  return {
    id: String(row.id ?? ''), enquiryId, receiptRef: `manual:${enquiryId}`,
    receivedAt: String(row.received_at ?? ''), dueAt: row.due_at ? String(row.due_at) : null,
    assignee: row.assignee ? String(row.assignee) : null, calendarId: String(row.calendar_id ?? 'london-09-17'),
    calendarVersion: Number(row.calendar_version ?? 1), urgent: Boolean(row.urgent),
    acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
    firstResponseAt: row.first_response_at ? String(row.first_response_at) : null,
    evidenceRef: row.evidence_ref ? String(row.evidence_ref) : null,
    exclusionReason: row.exclusion_reason ? String(row.exclusion_reason) : null,
    state: (row.state as ResponseObligation['state']) ?? 'open', snoozedUntil: null,
    revision: Number(row.revision ?? 1), notifications: { dueSoon: false, breached: row.state === 'breached' },
    linkedFollowupId: row.followup_id ? String(row.followup_id) : null
  };
}

export async function recordResponseObligation(form: FormData) {
  const member = await requireMember();
  const { db, uid } = member;
  const enquiryId = form.get('enquiry');
  if (!isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  if (!featureVisible('F03', rolloutActor(member))) redirect(`${destination}&notice=feature-off#response-panel`);
  const action = String(form.get('action') ?? 'create');
  const enquiry = await getEnquiry(enquiryId).catch(() => null);
  if (!enquiry) redirect(`${destination}&notice=response-failed#response-panel`);
  const { data: existingRow } = await db.from('studio_response_obligation').select('*').eq('enquiry_id', enquiryId).maybeSingle();
  const existing = mapObligation(existingRow as Record<string, unknown> | null);
  const receivedAt = existing?.receivedAt ?? enquiry.received_at ?? new Date().toISOString();
  const receiptRef = action === 'create' && !existing ? `manual:${enquiryId}` : `manual:${enquiryId}:${Date.now()}`;
  const context: Parameters<typeof upsertResponse>[3] = { receivedAt, existing, now: new Date().toISOString(), assignee: uid };
  if (action === 'acknowledge') context.acknowledged = true;
  if (action === 'respond') {
    const evidence = String(form.get('evidence_ref') ?? '').trim();
    if (!evidence) redirect(`${destination}&notice=response-evidence#response-panel`);
    context.firstResponse = { evidenceRef: evidence, at: new Date().toISOString() };
  }
  if (action === 'exclude') context.excludedReason = String(form.get('reason') ?? 'spam').trim().slice(0, 80) || 'spam';
  if (action === 'snooze') context.snoozeUntil = String(form.get('snooze_until') ?? '');
  const result = upsertResponse(enquiryId, receiptRef, 'london-09-17', context);
  if (!result.ok || !result.obligation?.dueAt) redirect(`${destination}&notice=response-failed#response-panel`);
  const obligation = result.obligation;
  const { error } = await db.from('studio_response_obligation').upsert({
    enquiry_id: enquiryId, received_at: obligation.receivedAt, due_at: obligation.dueAt, assignee: obligation.assignee,
    calendar_id: obligation.calendarId, calendar_version: obligation.calendarVersion, urgent: obligation.urgent,
    state: obligation.state, acknowledged_at: obligation.acknowledgedAt, first_response_at: obligation.firstResponseAt,
    evidence_ref: obligation.evidenceRef, exclusion_reason: obligation.exclusionReason, revision: obligation.revision,
    updated_at: new Date().toISOString()
  }, { onConflict: 'enquiry_id' });
  revalidatePath('/enquiries');
  revalidatePath('/follow-ups');
  redirect(`${destination}&notice=${error ? 'response-failed' : 'response-saved'}#response-panel`);
}

export async function runQualification(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  const enquiryId = form.get('enquiry');
  if (!isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  if (!featureVisible('F09', rolloutActor(member))) redirect(`${destination}&notice=feature-off#qualification-panel`);
  const enquiry = await getEnquiry(enquiryId).catch(() => null);
  if (!enquiry) redirect(`${destination}&notice=qualification-failed#qualification-panel`);
  const { data: policyRow } = await db.from('studio_service_policy').select('*').order('revision', { ascending: false }).limit(1).maybeSingle();
  const policy = policyRow ? ({
    id: policyRow.id, version: policyRow.revision, service: policyRow.service,
    ...(policyRow.rules && typeof policyRow.rules === 'object' ? policyRow.rules : {}), published: true
  } as QualificationPolicy) : null;
  const policyId = policyRow?.id ?? 'manual';
  const { data: prevRow } = await db.from('studio_qualification').select('*').eq('enquiry_id', enquiryId).order('updated_at', { ascending: false }).limit(1).maybeSingle();
  const previous = prevRow ? {
    id: prevRow.id, enquiryId: prevRow.enquiry_id, sourceVersion: prevRow.source_version, policyId: prevRow.policy_id,
    facts: prevRow.facts, fit: prevRow.fit, effectiveFit: prevRow.fit, overrideReason: prevRow.override_reason
  } : null;
  const inputVersion = String(form.get('input_version') ?? '').trim() || sha256({ brief: enquiry.brief, type: enquiry.enquiry_type, contact: enquiry.contact_name }).slice(0, 16);
  const overrideReason = owner ? String(form.get('override_reason') ?? '').trim() : '';
  const overrideFitRaw = String(form.get('override_fit') ?? 'match');
  const overrideFit = ['match', 'clarification', 'conflict', 'manual'].includes(overrideFitRaw) ? overrideFitRaw as 'match' | 'clarification' | 'conflict' | 'manual' : 'match';
  const result = qualify(enquiryId, inputVersion, policyId, {
    enquiry: { brief: enquiry.brief, enquiry_type: enquiry.enquiry_type, received_at: enquiry.received_at },
    rawText: String(form.get('notes') ?? '').trim() || null, policy,
    previous: owner && overrideReason ? null : previous,
    override: owner && overrideReason ? { reason: overrideReason, fit: overrideFit } : null,
    today: londonToday()
  });
  if (!result.ok) redirect(`${destination}&notice=qualification-failed#qualification-panel`);
  const { error } = await db.from('studio_qualification').upsert({
    enquiry_id: enquiryId, source_version: inputVersion, policy_id: policyId,
    policy_version: policyRow?.revision ?? null, facts: result.facts, evidence_refs: result.evidenceRefs,
    missing_keys: result.missingKeys, fit: result.fit, recommendation: result.recommendation,
    override_reason: result.overrideReason, revision: (prevRow?.revision ?? 0) + 1, updated_at: new Date().toISOString()
  }, { onConflict: 'enquiry_id,source_version,policy_id' });
  revalidatePath('/enquiries');
  redirect(`${destination}&notice=${error ? 'qualification-failed' : 'qualification-saved'}#qualification-panel`);
}

export async function compileProposal(form: FormData) {
  const member = await requireMember();
  const { db } = member;
  const enquiryId = form.get('enquiry');
  if (!isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  if (!featureVisible('F12', rolloutActor(member))) redirect(`${destination}&notice=feature-off#proposal-panel`);
  const enquiry = await getEnquiry(enquiryId).catch(() => null);
  if (!enquiry) redirect(`${destination}&notice=proposal-failed#proposal-panel`);
  const { data: consultations } = await db.from('studio_consultation').select('id').eq('enquiry_id', enquiryId).order('created_at', { ascending: false }).limit(10);
  const consultationIds = (consultations ?? []).map((row: { id: string }) => row.id);
  const { data: briefRow } = consultationIds.length
    ? await db.from('studio_brief_revision').select('*').in('consultation_id', consultationIds).order('created_at', { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  if (!briefRow) redirect(`${destination}&notice=proposal-brief-missing#proposal-panel`);
  const { data: policyRow } = await db.from('studio_service_policy').select('*').order('revision', { ascending: false }).limit(1).maybeSingle();
  if (!policyRow) redirect(`${destination}&notice=proposal-policy-missing#proposal-panel`);
  const { data: rateRows } = await db.from('studio_rate_line').select('*').eq('policy_id', policyRow.id).order('sort_order', { ascending: true });
  const policy: ServicePolicyRevision = {
    id: policyRow.id, service: policyRow.service, revision: policyRow.revision,
    effectiveFrom: policyRow.effective_from, effectiveTo: policyRow.effective_to,
    vatBps: policyRow.vat_bps, vatTreatment: policyRow.tax_treatment, minimumFeePence: policyRow.minimum_fee_pence,
    approvedBy: policyRow.approved_by, published: true,
    rateLines: (rateRows ?? []).map((row: Record<string, unknown>) => ({
      code: String(row.code), label: String(row.label ?? row.code), method: row.method as 'fixed' | 'quantity' | 'minutes',
      unit: row.unit ? String(row.unit) : undefined, pricePence: row.price_pence == null ? undefined : Number(row.price_pence),
      unitPricePence: row.price_pence == null ? undefined : Number(row.price_pence),
      hourlyRatePence: row.hourly_rate_pence == null ? undefined : Number(row.hourly_rate_pence),
      vatBps: row.vat_bps == null ? policyRow.vat_bps : Number(row.vat_bps),
      minimumGroup: row.minimum_group ? String(row.minimum_group) : null
    }))
  };
  const description = String(form.get('fee_description') ?? '').trim().slice(0, 160) || `Design services${enquiry.enquiry_type ? ` — ${enquiry.enquiry_type}` : ''}`;
  const quantity = Number(form.get('fee_quantity') ?? 1);
  const unitPricePence = growthMoneyPence(String(form.get('fee_unit_price') ?? '').trim());
  const lines: PriceLineInput[] = unitPricePence !== undefined && unitPricePence !== null && unitPricePence >= 0
    ? [{ code: 'fee-1', label: description, method: 'quantity', quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1, unitPricePence }]
    : [];
  if (!lines.length) {
    const { data: pipeline } = await db.from('studio_enquiries').select('quote_pence').eq('enquiry_id', enquiryId).maybeSingle();
    if (pipeline?.quote_pence) lines.push({ code: 'fee-1', label: description, method: 'fixed' as const, fixedPence: Number(pipeline.quote_pence) });
  }
  if (!lines.length) redirect(`${destination}&notice=proposal-lines-missing#proposal-panel`);
  const facts = briefRow.facts && typeof briefRow.facts === 'object' ? briefRow.facts as Record<string, unknown> : {};
  const brief: ProposalBriefRevision = {
    id: briefRow.id, version: briefRow.version, state: briefRow.approved_by ? 'approved' : 'draft',
    approvedBy: briefRow.approved_by, approvedAt: briefRow.approved_at, projectId: briefRow.project_id,
    enquiryId, clientName: enquiry.contact_name, projectTitle: `${enquiry.enquiry_type || 'Interior design'} project`,
    rooms: briefRow.rooms, deliverables: facts.deliverables ?? [], exclusions: facts.exclusions ?? [],
    assumptions: facts.constraints ?? [], programme: facts.dates ?? [], revisionAllowance: ['Two revision rounds included'],
    gaps: briefRow.gaps, lineItems: lines, validityDays: 30
  };
  const { data: latestDoc } = await db.from('studio_quote_documents').select('id,version').eq('enquiry_id', enquiryId).order('version', { ascending: false }).limit(1).maybeSingle();
  const termsRef = { validityDays: 30, payment: '50% on acceptance, 50% on completion' };
  const result = compileOffer(brief, policy, termsRef, {
    asOf: londonToday(), lines, quoteId: latestDoc?.id, quoteVersion: latestDoc ? latestDoc.version + 1 : 1, recipient: enquiry.email
  });
  if (!result.ok || !result.draft || !result.basis) redirect(`${destination}&notice=proposal-blocked#proposal-panel`);
  const draft = result.draft;
  const payload = {
    quote_id: latestDoc?.id ?? null, quote_version: draft.quoteVersion, enquiry_id: enquiryId, project_id: briefRow.project_id,
    brief_revision_id: briefRow.id, policy_id: policyRow.id, line_trace: draft.lineItems, terms_hash: draft.termsHash,
    pdf_hash: draft.pdfHash, total_pence: draft.totalPence, state: 'draft', mobilisation_checklist: draft.mobilisationChecklist,
    revision: 1, updated_at: new Date().toISOString()
  };
  const { error } = latestDoc
    ? await db.from('studio_proposal_basis').upsert(payload, { onConflict: 'quote_id,quote_version' })
    : await db.from('studio_proposal_basis').insert(payload);
  revalidatePath('/enquiries');
  redirect(`${destination}&notice=${error ? 'proposal-failed' : 'proposal-saved'}#proposal-panel`);
}

export async function decideProposal(form: FormData) {
  const member = await requireMember();
  const { db, owner } = member;
  const proposalId = String(form.get('proposal') ?? '');
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId) || !/^[0-9a-f-]{36}$/i.test(proposalId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  if (!featureVisible('F12', rolloutActor(member))) redirect(`${destination}&notice=feature-off#proposal-panel`);
  const decision = String(form.get('decision') ?? 'queued');
  const { data: row } = await db.from('studio_proposal_basis').select('*').eq('id', proposalId).eq('enquiry_id', enquiryId).maybeSingle();
  if (!row) redirect(`${destination}&notice=proposal-missing#proposal-panel`);
  const offer = {
    quoteId: row.quote_id ?? String(row.id), quoteVersion: row.quote_version,
    mobilisationChecklist: row.mobilisation_checklist ?? [], grossPence: row.total_pence ?? 0
  } as Parameters<typeof recordProposalDecision>[0];
  const evidenceRef = String(form.get('evidence_ref') ?? '').trim();
  const result = recordProposalDecision(offer, decision === 'accepted' ? 'accepted' : decision === 'declined' ? 'declined' : 'queued', {
    acceptedAt: new Date().toISOString(), evidenceRef: evidenceRef || undefined,
    existingChecklist: row.accepted_at ? { checklist: row.mobilisation_checklist } : null
  });
  if (!result.ok) redirect(`${destination}&notice=proposal-decision-failed#proposal-panel`);
  const update: Record<string, unknown> = { state: result.status === 'accepted' ? 'accepted' : result.status === 'declined' ? 'declined' : 'queued', updated_at: new Date().toISOString() };
  if (result.status === 'accepted') {
    update.accepted_at = new Date().toISOString();
    update.acceptance_evidence = evidenceRef;
    update.mobilisation_checklist = result.mobilisation?.checklist ?? row.mobilisation_checklist;
  }
  if (result.status === 'declined') update.acceptance_evidence = evidenceRef || null;
  const { error } = await db.from('studio_proposal_basis').update(update).eq('id', proposalId);
  revalidatePath('/enquiries');
  redirect(`${destination}&notice=${error ? 'proposal-decision-failed' : 'proposal-decided'}#proposal-panel`);
}
