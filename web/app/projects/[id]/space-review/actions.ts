'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { buildSpaceReview, confirmSpaceReview, discardSpaceReview } from '../../../../lib/space-review-server';
import type { SpaceInputKind } from '../../../../lib/space-vision';
import { deleteSpaceInput, readSpaceInput, uploadSpaceInput } from '../../../../lib/space-vision-server';
import { isEnquiryId } from '../../../../lib/studio';

const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const page = (project: string, notice: string) => `/projects/${project}/space-review?notice=${notice}`;

function projectId(form: FormData) {
  const project = field(form, 'project');
  if (!isEnquiryId(project)) redirect('/projects');
  return project;
}

function inputId(form: FormData) {
  const input = field(form, 'input');
  if (!isEnquiryId(input)) return null;
  return input;
}

function reviewId(form: FormData) {
  const review = field(form, 'review');
  if (!isEnquiryId(review)) return null;
  return review;
}

export async function uploadSpaceInputAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const rawKind = field(form, 'kind');
  const kind: SpaceInputKind | null = rawKind === 'room-photo' || rawKind === 'plan' ? rawKind : null;
  const rawRoom = field(form, 'room');
  const room = rawRoom || null;
  const file = form.get('file');
  if (!kind || (room && !isEnquiryId(room)) || !(file instanceof File) || file.size < 1) {
    redirect(page(project, 'invalid'));
  }
  const result = await uploadSpaceInput(db, { projectId: project, roomId: room, kind, file });
  redirect(page(project, result.ok ? 'uploaded' : 'failed'));
}

export async function runSpaceInputAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const input = inputId(form);
  if (!owner) redirect(page(project, 'denied'));
  if (!input) redirect(page(project, 'invalid'));
  const result = await readSpaceInput(db, input);
  redirect(page(project, result.ok ? 'read' : 'failed'));
}

export async function deleteSpaceInputAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const input = inputId(form);
  if (!owner) redirect(page(project, 'denied'));
  if (!input || form.get('confirm') !== 'yes') redirect(page(project, 'invalid'));
  const deleted = await deleteSpaceInput(db, input, owner);
  redirect(page(project, deleted ? 'deleted' : 'failed'));
}

export async function buildSpaceReviewAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const rawRoom = field(form, 'room');
  const room = rawRoom || null;
  if (room && !isEnquiryId(room)) redirect(page(project, 'invalid'));
  let result: Awaited<ReturnType<typeof buildSpaceReview>>;
  try {
    result = await buildSpaceReview(db, { projectId: project, roomId: room });
  } catch {
    redirect(page(project, 'failed'));
  }
  if (result.ok) redirect(page(project, 'built'));
  redirect(page(project, /photo|plan|reading|image/i.test(result.error) ? 'no-reading' : 'failed'));
}

export async function confirmSpaceReviewAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const review = reviewId(form);
  if (!owner) redirect(page(project, 'denied'));
  if (!review) redirect(page(project, 'invalid'));
  let result: Awaited<ReturnType<typeof confirmSpaceReview>>;
  try {
    result = await confirmSpaceReview(db, review);
  } catch {
    redirect(page(project, 'failed'));
  }
  redirect(page(project, result.ok ? 'confirmed' : 'failed'));
}

export async function discardSpaceReviewAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  const review = reviewId(form);
  if (!owner) redirect(page(project, 'denied'));
  if (!review || form.get('confirm') !== 'yes') redirect(page(project, 'invalid'));
  let result: Awaited<ReturnType<typeof discardSpaceReview>>;
  try {
    result = await discardSpaceReview(db, review);
  } catch {
    redirect(page(project, 'failed'));
  }
  redirect(page(project, result.ok ? 'discarded' : 'failed'));
}
