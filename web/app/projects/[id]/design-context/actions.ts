'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { isEnquiryId } from '../../../../lib/studio';
import { measurementLabels } from '../../../../lib/studio-work-evidence';
import { projectBuildingTypes, ukJurisdictions } from '../../../../lib/studio-uk-playbooks';

const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const url = (id: string, status: string) => `/projects/${id}/design-context?status=${status}`;

export async function saveProjectDesignInputs(form: FormData) {
  const { db, owner } = await requireMember();
  const target = field(form, 'project');
  const nation = field(form, 'jurisdiction');
  const building = field(form, 'building');
  if (!isEnquiryId(target)) redirect('/projects');
  if (!owner || !Object.hasOwn(ukJurisdictions, nation) || !Object.hasOwn(projectBuildingTypes, building)) redirect(url(target, 'invalid'));
  const { data, error } = await db.rpc('studio_set_design_inputs', {
    target, nation, building, atypical: form.get('atypical') === 'yes'
  });
  redirect(url(target, !error && data ? 'saved' : 'invalid'));
}

export async function saveVerifiedMeasurement(form: FormData) {
  const { db, owner } = await requireMember();
  const project = field(form, 'project');
  const room = field(form, 'room');
  const measurement = field(form, 'measurement') || null;
  const prior = Number(field(form, 'prior'));
  const metric = field(form, 'metric');
  const drawing = field(form, 'drawing');
  const measured = field(form, 'millimetres');
  const evidence = field(form, 'evidence');
  if (!isEnquiryId(project)) redirect('/projects');
  if (!owner || !isEnquiryId(room) || !isEnquiryId(drawing) || (measurement && !isEnquiryId(measurement)) ||
      !Number.isInteger(prior) || prior < 0 || !Object.hasOwn(measurementLabels, metric) ||
      !/^\d{1,7}$/.test(measured) || Number(measured)<1 || Number(measured)>1000000 ||
      evidence.length<5 || evidence.length>500 || form.get('measured')!=='yes') redirect(url(project, 'invalid'));
  const { data, error } = await db.rpc('studio_record_project_measurement', {
    target_project: project, target_room: room, measurement, prior_revision: prior,
    metric, millimetres: Number(measured), drawing, evidence
  });
  redirect(url(project, !error && data ? 'saved' : 'changed'));
}
