'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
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
