import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { exportExpenseCsv, readExpenseCsvPage, type ExpenseCsvRow, type ExpenseExportDependencies } from '../lib/finance-export.ts';

const user = '10000000-0000-4000-8000-000000000010';
const session = '10000000-0000-4000-8000-000000000011';
const project = '10000000-0000-4000-8000-000000000012';
const fixtureClaims = { sub: user, session_id: session, aal: 'aal2' };
const url = 'https://local.invalid/finance/export';
const request = (query = '') => new Request(url + query);
const row = (n: number, extra: Partial<ExpenseCsvRow> = {}): ExpenseCsvRow => ({
  id: String(n), project_id: project, project: { title: 'Old project outside the directory cap' },
  supplier: 'Supplier', reference: `REF-${n}`, category: 'materials', document_date: '2026-12-03',
  amount_pence: 12000, vat_pence: 2000, status: 'paid', paid_on: '2026-12-03',
  receipt_url: null, notes: null, voided_at: null, ...extra
});
function deps(overrides: Partial<ExpenseExportDependencies> = {}): ExpenseExportDependencies {
  return {
    today: '2026-12-16',
    readClaims: async () => fixtureClaims,
    readActiveSession: async () => true,
    readEnabledRole: async () => 'owner',
    readPage: async () => ({ rows: [], count: 0 }),
    ...overrides
  };
}

test('finance CSV exports all matching stable pages, with the exact related project title', async () => {
  const rows = Array.from({ length: 503 }, (_, i) => row(i + 1));
  const requests: string[] = [];
  const database = createClient('https://local.invalid', 'test-only-key', {
    global: { fetch: async (input) => {
      const requestUrl = new URL(String(input));
      requests.push(requestUrl.pathname);
      assert.equal(requestUrl.searchParams.get('project_id'), 'eq.' + project);
      assert.equal(requestUrl.searchParams.getAll('document_date').join(','), 'gte.2026-12-01,lte.2026-12-16');
      assert.equal(requestUrl.searchParams.get('order'), 'document_date.asc,created_at.asc,id.asc');
      assert.match(requestUrl.searchParams.get('select') ?? '', /project:studio_projects!studio_expenses_project_id_fkey\(title\)/);
      const offset = Number(requestUrl.searchParams.get('offset'));
      const size = Number(requestUrl.searchParams.get('limit'));
      assert.equal(size, 250);
      const selection = rows.slice(offset, offset + size);
      return Response.json(selection, { status: 206,
        headers: { 'Content-Range': `${offset}-${offset + selection.length - 1}/${rows.length}` } });
    } }
  });
  const result = await exportExpenseCsv(request('?project=' + project), deps({
    readPage: (scope) => readExpenseCsvPage(database, scope)
  }));
  assert.equal(result.status, 200);
  assert.deepEqual(requests, Array(3).fill('/rest/v1/studio_expenses'));
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.match(result.headers.get('content-disposition') ?? '', /own-studio-finance-2026-12-01-to-2026-12-16.csv/);
  const lines = (await result.text()).split('\r\n');
  assert.equal(lines.length, 504);
  assert.match(lines[1], /REF-1"/);
  assert.match(lines.at(-1) ?? '', /REF-503"/);
  assert.match(lines.at(-1) ?? '', /Old project outside the directory cap/);
});

test('finance CSV refuses an oversized request and an incomplete or changing result without an attachment', async () => {
  const first = Array.from({ length: 250 }, (_, i) => row(i + 1));
  const cases: [ExpenseExportDependencies['readPage'], number][] = [
    [async () => ({ rows: first, count: 5001 }), 422],
    [async () => ({ rows: first.slice(0, 20), count: 251 }), 503],
    [async ({ offset }) => offset === 0 ? { rows: first, count: 251 } : { rows: [row(251)], count: 252 }, 503],
    [async ({ offset }) => ({ rows: offset === 0 ? first : [first[0]], count: 251 }), 503],
    [async () => ({ rows: [], count: null }), 503],
    [async () => ({ rows: [row(1, { project: null })], count: 1 }), 503],
    [async () => { throw new Error('unavailable'); }, 503]
  ];
  for (const [readPage, expected] of cases) {
    const result = await exportExpenseCsv(request(), deps({ readPage }));
    assert.equal(result.status, expected);
    assert.equal(result.headers.get('content-disposition'), null);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await result.text(), /REF-1/);
  }
});

test('finance CSV does not read expenses without a proven live exact owner MFA session', async () => {
  const proofDenials: [Partial<ExpenseExportDependencies>, number][] = [
    [{ readClaims: async () => null }, 401],
    [{ readClaims: async () => ({ sub: user, aal: 'aal2' }) }, 401],
    [{ readClaims: async () => ({ ...fixtureClaims, session_id: 'invalid' }) }, 401],
    [{ readClaims: async () => ({ ...fixtureClaims, aal: 'aal1' }) }, 403],
    [{ readActiveSession: async () => false }, 401],
    [{ readActiveSession: async () => { throw new Error('unavailable'); } }, 503],
    [{ readEnabledRole: async () => 'staff' }, 403],
    [{ readEnabledRole: async () => null }, 403]
  ];
  for (const [override, expected] of proofDenials) {
    let reads = 0;
    const result = await exportExpenseCsv(request(), deps({
      ...override,
      readPage: async () => { reads += 1; return { rows: [row(1)], count: 1 }; }
    }));
    assert.equal(result.status, expected);
    assert.equal(result.headers.get('content-disposition'), null);
    assert.equal(reads, 0);
  }
});

test('finance CSV refuses release if the owner session ends during the export read', async () => {
  let active = true;
  const result = await exportExpenseCsv(request(), deps({
    readActiveSession: async () => active,
    readPage: async () => {
      active = false;
      return { rows: [row(1)], count: 1 };
    }
  }));
  assert.equal(result.status, 401);
  assert.equal(result.headers.get('content-disposition'), null);
  assert.doesNotMatch(await result.text(), /REF-1/);
});

test('an authorised empty finance export has its existing headers, without a false failure', async () => {
  const result = await exportExpenseCsv(request(), deps());
  assert.equal(result.status, 200);
  assert.match(await result.text(), /"Project"/);
});
