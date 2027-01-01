'use server';

import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import catalogue from '../../brand/emails/catalogue.json';
import layouts from '../../brand/documents/Desk/catalogue.json';
import { requireMember } from '../../lib/access';
import { sendApprovedMail } from '../../lib/approved-mail';
import { outboundConfigured } from '../../lib/config';
import { fillPdf } from '../../lib/fill-pdf';
import { drawingGateForProject } from '../../lib/drawing-gate-server';
import { londonToday } from '../../lib/growth';
import { fileBucket } from '../../lib/intake-files';
import { systemClient } from '../../lib/supabase';
import { isEnquiryId } from '../../lib/studio';
import type { DocumentLayout } from '../../lib/template-fields';

export interface IssueState { error: string }

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const maxImage = 8_000_000;
const maxValue = 4000;

function cleanValues(layout: DocumentLayout, raw: string): Record<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed);
  const allowed = new Set(Object.keys(layout.fields));
  const clean: Record<string, string> = {};
  for (const [field, input] of entries) {
    if (!allowed.has(field) || typeof input !== 'string') return null;
    const text = input.trim();
    if (text.length > maxValue || text.includes('{{') || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
    clean[field] = text;
  }
  return clean;
}

/** The composer no longer downloads a local PDF. It sends the filled values
 * here, the server fills the master, files the exact bytes and queues the email
 * with that file attached. */
export async function issueTemplateDocument(_: IssueState, form: FormData): Promise<IssueState> {
  const { db, owner } = await requireMember();
  if (!owner) return { error: 'Only the studio owner can issue and send a document.' };

  const key = value(form, 'key');
  const project = value(form, 'project');
  const recipient = value(form, 'recipient').toLowerCase();
  const subject = value(form, 'subject');
  const body = value(form, 'body');
  const confirmed = form.get('confirmed') === 'yes';
  const entry = Object.values(catalogue).find((item) => item.key === key);
  const layout = Object.hasOwn(layouts, key) ? layouts[key as keyof typeof layouts] as DocumentLayout : null;
  const masterFile = entry && 'pdf' in entry ? entry.pdf : null;
  if (!entry || !layout || !masterFile) return { error: 'This template has no fillable PDF.' };
  if (!isEnquiryId(project)) return { error: 'Choose a project before you file this document.' };
  if (!recipient || recipient.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
    return { error: 'Enter the client email address.' };
  }
  if (!subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject) || subject.includes('{{')) {
    return { error: 'Fill the subject before you send.' };
  }
  if (!body || body.length > 10000 || body.includes('{{')) return { error: 'Fill every email field before you send.' };
  if (!confirmed) return { error: 'Confirm that the PDF and the email are ready to send.' };
  if (!outboundConfigured()) return { error: 'Email is not connected. Add the sending key in Integrations first.' };

  const values = cleanValues(layout, value(form, 'values'));
  if (!values) return { error: 'Check the PDF fields and try again.' };
  const visual = form.get('visual');
  const image = visual instanceof File && visual.size > 0 ? visual : null;
  if (image && image.size > maxImage) return { error: 'Choose an image under 8 MB.' };
  if (layout.image && !image) return { error: 'Choose a 16:9 concept image for this document.' };

  const projectRow = await db.from('studio_projects').select('client_name').eq('id', project).maybeSingle();
  if (projectRow.error || !projectRow.data) return { error: 'The project could not be opened.' };
  const clientName = String(projectRow.data.client_name ?? '').trim().slice(0, 160) || 'Customer';
  const drawingGate = await drawingGateForProject(db, project);
  if (!drawingGate.ok) return { error: drawingGate.message };

  let pdf: Uint8Array;
  try {
    const [master, font] = await Promise.all([
      readFile(join(process.cwd(), 'brand/documents/PDF', masterFile)),
      readFile(join(process.cwd(), 'brand/documents/Desk/R.ttf'))
    ]);
    pdf = await fillPdf(layout, new Uint8Array(master), new Uint8Array(font), values,
      image ? new Uint8Array(await image.arrayBuffer()) : undefined);
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'The PDF could not be created.' };
  }
  if (pdf.length > 16_777_216) return { error: 'The filled PDF is too large to file.' };

  const id = randomUUID();
  const path = `documents/${project}/${id}.pdf`;
  const digest = createHash('sha256').update(pdf).digest('hex');
  let storage: ReturnType<typeof systemClient>;
  try {
    storage = systemClient();
  } catch {
    return { error: 'The document storage is not available.' };
  }
  const { error: uploadError } = await storage.storage.from(fileBucket)
    .upload(path, Buffer.from(pdf), { contentType: 'application/pdf', upsert: false, cacheControl: '0' });
  if (uploadError) return { error: 'The PDF could not be stored. Nothing was sent.' };

  const { data, error } = await db.rpc('studio_issue_document', {
    p_doc: id,
    p_project: project,
    p_key: key,
    p_title: entry.title,
    p_client: clientName,
    p_recipient: recipient,
    p_issued: londonToday(),
    p_path: path,
    p_digest: digest,
    p_bytes: pdf.length,
    p_subject: subject,
    p_body: body
  });
  if (error || !data) {
    await storage.storage.from(fileBucket).remove([path]).catch(() => undefined);
    return { error: 'The document could not be filed. Nothing was sent.' };
  }

  // Send at once. The queue row stays if this attempt fails, so the worker and
  // the Retry button remain the fallback.
  after(async () => {
    try { await sendApprovedMail(); }
    catch (failure) { console.error('Studio Desk issued document send failed', failure); }
  });

  redirect(`/projects/${project}?notice=document-issued#documents`);
}
