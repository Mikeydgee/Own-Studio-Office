import { authSessionActive } from '../../../lib/access';
import { recordSessionTouch } from '../../../lib/session-touch';
import { asCsv } from '../../../lib/export';
import { financeCsvHeader, financeCsvRows, isFinanceDate, type Expense } from '../../../lib/finance';
import { londonToday } from '../../../lib/growth';
import { isEnquiryId } from '../../../lib/studio';
import { sessionClient } from '../../../lib/supabase';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) {
    return new Response('Sign in first.', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!(await authSessionActive(db, claims.session_id))) {
    return new Response('This session has ended. Sign in again.', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  await recordSessionTouch(db);
  if (claims.aal !== 'aal2') {
    return new Response('Verify your sign-in first.', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', claims.sub).eq('enabled', true).maybeSingle();
  if (member?.role !== 'owner') {
    return new Response('Only an owner can export the ledger.', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }

  const url = new URL(request.url);
  const today = londonToday();
  const requestedFrom = url.searchParams.get('from') ?? '';
  const requestedTo = url.searchParams.get('to') ?? '';
  const from = isFinanceDate(requestedFrom) ? requestedFrom : `${today.slice(0, 8)}01`;
  const to = isFinanceDate(requestedTo) ? requestedTo : today;
  const start = from <= to ? from : to;
  const end = from <= to ? to : from;
  const requestedProject = url.searchParams.get('project');
  const project = requestedProject && isEnquiryId(requestedProject) ? requestedProject : null;
  if (requestedProject && !project) {
    return new Response('That project filter is not valid.', { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  let query = db.from('studio_expenses')
    .select('id,project_id,sourcing_item_id,decision_id,supplier,reference,category,document_date,amount_pence,vat_pence,status,paid_on,receipt_url,notes,submitted_by,created_at,updated_at,version,voided_at,voided_by,void_reason')
    .gte('document_date', start).lte('document_date', end)
    .order('document_date', { ascending: true }).order('created_at', { ascending: true }).limit(5000);
  if (project) query = query.eq('project_id', project);

  const [expenses, projects] = await Promise.all([
    query,
    db.from('studio_projects').select('id,title').limit(500)
  ]);
  if (expenses.error || projects.error) {
    return new Response('The ledger could not be read.', { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }

  const names = new Map((projects.data ?? []).map((row: { id: string; title: string }) => [row.id, row.title]));
  const rows = financeCsvRows((expenses.data ?? []) as Expense[], names);
  const filename = `own-studio-finance-${start}-to-${end}.csv`;
  return new Response(`\uFEFF${rows.length ? asCsv(rows) : financeCsvHeader}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
