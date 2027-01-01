'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import {
  addDrawingAnnotation, deleteDrawingAnnotation, updateDrawingAnnotation
} from '../../../../lib/drawing-annotations-server';
import { deleteDrawingFile, uploadDrawingFile } from '../../../../lib/drawing-files-server';
import { resolveDrawingFinding, runDrawingCheck, signOffDrawingCheck } from '../../../../lib/drawing-check-server';
import type { AnnotationKind } from '../../../../lib/drawing-annotations';
import { isEnquiryId } from '../../../../lib/studio';

const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const page = (project: string, notice: string) => `/projects/${project}/drawings?notice=${notice}`;
const annotationKinds = new Set<AnnotationKind>(['issue', 'question', 'check', 'note']);

function projectId(form: FormData) {
  const project = field(form, 'project');
  if (!isEnquiryId(project)) redirect('/projects');
  return project;
}

function cleanText(value: unknown) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim() : '';
}

export async function uploadDrawingFileAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const issue = field(form, 'issue');
  const file = form.get('file');
  if (!isEnquiryId(issue) || !(file instanceof File) || file.size < 1) redirect(page(project, 'invalid'));
  const result = await uploadDrawingFile(db, { projectId: project, drawingIssueId: issue, file });
  redirect(page(project, result.ok ? 'uploaded' : 'failed'));
}

export async function deleteDrawingFileAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const file = field(form, 'file');
  if (!isEnquiryId(file) || form.get('confirm') !== 'yes') redirect(page(project, 'invalid'));
  const deleted = await deleteDrawingFile(db, file, owner);
  redirect(page(project, deleted ? 'deleted' : 'failed'));
}

export async function runDrawingCheckAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const file = field(form, 'file');
  if (!isEnquiryId(file)) redirect(page(project, 'invalid'));
  const result = await runDrawingCheck(db, file);
  redirect(page(project, result.ok ? 'checked' : 'failed'));
}

export async function signOffDrawingCheckAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const check = field(form, 'check');
  if (!isEnquiryId(check)) redirect(page(project, 'invalid'));
  const reason = cleanText(field(form, 'reason')).slice(0, 600);
  const result = await signOffDrawingCheck(db, check, reason);
  if (result.ok) redirect(page(project, 'signed-off'));
  redirect(page(project, /reason|high|override|open/i.test(result.error ?? '') ? 'blocked' : 'failed'));
}

export async function resolveFindingAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const finding = field(form, 'finding');
  if (!isEnquiryId(finding)) redirect(page(project, 'invalid'));
  const note = cleanText(field(form, 'note')).slice(0, 300);
  const result = await resolveDrawingFinding(db, finding, note);
  redirect(page(project, result.ok ? 'resolved' : 'failed'));
}

export async function addAnnotationAction(form: FormData) {
  const { db } = await requireMember();
  const project = projectId(form);
  const drawing = field(form, 'drawing');
  const rawX = field(form, 'x');
  const rawY = field(form, 'y');
  const rawKind = field(form, 'kind');
  const kind = annotationKinds.has(rawKind as AnnotationKind) ? rawKind as AnnotationKind : null;
  const text = cleanText(form.get('text')).slice(0, 1000);
  if (!isEnquiryId(drawing) || !/^\d{1,4}$/.test(rawX) || !/^\d{1,4}$/.test(rawY)
    || !kind || !text) redirect(page(project, 'invalid'));
  const x = Number(rawX);
  const y = Number(rawY);
  if (x < 0 || x > 1000 || y < 0 || y > 1000) redirect(page(project, 'invalid'));
  const result = await addDrawingAnnotation(db, { drawingFileId: drawing, x, y, kind, text });
  redirect(page(project, result.ok ? 'annotation-added' : 'failed'));
}

export async function updateAnnotationAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const id = field(form, 'annotation');
  if (!isEnquiryId(id)) redirect(page(project, 'invalid'));
  const kind = field(form, 'kind');
  const status = field(form, 'status');
  const rawText = form.get('text');
  const input: { id: string; kind?: AnnotationKind; status?: 'open' | 'resolved'; text?: string } = { id };
  if (kind) {
    if (!annotationKinds.has(kind as AnnotationKind)) redirect(page(project, 'invalid'));
    input.kind = kind as AnnotationKind;
  }
  if (status) {
    if (status !== 'open' && status !== 'resolved') redirect(page(project, 'invalid'));
    input.status = status as 'open' | 'resolved';
  }
  if (rawText !== null) {
    const text = cleanText(rawText).slice(0, 1000);
    if (!text) redirect(page(project, 'invalid'));
    input.text = text;
  }
  if (!input.kind && !input.status && !input.text) redirect(page(project, 'invalid'));
  const result = await updateDrawingAnnotation(db, input, owner);
  redirect(page(project, result.ok ? 'annotation-updated' : 'failed'));
}

export async function deleteAnnotationAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const id = field(form, 'annotation');
  if (!isEnquiryId(id) || form.get('confirm') !== 'yes') redirect(page(project, 'invalid'));
  const deleted = await deleteDrawingAnnotation(db, id, owner);
  redirect(page(project, deleted ? 'annotation-deleted' : 'failed'));
}
