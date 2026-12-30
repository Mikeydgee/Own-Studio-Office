type AnyDb = { from: (table: string) => any };

/** `studio_reconciliation_run.period` is a date; the UI and exports use YYYY-MM. */
export function reconcilePeriodDate(period: string): string | null {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? `${period}-01` : null;
}

export interface PersistReconciliationInput {
  period: string;
  cutoff: string;
  state: 'complete' | 'provisional' | 'invalid';
  totals: unknown;
  exportData: { version: string };
  exceptions: Array<{
    rule: string; sourceRefs: string[]; variancePence: number; state: string;
    reviewer: string | null; expiresAt: string | null; resolutionNote: string | null; materialHash: string;
  }>;
}

/** Persist one reconciliation run and its exceptions, checking every query error. */
export async function persistReconciliation(
  db: AnyDb, uid: string, input: PersistReconciliationInput
): Promise<{ ok: boolean; runId?: string; stage?: 'period' | 'lookup' | 'insert' | 'exception' }> {
  const periodDate = reconcilePeriodDate(input.period);
  if (!periodDate) return { ok: false, stage: 'period' };
  const sourceHash = input.exportData.version;

  const { data: existingRun, error: lookupError } = await db.from('studio_reconciliation_run')
    .select('id').eq('period', periodDate).eq('as_of', input.cutoff).eq('source_hash', sourceHash).maybeSingle();
  if (lookupError) return { ok: false, stage: 'lookup' };

  let runId: string | null = existingRun?.id ?? null;
  if (!runId) {
    const { data: inserted, error: insertError } = await db.from('studio_reconciliation_run').insert({
      period: periodDate, as_of: input.cutoff, source_hash: sourceHash, state: input.state,
      totals: input.totals, export: input.exportData, generated_by: uid
    }).select('id').single();
    if (insertError || !inserted?.id) return { ok: false, stage: 'insert' };
    runId = String(inserted.id);
  }

  const resolvedAt = new Date().toISOString();
  for (const exception of input.exceptions) {
    const { error: exceptionError } = await db.from('studio_finance_exception').upsert({
      run_id: runId, rule: exception.rule, source_refs: exception.sourceRefs,
      variance_pence: exception.variancePence, state: exception.state,
      reviewer: exception.reviewer, expires_at: exception.expiresAt,
      resolution_note: exception.resolutionNote, material_hash: exception.materialHash,
      resolved_at: exception.state === 'resolved' ? resolvedAt : null
    }, { onConflict: 'run_id,rule,material_hash' });
    if (exceptionError) return { ok: false, stage: 'exception' };
  }
  return { ok: true, runId };
}
