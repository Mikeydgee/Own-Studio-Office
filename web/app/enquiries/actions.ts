'use server';

import { createHash, randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { outboundConfigured } from '../../lib/config';
import { getEnquiry } from '../../lib/enquiries';
import { enquiryStatuses } from '../../lib/enquiry-pipeline';
import { growthMoneyPence, londonToday } from '../../lib/growth';
import { fileBucket } from '../../lib/intake-files';
import {
  defaultValidUntil, maxItemDescription, maxQuotePence, quoteItemsFromForm, quoteScope, quoteTotal
} from '../../lib/quote-document';
import { buildQuotePdf } from '../../lib/quote-pdf';
import { systemClient } from '../../lib/supabase';
import { isEnquiryId, studioDate } from '../../lib/studio';

export async function updateEnquiry(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  const status = String(form.get('status') ?? '');
  const note = String(form.get('note') ?? '').trim();
  if (!Object.hasOwn(enquiryStatuses, status) || note.length > 2000 || !await getEnquiry(enquiryId).catch(() => null)) {
    redirect(`${destination}&notice=error#enquiry-detail`);
  }
  const { error } = await db.from('studio_enquiries').upsert({ enquiry_id: enquiryId, status, owner_note: note });
  redirect(`${destination}&notice=${error ? 'error' : 'saved'}#enquiry-detail`);
}

export async function recordEnquiryQuote(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  const pence = growthMoneyPence(String(form.get('amount') ?? '').trim());
  const sent = studioDate(String(form.get('sent_on') ?? '').trim());
  if (pence === undefined || pence === null || pence > 100_000_000 || !sent) {
    redirect(`${destination}&notice=quote-invalid#enquiry-detail`);
  }
  const { data, error } = await db.rpc('studio_record_enquiry_quote', {
    e: enquiryId, e_pence: pence, e_sent: sent.slice(0, 10)
  });
  redirect(`${destination}&notice=${error || !data ? 'quote-failed' : 'quote-saved'}#enquiry-detail`);
}

export async function createQuoteDocument(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  const enquiry = await getEnquiry(enquiryId).catch(() => null);
  if (!enquiry) redirect(`${destination}&notice=quote-source#enquiry-detail`);

  const { data: pipeline } = await db.from('studio_enquiries')
    .select('quote_pence,quote_sent_on').eq('enquiry_id', enquiryId).maybeSingle();
  const recorded = pipeline?.quote_pence ?? null;
  const sentOn = studioDate(String(form.get('sent_on') ?? '').trim())?.slice(0, 10)
    ?? pipeline?.quote_sent_on ?? londonToday();
  const validUntil = studioDate(String(form.get('valid_until') ?? '').trim())?.slice(0, 10)
    ?? defaultValidUntil(sentOn);

  const items = quoteItemsFromForm((name) => String(form.get(name) ?? ''));
  if (!items.length && recorded !== null) {
    items.push({
      description: `Design services${enquiry.enquiry_type ? ` — ${enquiry.enquiry_type}` : ''}`.slice(0, maxItemDescription),
      amount_pence: recorded
    });
  }
  const total = quoteTotal(items);
  const clientName = (String(form.get('client_name') ?? '').trim() || enquiry.contact_name || 'Customer').slice(0, 120);
  const projectTitle = (String(form.get('project_title') ?? '').trim()
    || `${enquiry.enquiry_type || 'Interior design'} project`).slice(0, 160);
  const scope = quoteScope(String(form.get('scope') ?? ''), enquiry.enquiry_type);
  if (!items.length || total <= 0 || total > maxQuotePence || validUntil < sentOn) {
    redirect(`${destination}&notice=quote-invalid#enquiry-detail`);
  }

  const { data: latest, error: versionError } = await db.from('studio_quote_documents')
    .select('version').eq('enquiry_id', enquiryId).order('version', { ascending: false }).limit(1).maybeSingle();
  if (versionError) redirect(`${destination}&notice=quote-pdf-failed#enquiry-detail`);
  const version = (latest?.version ?? 0) + 1;
  if (version > 999) redirect(`${destination}&notice=quote-pdf-failed#enquiry-detail`);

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
    redirect(`${destination}&notice=quote-storage#enquiry-detail`);
  }
  const { error: uploadError } = await storage.storage.from(fileBucket)
    .upload(path, Buffer.from(pdf), { contentType: 'application/pdf', upsert: false, cacheControl: '0' });
  if (uploadError) redirect(`${destination}&notice=quote-storage#enquiry-detail`);

  const { error } = await db.rpc('studio_create_quote_document', {
    doc: id, doc_version: version, e: enquiryId, doc_client: clientName, doc_title: projectTitle,
    doc_scope: scope, doc_items: items, doc_sent: sentOn, doc_valid: validUntil,
    doc_path: path, doc_digest: digest, doc_bytes: pdf.length
  });
  if (error) {
    await storage.storage.from(fileBucket).remove([path]).catch(() => undefined);
    redirect(`${destination}&notice=quote-pdf-failed#enquiry-detail`);
  }
  redirect(`${destination}&notice=quote-created#quote-documents`);
}

export async function sendQuoteDocument(form: FormData) {
  const { db, owner } = await requireMember();
  const documentId = form.get('document');
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(documentId) || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  if (!outboundConfigured()) redirect(`${destination}&notice=quote-email-off#quote-documents`);

  const recipient = String(form.get('recipient') ?? '').trim().toLowerCase();
  const subject = String(form.get('subject') ?? '').trim();
  const body = String(form.get('body') ?? '').trim();
  if (!recipient || recipient.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)
    || !subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject)
    || !body || body.length > 10000 || form.get('confirmed') !== 'yes') {
    redirect(`${destination}&notice=quote-send-invalid#quote-documents`);
  }

  const { data, error } = await db.rpc('studio_queue_quote_document', {
    doc: documentId, q_recipient: recipient, q_subject: subject, q_body: body
  });
  if (error) {
    redirect(`${destination}&notice=${error.code === '23505' ? 'quote-send-duplicate' : 'quote-send-failed'}#quote-documents`);
  }
  redirect(`${destination}&notice=${data === true ? 'quote-queued' : 'quote-send-failed'}#quote-documents`);
}

export async function skipEnquiryLead(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const from = form.get('from') === 'growth' ? 'growth' : 'enquiries';
  const { data, error } = await db.rpc('studio_skip_enquiry_lead', { e: enquiryId });
  const saved = !error && data === true;
  redirect(from === 'growth'
    ? `/growth?notice=${saved ? 'lead-skipped' : 'failed'}#pipeline`
    : `/enquiries?enquiry=${enquiryId}&notice=${saved ? 'lead-skipped' : 'lead-skip-failed'}#enquiry-detail`);
}
