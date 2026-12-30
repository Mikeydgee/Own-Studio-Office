import { requireMember } from '../../../lib/access';
import { featureVisible } from '../../../lib/rollout/flags';
import { reconcileMonth } from '../../../lib/rollout/f24-reconciliation';
import { isIsoDate, londonToday } from '../../../lib/rollout/shared';
import { loadReconcileContext } from '../rollout-data';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const member = await requireMember();
  const actor = {
    uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const,
    enabled: true, aal: member.aal ?? null
  };
  if (!member.owner || !featureVisible('F24', actor, process.env)) {
    return new Response('Forbidden', { status: 403 });
  }
  const url = new URL(request.url);
  const today = londonToday();
  const period = /^\d{4}-\d{2}$/.test(url.searchParams.get('period') ?? '')
    ? url.searchParams.get('period')! : today.slice(0, 7);
  const cutoffParam = url.searchParams.get('cutoff') ?? '';
  const cutoff = isIsoDate(cutoffParam) ? cutoffParam : today;
  const { context } = await loadReconcileContext(member.db, period, cutoff);
  const result = reconcileMonth(period, cutoff, context);
  if (!result.ok || !result.export) return new Response('Reconciliation unavailable', { status: 503 });
  return new Response(result.export.csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="reconciliation-${period}.csv"`,
      'Cache-Control': 'no-store'
    }
  });
}
