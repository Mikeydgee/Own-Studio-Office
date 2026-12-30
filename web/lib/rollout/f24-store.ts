import { isIsoDate } from './shared.ts';

/**
 * F24 month-end close persistence.
 * The screen and pure rules use a YYYY-MM month, while the database stores a
 * `date` in the first day of that month. Normalise once here for both the
 * idempotent lookup and the insert.
 */
export function reconciliationPeriodDate(period: string): string | null {
  if (/^\d{4}-\d{2}$/.test(period)) {
    const value = `${period}-01`;
    return isIsoDate(value) ? value : null;
  }
  return isIsoDate(period) ? period : null;
}

export interface ReconciliationExceptionInput {
  rule: string;
  sourceRefs: string[];
  variancePence: number | null;
  state: string;
  reviewer: string | null;
  expiresAt: string | null;
  resolutionNote: string | null;
  materialHash: string;
}

export interface SaveReconciliationInput {
  period: string;
  cutoff: string;
  sourceHash: string;
  state: string;
  totals: unknown;
  exportData: unknown;
  generatedBy: string | null;
  exceptions: ReconciliationExceptionInput[];
  now?: string;
}

export interface SaveReconciliationResult {
  ok: boolean;
  error?: 'invalid_period' | 'lookup_failed' | 'insert_failed' | 'exception_failed';
  runId?: string;
  reused?: boolean;
  savedExceptions?: number;
}

export async function saveReconciliationRun(
  db: { from: (table: string) => any },
  input: SaveReconciliationInput
): Promise<SaveReconciliationResult> {
  const period = reconciliationPeriodDate(input.period);
  if (!period) return { ok: false, error: 'invalid_period' };
  const now = input.now ?? new Date().toISOString();

  const { data: existing, error: lookupError } = await db.from('studio_reconciliation_run')
    .select('id').eq('period', period).eq('as_of', input.cutoff).eq('source_hash', input.sourceHash).maybeSingle();
  if (lookupError) return { ok: false, error: 'lookup_failed' };

  let runId: string | null = existing?.id ?? null;
  let reused = Boolean(runId);
  if (!runId) {
    const { data: inserted, error: insertError } = await db.from('studio_reconciliation_run').insert({
      period, as_of: input.cutoff, source_hash: input.sourceHash, state: input.state,
      totals: input.totals, export: input.exportData, generated_by: input.generatedBy
    }).select('id').single();
    if (insertError || !inserted?.id) return { ok: false, error: 'insert_failed' };
    runId = String(inserted.id);
    reused = false;
  }
  if (!runId) return { ok: false, error: 'insert_failed' };

  let savedExceptions = 0;
  for (const exception of input.exceptions) {
    const { error } = await db.from('studio_finance_exception').upsert({
      run_id: runId, rule: exception.rule, source_refs: exception.sourceRefs,
      variance_pence: exception.variancePence, state: exception.state,
      reviewer: exception.reviewer, expires_at: exception.expiresAt,
      resolution_note: exception.resolutionNote, material_hash: exception.materialHash,
      resolved_at: exception.state === 'resolved' ? now : null
    }, { onConflict: 'run_id,rule,material_hash' });
    if (error) return { ok: false, error: 'exception_failed' };
    savedExceptions += 1;
  }
  return { ok: true, runId, reused, savedExceptions };
}
