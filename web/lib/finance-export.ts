import type { SupabaseClient } from '@supabase/supabase-js';
import { asCsv } from './export.ts';
import { financeCsvHeader, financeCsvRows, isFinanceDate, type ExpenseCsvFields } from './finance.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pageSize = 250;
const maxRows = 5_000;
const noStore = { 'Cache-Control': 'no-store' };

export type ExpenseCsvRow = ExpenseCsvFields & { project: { title: string } | null };

type PageScope = { start: string; end: string; project: string | null; offset: number; size: number };
type PageResult = { rows: ExpenseCsvRow[] | null; count: number | null };

export interface ExpenseExportDependencies {
  today: string;
  readClaims: () => Promise<{ sub?: unknown; aal?: unknown; session_id?: unknown } | null>;
  readActiveSession: () => Promise<boolean>;
  readEnabledRole: (user: string) => Promise<string | null>;
  touchSession?: () => Promise<void>;
  readPage: (scope: PageScope) => Promise<PageResult>;
}

export async function readExpenseCsvPage(db: Pick<SupabaseClient, 'from'>, scope: PageScope): Promise<PageResult> {
  let query = db.from('studio_expenses')
    .select('id,project_id,supplier,reference,category,document_date,amount_pence,vat_pence,status,paid_on,receipt_url,notes,voided_at,project:studio_projects!studio_expenses_project_id_fkey(title)', { count: 'exact' })
    .gte('document_date', scope.start).lte('document_date', scope.end)
    .order('document_date', { ascending: true }).order('created_at', { ascending: true }).order('id', { ascending: true })
    .range(scope.offset, scope.offset + scope.size - 1);
  if (scope.project) query = query.eq('project_id', scope.project);
  const { data, count, error } = await query;
  if (error) throw new Error('Expense export page unavailable');
  return { rows: data as unknown as ExpenseCsvRow[] | null, count };
}

const reject = (status: number, message: string) => new Response(message, { status, headers: noStore });

export async function exportExpenseCsv(request: Request, deps: ExpenseExportDependencies): Promise<Response> {
  try {
    const claims = await deps.readClaims();
    if (typeof claims?.sub !== 'string' || !uuid.test(claims.sub)
      || typeof claims.session_id !== 'string' || !uuid.test(claims.session_id)) {
      return reject(401, 'Sign in again to export the ledger.');
    }
    if (claims.aal !== 'aal2') return reject(403, 'Verify your sign-in first.');
    const user = claims.sub;
    const proveOwner = async () => {
      if ((await deps.readActiveSession()) !== true) return reject(401, 'This session has ended. Sign in again.');
      if (await deps.readEnabledRole(user) !== 'owner') return reject(403, 'Only an owner can export the ledger.');
      return null;
    };
    const denied = await proveOwner();
    if (denied) return denied;
    await deps.touchSession?.();

    const params = new URL(request.url).searchParams;
    const requestedFrom = params.get('from') ?? '';
    const requestedTo = params.get('to') ?? '';
    const from = isFinanceDate(requestedFrom) ? requestedFrom : `${deps.today.slice(0, 8)}01`;
    const to = isFinanceDate(requestedTo) ? requestedTo : deps.today;
    const [start, end] = from <= to ? [from, to] : [to, from];
    const project = params.get('project') || null;
    if (project && !uuid.test(project)) return reject(400, 'That project filter is not valid.');

    const expenses: ExpenseCsvRow[] = [];
    const names = new Map<string, string>();
    const seen = new Set<string>();
    let total: number | null = null;
    do {
      const { rows, count } = await deps.readPage({ start, end, project, offset: expenses.length, size: pageSize });
      if (count === null || !Number.isSafeInteger(count) || count < 0 || (total !== null && count !== total)) {
        throw new Error('Expense export count unavailable or changed');
      }
      if (count > maxRows) return reject(422, 'This date range has more than 5,000 expenses. Choose a shorter range or one project.');
      total = count;
      if (!Array.isArray(rows) || rows.length !== Math.min(pageSize, total - expenses.length)) {
        throw new Error('Incomplete expense export page');
      }
      for (const row of rows) {
        if (!row.id || seen.has(row.id) || row.document_date < start || row.document_date > end
          || (project && row.project_id !== project)) throw new Error('Unexpected expense export row');
        seen.add(row.id);
        if (row.project_id) {
          const title = row.project?.title;
          if (typeof title !== 'string' || (names.has(row.project_id) && names.get(row.project_id) !== title)) {
            throw new Error('Expense export project could not be read consistently');
          }
          names.set(row.project_id, title);
        }
        expenses.push(row);
      }
    } while (expenses.length < total);

    // Do not release a long-running download after the owner or session was revoked.
    const deniedBeforeDownload = await proveOwner();
    if (deniedBeforeDownload) return deniedBeforeDownload;
    const rows = financeCsvRows(expenses, names);
    return new Response(`\uFEFF${rows.length ? asCsv(rows) : financeCsvHeader}`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="own-studio-finance-${start}-to-${end}.csv"`,
        ...noStore,
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch {
    return reject(503, 'The complete ledger export could not be verified. Try again; if the problem persists, choose a shorter range.');
  }
}
