'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { recordApproval } from '../../lib/approval-memory';
import {
  isDocumentKind, isKnowledgeId, knowledgeHref, reviewReasonProblem
} from '../../lib/knowledge';
import { waitingForFact } from '../../lib/task-questions';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const cleanTitle = (text: string) => text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

const back = (notice: string, extra: { document?: string; writer?: string } = {}) =>
  knowledgeHref({
    notice,
    document: extra.document ?? null,
    writer: extra.writer ?? null,
    anchor: extra.document ? `knowledge-${extra.document}` : extra.writer ? 'knowledge-writer' : null
  });

function toNotice(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  return code === '42501' ? 'denied' : 'failed';
}

export async function createDocument(form: FormData) {
  const { db } = await requireMember();
  const title = cleanTitle(value(form, 'title'));
  const kind = value(form, 'kind');
  const body = String(form.get('body') ?? '');
  const note = value(form, 'change_note');
  const source = value(form, 'source_task');
  if (!title || title.length > 160 || !isDocumentKind(kind) || !body.trim() || body.length > 20000 ||
      note.length < 3 || note.length > 400 || (source && !isKnowledgeId(source))) {
    redirect(knowledgeHref({ notice: 'invalid', panel: 'add' }));
  }
  const { data, error } = await db.rpc('studio_create_document', {
    doc_title: title, doc_kind: kind, doc_body: body, doc_note: note,
    doc_task: source || null
  });
  if (error || !isKnowledgeId(data)) {
    redirect(knowledgeHref({ notice: error ? toNotice(error) : 'failed', panel: 'add' }));
  }
  revalidatePath('/knowledge');
  redirect(back('created', { document: data }));
}

export async function reviseDocument(form: FormData) {
  const { db, owner, uid } = await requireMember();
  const id = value(form, 'document');
  const body = String(form.get('body') ?? '');
  const note = value(form, 'change_note');
  if (!isKnowledgeId(id) || !body.trim() || body.length > 20000 || note.length < 3 || note.length > 400) {
    redirect(knowledgeHref({ notice: 'invalid', document: isKnowledgeId(id) ? id : null, panel: 'revise' }));
  }
  const { data: existing, error: readError } = await db.from('studio_document_revisions')
    .select('id, revision').eq('document_id', id).eq('status', 'needs_review').limit(1);
  if (readError) redirect(knowledgeHref({ notice: 'failed', document: id, panel: 'revise' }));
  if ((existing ?? []).length > 0) {
    redirect(knowledgeHref({ notice: 'pending', document: id, panel: owner ? 'read' : null }));
  }
  const { data, error } = await db.rpc('studio_revise_document', { doc: id, doc_body: body, doc_note: note });
  if (error || data == null) {
    // Staff cannot see someone else's pending revision through row security.
    // The database still refuses a second open revision; explain it plainly.
    const { data: check } = await db.from('studio_document_revisions')
      .select('id').eq('document_id', id).eq('status', 'needs_review').limit(1);
    redirect(knowledgeHref({ notice: (check ?? []).length > 0 ? 'pending' : error ? toNotice(error) : 'failed', document: id }));
  }
  revalidatePath('/knowledge');
  redirect(back('revised', { document: id }));
}

export async function reviewDocument(form: FormData) {
  const { db, owner, uid } = await requireMember();
  const id = value(form, 'document');
  const revision = Number(value(form, 'revision'));
  const decision = value(form, 'decision');
  const rawNote = value(form, 'note');
  if (!owner) redirect(knowledgeHref({ notice: 'denied', document: isKnowledgeId(id) ? id : null }));
  if (!isKnowledgeId(id) || !Number.isSafeInteger(revision) || revision < 1 ||
      !['approve', 'reject'].includes(decision)) {
    redirect(knowledgeHref({ notice: 'invalid', document: isKnowledgeId(id) ? id : null }));
  }
  const problem = reviewReasonProblem(decision, rawNote);
  if (problem) {
    redirect(knowledgeHref({
      notice: decision === 'reject' ? 'reason' : 'invalid', document: id,
      panel: decision === 'reject' ? 'reject' : 'approve'
    }));
  }
  const note = rawNote || null;
  const { data, error } = await db.rpc('studio_review_document', {
    doc: id, rev: revision, decision, note
  });
  if (error || !data) {
    redirect(knowledgeHref({
      notice: error ? toNotice(error) : 'failed', document: id,
      panel: decision === 'reject' ? 'reject' : 'approve'
    }));
  }
  if (decision === 'approve') {
    const { data: doc } = await db.from('studio_documents')
      .select('title,learning_project_id').eq('id', id).maybeSingle();
    // Project lessons live in reviewed Knowledge only; approval does not put
    // project-derived text or a global approval hint in an agent's memory.
    if (doc && !doc.learning_project_id) {
      const title = typeof doc.title === 'string' ? doc.title : 'A studio document';
      await recordApproval({
        ownerId: uid,
        agent: 'iris',
        area: 'document',
        subject: title,
        subjectId: id,
        body: `The owner approved "${title}" for general use.`
      });
    }
  }
  revalidatePath('/knowledge');
  redirect(back(decision === 'approve' ? 'approved' : 'rejected', { document: id }));
}

export async function askDocumentationWriter(form: FormData) {
  const { db } = await requireMember();
  const title = cleanTitle(value(form, 'title'));
  const detail = value(form, 'detail');
  if (!title || title.length > 160 || !detail || detail.length > 8000) {
    redirect(knowledgeHref({ notice: 'invalid', panel: 'ask' }));
  }
  const { data, error } = await db.from('studio_tasks').insert({
    title, detail, lane: 'Studio', agent: 'iris', source_ref: 'knowledge'
  }).select('id').single();
  if (error || !data?.id) redirect(knowledgeHref({ notice: error ? toNotice(error) : 'failed', panel: 'ask' }));
  startAgentWorkNow(data.id as string);
  revalidatePath('/knowledge');
  redirect(knowledgeHref({ notice: 'writer-queued', writer: data.id as string, panel: 'writer', anchor: 'knowledge-writer' }));
}

export async function forwardDecision(form: FormData) {
  const { db } = await requireMember();
  const task = value(form, 'task');
  if (!isKnowledgeId(task)) redirect(back('invalid'));
  // The database refuses this too. The read gives the desk a clear reason.
  const pause = await waitingForFact(db, task);
  if (pause.error) redirect(back('failed'));
  if (pause.waiting) redirect(back('waiting'));
  const { data, error } = await db.rpc('studio_queue_document_task', { source: task });
  if (error || !isKnowledgeId(data)) redirect(back(error ? toNotice(error) : 'failed'));
  startAgentWorkNow(data);
  revalidatePath('/knowledge');
  redirect(knowledgeHref({ notice: 'writer-queued', writer: data, panel: 'writer', anchor: 'knowledge-writer' }));
}
