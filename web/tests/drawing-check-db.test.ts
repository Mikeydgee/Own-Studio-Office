import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002'
};
const project = '20000000-0000-4000-8000-000000000001';
const issue = '30000000-0000-4000-8000-000000000001';
const fileId = '40000000-0000-4000-8000-000000000001';
const checkId = '50000000-0000-4000-8000-000000000001';
const checkTwo = '50000000-0000-4000-8000-000000000002';

test('drawing checks stay staff-readable, owner-only for sign-off and need a reason to override high findings', async () => {
  const db = new PGlite();
  const sql = async <T,>(expression: string, params: unknown[] = []) =>
    (await db.query<{ result: T }>(`select ${expression} as result`, params)).rows[0].result;
  const asUser = async (sub: string, aal: string) => {
    await db.exec('reset role');
    const sessionId = await ensureTestSession(db, sub);
    await db.query("select set_config('request.jwt.claims', $1, false)",
      [JSON.stringify({ sub, aal, role: 'authenticated', session_id: sessionId })]);
    await db.exec('set role authenticated');
  };
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table auth.users (id uuid primary key);
      create table auth.sessions (
        id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet
      );
      create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant select on auth.sessions to service_role;
      insert into auth.users values ('${ids.owner}'), ('${ids.staff}');
    `);
    const directory = new URL('../supabase/migrations/', import.meta.url);
    const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
    for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
    await db.exec(`
      alter table auth.users add column if not exists email text;
      alter table auth.users add column if not exists email_confirmed_at timestamptz;
      update auth.users set email = case id when '${ids.owner}' then 'owner@example.com' else 'staff@example.com' end,
        email_confirmed_at = now();
      insert into studio_members(user_id, role) values ('${ids.owner}', 'owner'), ('${ids.staff}', 'staff');
      set role service_role;
      insert into studio_projects (id, title, project_type, client_name) values ('${project}', 'Maple House', 'Residential', 'Sam Client');
      insert into studio_drawing_issues (id, project_id, drawing_ref, revision, issued_on) values ('${issue}', '${project}', 'A-101', 'A', '2026-12-01');
    `);

    // Owner creates a drawing and a complete check with one high finding.
    await asUser(ids.owner, 'aal2');
    const file = await db.query<{ id: string }>(
      `insert into studio_drawing_files (id,project_id,drawing_issue_id,revision,file_path,name,media_type,bytes)
        values ($1,$2,$3,'A',$4,'Ground floor plan.pdf','application/pdf',1024) returning id`,
      [fileId, project, issue, `drawings/${project}/${fileId}.pdf`]);
    assert.equal(file.rows[0].id, fileId);
    assert.equal((await db.query<{ check_status: string }>('select check_status from studio_drawing_files where id=$1', [fileId])).rows[0].check_status, 'unchecked');
    await db.query(`insert into studio_drawing_checks (id,drawing_file_id,status,summary) values ($1,$2,'complete','Stair and layout checked.')`, [checkId, fileId]);
    await db.query(`insert into studio_drawing_findings (check_id,drawing_file_id,category,severity,topic,finding,why_it_matters,suggested_action,source_label,source_url,confidence)
      values ($1,$2,'quality','high','Missing dimensions','Stair headroom is not dimensioned.','Headroom needs checking.','Add the dimension and check it.','Drawing quality',null,'high')`, [checkId, fileId]);

    // Staff can read files, checks and findings and can add an annotation, but cannot sign off or resolve.
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_drawing_files where id=$1', [fileId])).rows.length, 1);
    assert.equal((await db.query('select id from studio_drawing_checks where id=$1', [checkId])).rows.length, 1);
    assert.equal((await db.query('select id from studio_drawing_findings where check_id=$1', [checkId])).rows.length, 1);
    const staffMark = (await db.query<{ id: string }>(
      `insert into studio_drawing_annotations (drawing_file_id,x,y,kind,text) values ($1,500,500,'question','Check this corner') returning id`, [fileId])).rows[0];
    assert.ok(staffMark.id);
    assert.equal(await sql(`studio_drawing_sign_off($1,$2)`, [checkId, 'Override because the client asked']), null);
    const findingId = (await db.query<{ id: string }>('select id from studio_drawing_findings where check_id=$1', [checkId])).rows[0].id;
    assert.equal(await sql(`studio_drawing_resolve_finding($1,$2)`, [findingId, 'Checked']), false);
    await db.exec('reset role');
    const afterStaff = (await db.query<{ status: string; check_status: string }>(
      'select c.status, f.check_status from studio_drawing_checks c join studio_drawing_files f on f.id=c.drawing_file_id where c.id=$1', [checkId])).rows[0];
    assert.deepEqual(afterStaff, { status: 'complete', check_status: 'unchecked' });

    // Owner cannot sign off a high open finding without a reason, nor with a tiny reason.
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql(`studio_drawing_sign_off($1,$2)`, [checkId, null]), null);
    assert.equal(await sql(`studio_drawing_sign_off($1,$2)`, [checkId, 'x']), null);
    const override = await sql<{ status: string; override: boolean }>(`studio_drawing_sign_off($1,$2)`, [checkId, 'Owner checked the stair condition on site and accepted the risk.']);
    assert.deepEqual(override, { id: checkId, status: 'signed-off', override: true });
    await db.exec('reset role');
    const signed = (await db.query<{
      status: string; signed_off_by: string; override_by: string; override_reason: string; override_at: string | null; check_status: string;
    }>('select c.status,c.signed_off_by,c.override_by,c.override_reason,c.override_at,f.check_status from studio_drawing_checks c join studio_drawing_files f on f.id=c.drawing_file_id where c.id=$1', [checkId])).rows[0];
    assert.equal(signed.status, 'signed-off');
    assert.equal(signed.signed_off_by, ids.owner);
    assert.equal(signed.override_by, ids.owner);
    assert.match(signed.override_reason, /accepted the risk/);
    assert.ok(signed.override_at);
    assert.equal(signed.check_status, 'signed-off');
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql(`studio_drawing_sign_off($1,$2)`, [checkId, 'Second attempt']), null, 'a signed-off check cannot be signed off again');

    // A resolved high finding allows clean sign-off with no override.
    await db.query(`insert into studio_drawing_checks (id,drawing_file_id,status,summary) values ($1,$2,'complete','Resolved check.')`, [checkTwo, fileId]);
    await db.query(`insert into studio_drawing_findings (check_id,drawing_file_id,category,severity,topic,finding,why_it_matters,suggested_action,source_label,source_url,confidence)
      values ($1,$2,'quality','high','Missing scale','No scale bar.','Dimensions cannot be checked.','Add a scale bar.','Drawing quality',null,'high')`, [checkTwo, fileId]);
    const secondFinding = (await db.query<{ id: string }>('select id from studio_drawing_findings where check_id=$1', [checkTwo])).rows[0].id;
    assert.equal(await sql(`studio_drawing_resolve_finding($1,$2)`, [secondFinding, 'Scale bar added and checked.']), true);
    const clean = await sql<{ status: string; override: boolean }>(`studio_drawing_sign_off($1,$2)`, [checkTwo, null]);
    assert.deepEqual(clean, { id: checkTwo, status: 'signed-off', override: false });
    await db.exec('reset role');
    const resolved = (await db.query<{ status: string; resolution_note: string; resolved_by: string; resolved_at: string | null }>(
      'select status,resolution_note,resolved_by,resolved_at from studio_drawing_findings where id=$1', [secondFinding])).rows[0];
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.resolution_note, 'Scale bar added and checked.');
    assert.equal(resolved.resolved_by, ids.owner);
    assert.ok(resolved.resolved_at);

    // Annotation bounds and roles are enforced. Staff cannot edit the owner's mark.
    await asUser(ids.owner, 'aal2');
    await assert.rejects(
      db.query(`insert into studio_drawing_annotations (drawing_file_id,x,y,kind,text) values ($1,1001,0,'note','Out of bounds')`, [fileId]),
      /check constraint|studio_drawing_annotations_x_check/i);
    await assert.rejects(
      db.query(`insert into studio_drawing_annotations (drawing_file_id,x,y,kind,text) values ($1,10,10,'bad','Bad kind')`, [fileId]),
      /check constraint|studio_drawing_annotations_kind_check/i);
    await db.query(`update studio_drawing_annotations set status='resolved' where id=$1`, [staffMark.id]);
    await asUser(ids.staff, 'aal2');
    const staffUpdate = await db.query(`update studio_drawing_annotations set text='Staff changed' where id=$1 returning id`, [staffMark.id]);
    assert.equal(staffUpdate.rows.length, 0, 'staff cannot edit a mark');
    await asUser(ids.owner, 'aal2');
    const removed = await db.query(`delete from studio_drawing_annotations where id=$1 returning id`, [staffMark.id]);
    assert.equal(removed.rows.length, 1);
  } finally {
    await db.close();
  }
});
