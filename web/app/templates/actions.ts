'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { requireMember } from '../../lib/access';
import { recordApproval } from '../../lib/approval-memory';
import { sendApprovedMail } from '../../lib/approved-mail';
import { outboundConfigured } from '../../lib/config';
import {
  hasInvalidMergeToken, isEmailUseCase, maxMergeFields, maxMergeValue, mergeFields,
  normaliseMergeTokens, parseTemplateQuery, parseTemplateUseCase, type TemplateFormState
} from '../../lib/email-template';
import { protectedField } from '../../lib/template-fields';
import { isEmail, isEnquiryId } from '../../lib/studio';
import { waitingForFact } from '../../lib/task-questions';
import { systemClient } from '../../lib/supabase';
import { studioLibraryEmails } from '../../lib/studio-library';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

const templatesUrl = (notice: string) => `/templates?notice=${notice}`;

function cleanText(form: FormData) {
  const subject = normaliseMergeTokens(value(form, 'subject'));
  const body = normaliseMergeTokens(value(form, 'body'));
  const note = value(form, 'change_note');
  if (!subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject) ||
      !body || body.length > 10000 || note.length < 3 || note.length > 400 ||
      hasInvalidMergeToken(subject) || hasInvalidMergeToken(body) ||
      mergeFields(subject, body).some((key) => protectedField.test(key)) ||
      mergeFields(subject, body).length > maxMergeFields) return null;
  return { subject, body, note };
}

function cleanTemplate(form: FormData) {
  const text = cleanText(form);
  const name = value(form, 'name');
  const useCase = value(form, 'use_case');
  if (!text || !name || name.length > 120 || !isEmailUseCase(useCase)) return null;
  return { ...text, name, useCase };
}

/** Keep the current filter and land on the affected template card after a decision. */
function resultUrl(notice: string, form: FormData, anchor?: string) {
  const params = new URLSearchParams();
  const useCase = parseTemplateUseCase(value(form, 'ret_use_case'));
  const query = parseTemplateQuery(value(form, 'ret_q'));
  if (useCase) params.set('use_case', useCase);
  if (query) params.set('q', query);
  params.set('notice', notice);
  return `/templates?${params.toString()}${anchor ? `#${anchor}` : ''}`;
}

const formInvalid = 'Check the subject, message and change note. Use lowercase field names such as {{client_name}}, up to 20 fields. Sign-in fields are not allowed.';

/**
 * Save a new template or a proposed revision from an accessible dialog.
 * On failure the dialog keeps its input and shows the reason inline.
 */
export async function submitTemplateAction(_previous: TemplateFormState, form: FormData): Promise<TemplateFormState> {
  const intent = value(form, 'intent') === 'revise' ? 'revise' : 'create';
  const { db } = await requireMember();

  if (intent === 'revise') {
    const id = value(form, 'template');
    const clean = cleanText(form);
    if (!isEnquiryId(id) || !clean) return { error: formInvalid };
    const { data, error } = await db.rpc('studio_revise_email_template', {
      tpl: id, tpl_subject: clean.subject, tpl_body: clean.body, tpl_note: clean.note
    });
    if (error) return { error: 'The revision could not be saved. Refresh and try again.' };
    if (!data) {
      return { error: 'A revision is already waiting for owner review, or this template can no longer be changed. Refresh and try again.' };
    }
    revalidatePath('/templates');
    redirect(resultUrl('revised', form, `template-${id}`));
  }

  const clean = cleanTemplate(form);
  if (!clean) return { error: `${formInvalid} A name and use case are also required.` };
  const { data, error } = await db.rpc('studio_create_email_template', {
    tpl_name: clean.name, tpl_use_case: clean.useCase, tpl_subject: clean.subject,
    tpl_body: clean.body, tpl_note: clean.note
  });
  if (error) return { error: 'The template could not be saved. Refresh and try again.' };
  if (!data || typeof data !== 'string') return { error: 'The template was not saved. Check the fields and try again.' };
  revalidatePath('/templates');
  redirect(resultUrl('created', form, `template-${data}`));
}

/** Compatibility entry point for the fill-in composer: save and redirect. */
export async function createTemplate(form: FormData) {
  const { db } = await requireMember();
  const clean = cleanTemplate(form);
  if (!clean) redirect(templatesUrl('invalid'));
  const { data, error } = await db.rpc('studio_create_email_template', {
    tpl_name: clean.name, tpl_use_case: clean.useCase, tpl_subject: clean.subject,
    tpl_body: clean.body, tpl_note: clean.note
  });
  if (error || !data || typeof data !== 'string') redirect(templatesUrl('failed'));
  revalidatePath('/templates');
  redirect(resultUrl('created', form, `template-${data}`));
}

/**
 * Approve or reject one waiting revision. Only the owner decides. A rejection
 * needs a short reason so the author knows what to change.
 */
export async function reviewTemplateAction(_previous: TemplateFormState, form: FormData): Promise<TemplateFormState> {
  const { db, owner, uid } = await requireMember();
  if (!owner) return { error: 'Only the studio owner can approve or reject templates.' };
  const id = value(form, 'template');
  const revision = Number(value(form, 'revision'));
  const decision = value(form, 'decision');
  const note = value(form, 'note');
  if (!isEnquiryId(id) || !Number.isSafeInteger(revision) || revision < 1 || !['approve', 'reject'].includes(decision)) {
    return { error: 'That review request is not valid. Close this dialog and try again.' };
  }
  if (note.length > 800) return { error: 'Keep the review note under 800 characters.' };
  if (decision === 'reject' && note.trim().length < 3) {
    return { error: 'Add a short reason (at least 3 characters) so the author knows what to change.' };
  }
  const { data, error } = await db.rpc('studio_review_email_template', {
    tpl: id, rev: revision, decision, note: note.trim() || null
  });
  if (error) return { error: 'The decision could not be saved. Refresh and try again.' };
  if (!data) return { error: 'That revision is no longer waiting for review. Refresh to see its current state.' };
  if (decision === 'approve') {
    const { data: tpl } = await systemClient().from('studio_email_templates')
      .select('name').eq('id', id).maybeSingle();
    const name = tpl && typeof tpl.name === 'string' ? tpl.name : 'A studio email template';
    await recordApproval({
      ownerId: uid,
      agent: 'angela',
      area: 'document',
      subject: name,
      subjectId: id,
      body: `The owner approved the email template "${name}" for sending.`
    });
  }
  revalidatePath('/templates');
  revalidatePath('/');
  revalidatePath('/work');
  redirect(resultUrl(decision === 'approve' ? 'approved' : 'rejected', form, `template-${id}`));
}

// One source of truth: the 27 approved studio masters become approved rows, so
// they appear in the send picker and keep a real approval record.
export async function importLibraryTemplates() {
  const { db, owner, uid } = await requireMember();
  if (!owner) redirect(templatesUrl('denied'));
  const emails = await studioLibraryEmails().catch(() => null);
  if (!emails) redirect(templatesUrl('failed'));
  const { data: existing, error } = await db.from('studio_email_templates').select('name');
  if (error) redirect(templatesUrl('failed'));
  const have = new Set((existing ?? []).map((row) => String(row.name)));
  let imported = 0;
  let failed = 0;
  for (const email of emails) {
    if (have.has(email.name)) continue;
    const { data: id, error: createError } = await db.rpc('studio_create_email_template', {
      tpl_name: email.name,
      tpl_use_case: email.useCase,
      tpl_subject: email.subject,
      tpl_body: email.body,
      tpl_note: 'Imported from the approved Own. studio library.'
    });
    if (createError || !id) { failed += 1; continue; }
    const { data: approved, error: reviewError } = await db.rpc('studio_review_email_template', {
      tpl: id, rev: 1, decision: 'approve', note: 'Approved studio library import.'
    });
    if (reviewError || !approved) { failed += 1; continue; }
    have.add(email.name);
    imported += 1;
  }
  if (imported > 0) {
    await recordApproval({
      ownerId: uid,
      agent: 'angela',
      area: 'document',
      subject: 'Studio email library',
      subjectId: null,
      body: `The owner imported ${imported} approved studio email templates.`
    });
  }
  console.info('Studio Desk library imported', { actor: uid, imported, failed });
  revalidatePath('/templates');
  revalidatePath('/');
  redirect(`/templates?notice=imported&imported=${imported}${failed ? `&failed=${failed}` : ''}`);
}

function mergeValues(raw: string): Record<string, string> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed);
    if (entries.length > maxMergeFields) return null;
    const clean: Record<string, string> = {};
    for (const [key, input] of entries) {
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || typeof input !== 'string') return null;
      const text = input.trim();
      if (protectedField.test(key) || text.includes('{{') || !text || text.length > maxMergeValue || /[\u0000-\u001f\u007f]/.test(text)) return null;
      clean[key] = text;
    }
    return clean;
  } catch {
    return null;
  }
}

export async function queueTemplateEmail(form: FormData) {
  const { db, owner } = await requireMember();
  const task = value(form, 'task');
  if (!isEnquiryId(task)) redirect('/?notice=invalid');
  if (!owner || !outboundConfigured()) redirect(`/?task=${task}&notice=denied#review`);
  // The database refuses this too. The read gives the owner a clear reason.
  const pause = await waitingForFact(db, task);
  if (pause.error) redirect(`/?task=${task}&notice=failed#review`);
  if (pause.waiting) redirect(`/?task=${task}&notice=waiting#review`);
  const template = value(form, 'template');
  const recipient = value(form, 'recipient').toLowerCase();
  const values = mergeValues(value(form, 'values'));
  if (!isEnquiryId(template) || !isEmail(recipient) || value(form, 'confirmed') !== 'yes' || !values) {
    redirect(`/?task=${task}&notice=invalid#review`);
  }
  const { data, error } = await db.rpc('studio_queue_template_mail', {
    task, tpl: template, recipient, merge_values: values
  });
  if (!error && data) {
    // Send at once instead of waiting for the 12-minute worker. The queue keeps
    // the row if this attempt fails, so the worker stays the fallback.
    after(async () => {
      try { await sendApprovedMail(); }
      catch (failure) { console.error('Studio Desk immediate email send failed', failure); }
    });
  }
  revalidatePath('/templates');
  redirect(error || !data ? `/?task=${task}&notice=failed#review` : `/?task=${task}&notice=approved#review`);
}
