import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { readProjectProcurement, procurementPageHref } from '../app/sourcing/scoped-read.ts';

const uuid = (n: number) => '28000000-0000-4000-8000-' + String(n).padStart(12, '0');
const project = uuid(1), other = uuid(2), lost = uuid(3), oldLinked = uuid(401), closedLinked = uuid(402);
const oldDate = '2024-01-01T00:00:00Z', recentDate = '2026-12-09T00:00:00Z';

type Row = { id: string; project_id?: string; title?: string; status?: string; updated_at?: string; created_at?: string;
  voided_at?: string | null; expires_at?: string; decision_id?: string | null; revoked_at?: string | null };
const visibleRows: Record<string, Row[]> = {
  studio_projects: [{ id: project, title: 'Older verified project', updated_at: oldDate },
    ...Array.from({ length: 250 }, (_, i) => ({ id: uuid(1000+i), title: 'Newer project', updated_at: recentDate }))],
  studio_sourcing_items: [
    ...Array.from({ length: 53 }, (_, i) => ({
      id: uuid(100 + i), project_id: project, title: 'Older project item', created_at: oldDate, voided_at: null,
      decision_id: i===52 ? oldLinked : i===51 ? closedLinked : null
    })),
    ...Array.from({ length: 52 }, (_, i) => ({
      id: uuid(500 + i), project_id: project, title: 'Voided fixture', created_at: oldDate, voided_at: recentDate
    })),
    ...Array.from({ length: 650 }, (_, i) => ({
      id: uuid(2000 + i), project_id: other, title: 'Newer unrelated project item', created_at: recentDate, voided_at: null
    }))
  ],
  studio_project_decisions: [
    ...Array.from({ length: 52 }, (_, i) => ({ id: uuid(300 + i), project_id: project, status: 'open', title: 'A recent project decision', created_at: recentDate })),
    { id: oldLinked, project_id: project, status: 'approved', title: 'Old but still linked', created_at: oldDate },
    { id: closedLinked, project_id: project, status: 'declined', title: 'Previously declined', created_at: oldDate },
    ...Array.from({ length: 520 }, (_, i) => ({ id: uuid(4000+i), project_id: other, status: 'open', title: 'Unrelated', created_at: recentDate }))
  ],
  studio_sourcing_links: [
    { id: uuid(601), project_id: project, expires_at: '2026-12-30T18:00:00Z', revoked_at: null },
    { id: uuid(602), project_id: other, expires_at: '2026-12-30T18:00:00Z', revoked_at: null },
    { id: uuid(603), project_id: project, expires_at: '2026-12-30T18:00:00Z', revoked_at: recentDate }
  ]
};

/** Drive the real Supabase client against a synthetic PostgREST boundary. No network requests escape. */
function fixture(options: { failItems?: boolean; hideProject?: boolean; failLinks?: boolean; emptyItems?: boolean } = {}) {
  const calls: URL[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    assert.equal(url.origin, 'https://local-fixture.example.test');
    calls.push(url);
    const s = url.searchParams;
    const table = url.pathname.split('/').at(-1)!;
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
      status, headers: { 'content-type': 'application/json' }
    });
    if ((table === 'studio_sourcing_items' && options.failItems) || (table === 'studio_sourcing_links' && options.failLinks))
      return json({ message: 'Synthetic unavailable response' }, 503);
    let rows = [...(visibleRows[table] ?? [])];
    if (table === 'studio_projects' && options.hideProject) rows = rows.filter(row => row.id !== project);
    if (table === 'studio_sourcing_items' && options.emptyItems) rows = [];
    for (const [key, value] of s) {
      if (value.startsWith('eq.')) rows = rows.filter(row => row[key as keyof Row] === value.slice(3));
      else if (value === 'is.null') rows = rows.filter(row => row[key as keyof Row] === null);
      else if (value === 'not.is.null') rows = rows.filter(row => row[key as keyof Row] != null);
      else if (value.startsWith('in.(')) {
        const accepted = value.slice(4,-1).split(',');
        rows = rows.filter(row => accepted.includes(String(row[key as keyof Row])));
      }
      else if (value.startsWith('gt.')) rows = rows.filter(row => String(row[key as keyof Row]) > value.slice(3));
    }
    const ordering = (s.get('order') ?? '').split(',').filter(Boolean);
    rows.sort((a,b) => {
      for (const rule of ordering) {
        const [col, dir] = rule.split('.');
        const result = String(a[col as keyof Row]).localeCompare(String(b[col as keyof Row]));
        if (result) return dir === 'desc' ? -result : result;
      }
      return 0;
    });
    const start = Number(s.get('offset') ?? 0);
    return json(rows.slice(start, start + Number(s.get('limit') ?? rows.length)));
  };
  const db = createClient('https://local-fixture.example.test', 'fixture-key', {
    global: { fetch: fakeFetch }, auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false }
  });
  return { db, calls };
}

test('exact procurement reaches older projects and filters items and decisions before the bounded page', async () => {
  const { db, calls } = fixture();
  const data = await readProjectProcurement(db, { project, owner: false });
  assert.equal(data.status, 'visible');
  if (data.status !== 'visible') return;
  assert.equal(data.project.title, 'Older verified project');
  assert.equal(data.active.rows?.length, 50);
  assert.equal(data.active.rows?.[0].id, uuid(152), 'same-date ties use a unique descending ID');
  assert.equal(data.active.hasNext, true);
  assert.equal(data.decisionsPartial, true);
  assert.equal(data.decisionOptions.some(row => row.id === oldLinked), true, 'old currently linked eligible option is retained');
  assert.equal(data.decisionOptions.some(row => row.id === closedLinked), false, 'closed decisions are not new options');
  assert.equal(data.linkedDecisions?.find(row => row.id === closedLinked)?.title, 'Previously declined');
  assert.equal(data.voided, null);
  assert.deepEqual(data.links, []);
  assert.equal(calls.some(u => u.pathname.endsWith('/studio_sourcing_links')), false, 'staff never reads bearer link metadata');
  assert.equal(calls.every(u => u.pathname.endsWith('/studio_projects')
    ? u.searchParams.get('id') === `eq.${project}` : u.searchParams.get('project_id') === `eq.${project}`), true);

  const next = await readProjectProcurement(db, { project, page: '2', owner: false });
  assert.equal(next.status, 'visible');
  if (next.status !== 'visible') return;
  assert.deepEqual(next.active.rows?.map(row => row.id), [uuid(102),uuid(101),uuid(100)]);
  assert.equal(next.active.hasNext, false);
  assert.equal(procurementPageHref(project,2,1,'project'), `/sourcing?project=${project}&page=2#project-${project}`);
});

test('owner voided records and share status are bounded independently of the active page', async () => {
  const { db } = fixture();
  const data = await readProjectProcurement(db, { project, page: '2', voidedPage: '2', owner: true, now: recentDate });
  assert.equal(data.status, 'visible');
  if (data.status !== 'visible') return;
  assert.equal(data.active.rows?.length, 3);
  assert.deepEqual(data.voided?.rows?.map(row => row.id), [uuid(501),uuid(500)]);
  assert.equal(data.voided?.hasNext, false);
  assert.equal(data.voidedExpanded, true);
  assert.equal(procurementPageHref(project,2,1,'voided'), `/sourcing?project=${project}&page=2&voidedPage=1#voided`);
  assert.deepEqual(data.links?.map(row => row.project_id), [project]);
});

test('invalid or inaccessible exact routes never load the global board, and a failed read is not empty', async () => {
  const invalid = fixture();
  assert.equal((await readProjectProcurement(invalid.db, { project: 'not-a-project', owner: true })).status, 'missing');
  assert.equal(invalid.calls.length, 0);
  const hidden = fixture({ hideProject: true });
  assert.equal((await readProjectProcurement(hidden.db, { project, owner: true })).status, 'missing');
  assert.equal(hidden.calls.length, 1);
  const error = fixture({ failItems: true, failLinks: true });
  const failed = await readProjectProcurement(error.db, { project, owner: true, now: recentDate });
  assert.equal(failed.status, 'visible');
  if (failed.status !== 'visible') return;
  assert.equal(failed.active.rows, null);
  assert.equal(failed.links, null);
  const empty = await readProjectProcurement(fixture({ emptyItems: true }).db, { project, owner: false });
  assert.equal(empty.status, 'visible');
  if (empty.status !== 'visible') return;
  assert.deepEqual(empty.active.rows, []);
});
