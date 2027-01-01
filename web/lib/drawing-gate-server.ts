import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { evaluateDrawingGate, type DrawingGateFile } from './drawing-gate.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fail closed when the drawing register cannot be checked. */
export async function drawingGateForProject(db: SupabaseClient, projectId: string) {
  if (!uuidPattern.test(projectId)) {
    return { ok: false, blocked: 1, message: 'Drawing check status could not be checked. Try again before issuing or publishing.' };
  }
  const files = await db.from('studio_drawing_files')
    .select('id,name,check_status,drawing_issue_id')
    .eq('project_id', projectId).limit(500);
  if (files.error) {
    return { ok: false, blocked: 1, message: 'Drawing check status could not be checked. Try again before issuing or publishing.' };
  }
  const rows = (files.data ?? []) as { id?: unknown; name?: unknown; check_status?: unknown; drawing_issue_id?: unknown }[];
  if (rows.length === 0) return evaluateDrawingGate([]);
  const issueIds = [...new Set(rows.map((row) => row.drawing_issue_id).filter((value): value is string =>
    typeof value === 'string' && uuidPattern.test(value)))];
  const issues = issueIds.length
    ? await db.from('studio_drawing_issues').select('id,voided_at').eq('project_id', projectId).in('id', issueIds).limit(500)
    : { data: [], error: null };
  if (issues.error) {
    return { ok: false, blocked: 1, message: 'Drawing check status could not be checked. Try again before issuing or publishing.' };
  }
  const voided = new Map(((issues.data ?? []) as { id: string; voided_at?: string | null }[])
    .map((issue) => [issue.id, Boolean(issue.voided_at)]));
  const mapped: DrawingGateFile[] = rows.map((row) => ({
    id: typeof row.id === 'string' ? row.id : '',
    name: typeof row.name === 'string' ? row.name : 'Drawing',
    checkStatus: typeof row.check_status === 'string' ? row.check_status : 'unchecked',
    voided: typeof row.drawing_issue_id === 'string' ? Boolean(voided.get(row.drawing_issue_id)) : false
  }));
  return evaluateDrawingGate(mapped);
}
