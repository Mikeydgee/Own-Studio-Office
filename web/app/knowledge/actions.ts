'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { isDocumentKind } from '../../lib/knowledge';
import { isEnquiryId } from '../../lib/studio';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

const documentUrl = (notice: string) => `/knowledge?notice=${notice}`;

export async function createDocument(form: FormData) {
  const { db } = await requireMember();
  const title = value(form, 'title');
  const kind = value(form, 'kind');
  const body = value(form, 'body');
  const note = value(form, 'change_note');
  const source = value(form, 'source_task');
  if (!title || title.length > 160 || !isDocumentKind(kind) || !body || body.length > 20000 ||
      note.length < 3 || note.length > 400 || (source && !isEnquiryId(source))) {
    redirect(documentUrl('invalid'));
  }
  const { data, error } = await db.rpc('studio_create_document', {
    doc_title: title, doc_kind: kind, doc_body: body, doc_note: note,
    doc_task: source || null
  });
  redirect(error || !data ? documentUrl('failed') : documentUrl('created'));
}

export async function reviseDocument(form: FormData) {
  const { db } = await requireMember();
  const id = value(form, 'document');
  const body = value(form, 'body');
  const note = value(form, 'change_note');
  if (!isEnquiryId(id) || !body || body.length > 20000 || note.length < 3 || note.length > 400) {
    redirect(documentUrl('invalid'));
  }
  const { data, error } = await db.rpc('studio_revise_document', { doc: id, doc_body: body, doc_note: note });
  redirect(error || !data ? documentUrl('failed') : documentUrl('revised'));
}

export async function reviewDocument(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect(documentUrl('denied'));
  const id = value(form, 'document');
  const revision = Number(value(form, 'revision'));
  const decision = value(form, 'decision');
  const note = value(form, 'note') || null;
  if (!isEnquiryId(id) || !Number.isSafeInteger(revision) || revision < 1 ||
      !['approve', 'reject'].includes(decision) || (note?.length ?? 0) > 800) {
    redirect(documentUrl('invalid'));
  }
  const { data, error } = await db.rpc('studio_review_document', {
    doc: id, rev: revision, decision, note
  });
  redirect(error || !data ? documentUrl('failed') : documentUrl(decision === 'approve' ? 'approved' : 'rejected'));
}

export async function askDocumentationWriter(form: FormData) {
  const { db } = await requireMember();
  const title = value(form, 'title');
  const detail = value(form, 'detail');
  if (!title || title.length > 160 || !detail || detail.length > 8000) {
    redirect(documentUrl('invalid'));
  }
  const { data, error } = await db.from('studio_tasks').insert({
    title, detail, lane: 'Studio', agent: 'iris', source_ref: 'knowledge'
  }).select('id').single();
  if (!error && data) startAgentWorkNow(data.id);
  redirect(error ? documentUrl('failed') : documentUrl('writer-queued'));
}

export async function forwardDecision(form: FormData) {
  const { db } = await requireMember();
  const task = value(form, 'task');
  if (!isEnquiryId(task)) redirect(documentUrl('invalid'));
  const { data, error } = await db.rpc('studio_queue_document_task', { source: task });
  if (!error && data) startAgentWorkNow(typeof data === 'string' ? data : undefined);
  redirect(error || !data ? documentUrl('failed') : documentUrl('writer-queued'));
}
