import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  searchRegulationSources, validateRegulationSource,
  type RegulationSource, type RegulationSourceInput
} from './regulation-library.ts';

interface RegulationSourceRow {
  id: string;
  nation: RegulationSource['nation'];
  building_scope: RegulationSource['buildingScope'];
  use_scope: RegulationSource['useScope'];
  topic: string;
  part: string;
  title: string;
  version_label: string;
  effective_date: string | null;
  status: RegulationSource['status'];
  official_url: string;
  summary: string;
  last_checked: string;
  approval_state: RegulationSource['approvalState'];
}

function isoDate(value: unknown): string | null {
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return null;
}

/** Map a database row to the camelCase library shape. */
export function regulationSourceFromRow(row: RegulationSourceRow): RegulationSource {
  return {
    id: row.id,
    nation: row.nation,
    buildingScope: row.building_scope,
    useScope: row.use_scope,
    topic: row.topic,
    part: row.part,
    title: row.title,
    versionLabel: row.version_label,
    effectiveDate: row.effective_date ? isoDate(row.effective_date) : null,
    status: row.status,
    officialUrl: row.official_url,
    summary: row.summary,
    lastChecked: isoDate(row.last_checked) ?? '',
    approvalState: row.approval_state
  };
}

/** Read approved current sources and rank matches. Nation is always strict. */
export async function searchApprovedRegulationSources(
  db: SupabaseClient,
  filter: { nation?: string; building?: 'domestic' | 'commercial' | 'all'; query?: string; limit?: number } = {}
): Promise<{ sources: RegulationSource[]; error: boolean }> {
  try {
    let query = db.from('studio_regulation_sources')
      .select('id,nation,building_scope,use_scope,topic,part,title,version_label,effective_date,status,official_url,summary,last_checked,approval_state')
      .eq('approval_state', 'approved').eq('status', 'current');
    if (filter.nation) query = query.eq('nation', filter.nation);
    if (filter.building && filter.building !== 'all') {
      query = query.in('building_scope', [filter.building, 'all']);
    }
    const { data, error } = await query.limit(200);
    if (error) return { sources: [], error: true };
    const sources = ((data ?? []) as RegulationSourceRow[]).map(regulationSourceFromRow);
    return {
      sources: searchRegulationSources(sources, {
        nation: filter.nation,
        building: filter.building,
        query: filter.query,
        limit: filter.limit ?? 4
      }),
      error: false
    };
  } catch {
    return { sources: [], error: true };
  }
}

/** Owner-only update. RLS blocks staff writes and returns no changed row. */
export async function updateRegulationSource(
  db: SupabaseClient,
  input: RegulationSourceInput
): Promise<{ ok: boolean; error?: string }> {
  const problems = validateRegulationSource(input);
  if (!input?.id || typeof input.id !== 'string') problems.unshift('Choose an existing regulation source.');
  if (problems.length) return { ok: false, error: problems[0] };
  try {
    const { data, error } = await db.from('studio_regulation_sources').update({
      nation: input.nation,
      building_scope: input.buildingScope,
      use_scope: input.useScope,
      topic: input.topic.trim(),
      part: input.part.trim(),
      title: input.title.trim(),
      version_label: input.versionLabel.trim(),
      effective_date: input.effectiveDate || null,
      status: input.status,
      official_url: input.officialUrl.trim(),
      summary: input.summary.trim(),
      last_checked: input.lastChecked,
      approval_state: input.approvalState
    }).eq('id', input.id).select('id').maybeSingle();
    if (error || !data) {
      return { ok: false, error: 'The source could not be saved. Only the studio owner can change the regulation library.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'The source could not be saved. Try again.' };
  }
}
