'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { updateRegulationSource } from '../../../lib/regulation-library-server';
import type { RegulationSourceInput } from '../../../lib/regulation-library';
import { isEnquiryId } from '../../../lib/studio';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const page = (notice: string) => `/knowledge/regulations?notice=${notice}`;

export async function updateRegulationSourceAction(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect(page('denied'));
  const id = value(form, 'id');
  if (!isEnquiryId(id)) redirect(page('invalid'));
  const existing = await db.from('studio_regulation_sources')
    .select('id,nation,building_scope,use_scope,topic,part,title,version_label,effective_date,status,official_url,summary,last_checked,approval_state')
    .eq('id', id).maybeSingle();
  if (existing.error || !existing.data) redirect(page('failed'));
  const row = existing.data as Record<string, unknown>;
  const input: RegulationSourceInput = {
    id,
    nation: row.nation as RegulationSourceInput['nation'],
    buildingScope: row.building_scope as RegulationSourceInput['buildingScope'],
    useScope: row.use_scope as RegulationSourceInput['useScope'],
    topic: typeof row.topic === 'string' ? row.topic : '',
    part: typeof row.part === 'string' ? row.part : '',
    title: typeof row.title === 'string' ? row.title : '',
    versionLabel: value(form, 'version_label'),
    effectiveDate: value(form, 'effective_date') || null,
    status: value(form, 'status') as RegulationSourceInput['status'],
    officialUrl: value(form, 'official_url'),
    summary: value(form, 'summary'),
    lastChecked: value(form, 'last_checked'),
    approvalState: value(form, 'approval_state') as RegulationSourceInput['approvalState']
  };
  let result: Awaited<ReturnType<typeof updateRegulationSource>>;
  try {
    result = await updateRegulationSource(db, input);
  } catch {
    redirect(page('failed'));
  }
  if (result.ok) redirect(page('saved'));
  redirect(page(/owner|permission|denied/i.test(result.error ?? '') ? 'denied' : 'invalid'));
}
