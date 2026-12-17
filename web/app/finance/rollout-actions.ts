'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { forecastMargin } from '../../lib/rollout/f15-margin';
import { forecastCash, type CashScenario } from '../../lib/rollout/f21-cash';
import { recordCollectionStep } from '../../lib/rollout/f22-collections';
import { reconcileMonth } from '../../lib/rollout/f24-reconciliation';
import { isIsoDate, londonToday, sha256 } from '../../lib/rollout/shared';
import { loadCashData, loadCollectionsData, loadMarginContext, loadReconcileContext } from './rollout-data';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function actorOf(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const, enabled: true, aal: member.aal ?? null };
}

function money(raw: string): number | null {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function denied(view: string) {
  redirect(`/finance?view=${view}&notice=denied`);
}

export async function rebuildMarginSnapshot(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F15', actorOf(member), process.env)) denied('margin');
  const projectId = value(form, 'project');
  if (!projectId) redirect('/finance?view=margin&notice=invalid');
  const today = londonToday();
  const { context } = await loadMarginContext(member.db, projectId, today);
  const result = forecastMargin(projectId, today, context);
  if (!result.ok || !result.snapshot) redirect(`/finance?view=margin&project=${projectId}&notice=invalid`);
  const snapshot = result.snapshot;
  const { error } = await member.db.from('studio_margin_snapshot').upsert({
    project_id: projectId, as_of: `${today}T12:00:00.000Z`, source_hash: snapshot.sourceHash,
    revenue_pence: snapshot.revenuePence, labour_pence: snapshot.labourPence,
    remaining_pence: snapshot.remainingPence, other_pence: snapshot.otherPence,
    contribution_pence: snapshot.contributionPence, margin_bps: snapshot.marginBps,
    missing_refs: snapshot.missingRefs, floor_bps: snapshot.floorBps,
    downside: result.downside, state: snapshot.state, alert_key: result.alert?.key ?? null
  }, { onConflict: 'project_id,as_of,source_hash' });
  if (error) redirect(`/finance?view=margin&project=${projectId}&notice=failed`);
  revalidatePath('/finance');
  redirect(`/finance?view=margin&project=${projectId}&notice=margin-saved`);
}

export async function saveCashAnchor(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F21', actorOf(member), process.env)) denied('forecast');
  const asOf = value(form, 'as_of');
  const balance = money(value(form, 'balance'));
  const reserve = money(value(form, 'reserve'));
  if (!isIsoDate(asOf) || balance === null || reserve === null) redirect('/finance?view=forecast&notice=invalid');
  const { error } = await member.db.from('studio_cash_anchor').upsert({
    as_of: asOf, balance_pence: balance, reserve_pence: reserve, reconciled_by: member.uid
  }, { onConflict: 'as_of' });
  if (error) redirect('/finance?view=forecast&notice=failed');
  revalidatePath('/finance');
  redirect('/finance?view=forecast&notice=anchor-saved');
}

export async function addCashSchedule(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F21', actorOf(member), process.env)) denied('forecast');
  const sourceKey = value(form, 'source_key');
  const dueOn = value(form, 'due_on');
  const direction = value(form, 'direction');
  const amount = money(value(form, 'amount'));
  const scenario = value(form, 'scenario') || 'base';
  const description = value(form, 'description');
  if (!sourceKey || sourceKey.length > 160 || !isIsoDate(dueOn) || !['in', 'out'].includes(direction)
    || amount === null || !['base', 'delayed_receipt', 'pipeline'].includes(scenario)) {
    redirect('/finance?view=forecast&notice=invalid');
  }
  const { error } = await member.db.from('studio_cash_schedule').insert({
    source_key: sourceKey, due_on: dueOn, direction, remaining_pence: amount,
    scenario, description: description || null, version: 1
  });
  if (error) redirect('/finance?view=forecast&notice=failed');
  revalidatePath('/finance');
  redirect('/finance?view=forecast&notice=schedule-saved');
}

export async function rebuildCashForecast(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F21', actorOf(member), process.env)) denied('forecast');
  const scenario = value(form, 'scenario') as CashScenario;
  if (!['base', 'delayed_receipt', 'pipeline'].includes(scenario)) redirect('/finance?view=forecast&notice=invalid');
  const today = londonToday();
  const data = await loadCashData(member.db);
  if (!data.anchor) redirect('/finance?view=forecast&notice=anchor-needed');
  const result = forecastCash(data.anchor.id, today, scenario, data.context);
  const inputsHash = sha256({ anchor: data.anchor, scenario, context: data.context });
  const { error } = await member.db.from('studio_forecast_run').upsert({
    anchor_id: data.anchor.id, as_of: today, inputs_hash: inputsHash,
    series: result.weeks, exceptions: result.exceptions,
    state: result.state === 'complete' ? 'complete' : 'incomplete',
    alert_keys: result.alerts.map((alert) => alert.key)
  }, { onConflict: 'anchor_id,as_of,inputs_hash' });
  if (error) redirect('/finance?view=forecast&notice=failed');
  revalidatePath('/finance');
  redirect('/finance?view=forecast&notice=forecast-saved');
}

export async function createCollectionCase(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F22', actorOf(member), process.env)) denied('collections');
  const invoiceId = value(form, 'invoice');
  if (!invoiceId) redirect('/finance?view=collections&notice=invalid');
  const { data: invoice } = await member.db.from('studio_income').select('id,paid_pence,credit_pence,amount_pence,voided_at')
    .eq('id', invoiceId).maybeSingle();
  if (!invoice || invoice.voided_at) redirect('/finance?view=collections&notice=invalid');
  const { error } = await member.db.from('studio_collection_case').upsert({
    invoice_id: invoiceId, status: 'open', owner_id: member.uid, balance_version: 1
  }, { onConflict: 'invoice_id' });
  if (error) redirect('/finance?view=collections&notice=failed');
  revalidatePath('/finance');
  redirect('/finance?view=collections&notice=case-saved');
}

export async function recordCollectionAction(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F22', actorOf(member), process.env)) denied('collections');
  const caseId = value(form, 'case');
  const checkpoint = Number(value(form, 'checkpoint'));
  const balanceVersion = Number(value(form, 'balance_version'));
  const outcome = value(form, 'outcome');
  const recipient = value(form, 'recipient') || null;
  const draftRef = value(form, 'draft_ref') || null;
  if (!caseId || !Number.isInteger(checkpoint) || !Number.isInteger(balanceVersion)
    || !['draft', 'queued', 'sent', 'suppressed', 'failed'].includes(outcome)) {
    redirect('/finance?view=collections&notice=invalid');
  }
  const { data: existing } = await member.db.from('studio_collection_step')
    .select('id,case_id,checkpoint,balance_version,outcome,sent_at,recipient,draft_ref')
    .eq('case_id', caseId);
  const previous = (existing ?? []).map((row: any) => ({
    id: row.id, caseId: row.case_id, checkpoint: row.checkpoint, balanceVersion: row.balance_version,
    outcome: row.outcome, sentAt: row.sent_at, recipient: row.recipient, draftRef: row.draft_ref
  }));
  const recorded = recordCollectionStep(caseId, checkpoint, balanceVersion, outcome as any, {
    previous, recipient, draftRef, sentAt: outcome === 'sent' ? new Date().toISOString() : null
  });
  if (!recorded.ok || recorded.outcome === 'replayed') {
    redirect(`/finance?view=collections&notice=${recorded.outcome === 'replayed' ? 'replayed' : 'invalid'}`);
  }
  const sameVersion = previous.find((step: any) => step.checkpoint === checkpoint && step.balanceVersion === balanceVersion);
  if (sameVersion && sameVersion.outcome === 'sent' && outcome !== 'sent') {
    redirect('/finance?view=collections&notice=invalid');
  }
  const { error } = await member.db.from('studio_collection_step').upsert({
    case_id: caseId, checkpoint, balance_version: balanceVersion, outcome,
    recipient, draft_ref: draftRef, sent_at: outcome === 'sent' ? new Date().toISOString() : null
  }, { onConflict: 'case_id,checkpoint,balance_version' });
  if (error) redirect('/finance?view=collections&notice=failed');
  revalidatePath('/finance');
  redirect('/finance?view=collections&notice=step-saved');
}

export async function runReconciliation(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F24', actorOf(member), process.env)) denied('close');
  const period = value(form, 'period') || londonToday().slice(0, 7);
  const cutoff = value(form, 'cutoff') || londonToday();
  if (!/^\d{4}-\d{2}$/.test(period) || !isIsoDate(cutoff)) redirect('/finance?view=close&notice=invalid');
  const { context } = await loadReconcileContext(member.db, period, cutoff);
  const result = reconcileMonth(period, cutoff, context);
  if (!result.ok || !result.export || !result.totals) redirect('/finance?view=close&notice=invalid');
  const sourceHash = result.export.version;
  let runId: string | null = null;
  const { data: existingRun } = await member.db.from('studio_reconciliation_run')
    .select('id').eq('period', period).eq('as_of', cutoff).eq('source_hash', sourceHash).maybeSingle();
  if (existingRun?.id) runId = existingRun.id;
  else {
    const { data: inserted, error } = await member.db.from('studio_reconciliation_run').insert({
      period, as_of: cutoff, source_hash: sourceHash, state: result.state,
      totals: result.totals, export: result.export, generated_by: member.uid
    }).select('id').single();
    if (error || !inserted?.id) redirect('/finance?view=close&notice=failed');
    runId = inserted.id;
  }
  if (runId) {
    for (const exception of result.exceptions) {
      await member.db.from('studio_finance_exception').upsert({
        run_id: runId, rule: exception.rule, source_refs: exception.sourceRefs,
        variance_pence: exception.variancePence, state: exception.state,
        reviewer: exception.reviewer, expires_at: exception.expiresAt,
        resolution_note: exception.resolutionNote, material_hash: exception.materialHash,
        resolved_at: exception.state === 'resolved' ? new Date().toISOString() : null
      }, { onConflict: 'run_id,rule,material_hash' });
    }
  }
  revalidatePath('/finance');
  redirect(`/finance?view=close&period=${period}&notice=reconciled`);
}

export async function resolveFinanceException(form: FormData) {
  const member = await requireMember();
  if (!member.owner || !featureVisible('F24', actorOf(member), process.env)) denied('close');
  const id = value(form, 'exception');
  const state = value(form, 'state');
  const note = value(form, 'note');
  const expires = value(form, 'expires_at');
  if (!id || !['open', 'deferred', 'resolved', 'dismissed'].includes(state)) {
    redirect('/finance?view=close&notice=invalid');
  }
  const { error } = await member.db.from('studio_finance_exception').update({
    state, resolution_note: note || null, reviewer: member.uid,
    expires_at: isIsoDate(expires) ? expires : null,
    resolved_at: state === 'resolved' ? new Date().toISOString() : null
  }).eq('id', id);
  if (error) redirect('/finance?view=close&notice=failed');
  revalidatePath('/finance');
  redirect('/finance?view=close&notice=exception-saved');
}
