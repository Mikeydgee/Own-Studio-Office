'use server';

import { createHash, randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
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
