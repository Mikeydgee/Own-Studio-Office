import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000001';
const another = '10000000-0000-4000-8000-000000000002';
const staff = '10000000-0000-4000-8000-000000000003';
const clientAccount = '10000000-0000-4000-8000-000000000004';
const session = (user: string) => user.replace(/^1/, '5');
const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');
const draft = (extra: Record<string, unknown> = {}) => ({
  clientName: 'Morgan Sample', clientEmail: ' Morgan@example.test ', clientCompany: 'Sample Studio',
  projectTitle: 'North room', projectType: 'Residential', brief: 'Confirm material samples before a decision.',
  ...extra
});

test('Robin intake needs an exact active owner and confirmation, reuses proven email and never starts outside work', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets(id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id),
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet);
      create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant select on auth.sessions to service_role;
    `);
    const directory = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, directory), 'utf8'));
    }
    for (const user of [owner, another, staff, clientAccount]) {
      await db.query('insert into auth.users(id) values ($1)', [user]);
      await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [session(user), user]);
    }
    await db.query("insert into studio_members(user_id,role) values ($1,'owner'),($2,'owner'),($3,'staff')",
      [owner, another, staff]);

    const auth = async (role: 'authenticated' | 'service_role' | 'anon', user = owner, aal = 'aal2') => {
      await db.exec(`set role ${role}`);
      await db.query("select set_config('request.jwt.claims', $1, false)",
        [JSON.stringify({ sub: user, aal, session_id: session(user), role })]);
    };
    const stage = async (n: number, payload = draft(), opts: {
      source?: string; replyOwner?: string; draftOwner?: string; scopedProject?: string; replyState?: string;
    } = {}) => {
      const { source = owner, replyOwner = owner, draftOwner = owner, scopedProject = null, replyState = 'sent' } = opts;
      await auth('service_role');
      await db.query(`insert into studio_chat_messages
        (id,author,body,state,owner_user_id,studio_project_id)
        values ($1,'owner','Synthetic intake request','sent',$2,$3)`, [id(100 + n), source, scopedProject]);
      await db.query(`insert into studio_chat_messages
        (id,author,body,state,owner_user_id,reply_to_owner_id,studio_project_id)
        values ($1,'michael','Synthetic review reply',$2,$3,$4,$5)`,
        [id(n), replyState, replyOwner, id(100 + n), scopedProject]);
      await db.query('insert into studio_robin_intake_drafts(reply_id,owner_id,payload) values ($1,$2,$3)',
        [id(n), draftOwner, JSON.stringify(payload)]);
    };
    const apply = async (n: number, action: string) =>
      (await db.query<{ client_id: string; project_id: string | null }>(
        'select * from public.studio_apply_robin_intake($1,$2)', [id(n), action])).rows;
    const find = async (title: string) =>
      (await db.query<{ matched: boolean; project_id: string | null }>(
        'select * from public.studio_robin_intake_existing_project($1)', [title])).rows;

    await stage(1);
    await auth('authenticated', owner);
    assert.equal((await db.query('select * from studio_clients')).rows.length, 0, 'a model draft creates no business records');
    assert.equal((await db.query('select * from studio_robin_intake_drafts')).rows.length, 1);
    await assert.rejects(apply(1, 'project'), { code: '22023' });
    await assert.rejects(apply(1, 'send'), { code: '22023' });
    await assert.rejects(db.query("insert into studio_clients(display_name) values ('Unapproved client')"), { code: '42501' });
    await assert.rejects(db.query("update studio_robin_intake_drafts set payload='{}'::jsonb"), { code: '42501' });

    await auth('authenticated', another);
    assert.equal((await db.query('select * from studio_robin_intake_drafts')).rows.length, 0);
    assert.deepEqual(await apply(1, 'client'), [], 'another enabled studio owner cannot approve this draft');
    for (const user of [staff, clientAccount]) {
      await auth('authenticated', user);
      await assert.rejects(apply(1, 'client'), { code: '42501' });
      assert.equal((await db.query('select * from studio_clients')).rows.length, 0);
    }
    await auth('authenticated', owner, 'aal1');
    await assert.rejects(apply(1, 'client'), { code: '42501' });
    await assert.rejects(find('north room'), { code: '42501' });
    await auth('anon');
    await assert.rejects(apply(1, 'client'), { code: '42501' });

    await auth('authenticated', owner);
    assert.deepEqual(await find('north room'), [{ matched: false, project_id: null }]);
    const [saved] = await apply(1, 'client');
    assert.ok(saved.client_id);
    assert.equal(saved.project_id, null);
    assert.deepEqual(await apply(1, 'client'), [saved]);
    assert.deepEqual((await db.query('select display_name,email,company from studio_clients')).rows,
      [{ display_name: 'Morgan Sample', email: 'morgan@example.test', company: 'Sample Studio' }]);
    const [completed] = await apply(1, 'project');
    assert.ok(completed.project_id);
    assert.equal(completed.client_id, saved.client_id);
    assert.deepEqual(await apply(1, 'project'), [completed]);
    assert.deepEqual(await apply(1, 'client'), [completed]);
    assert.deepEqual(await find('  nOrTh \t  ROOM '), [{ matched: true, project_id: completed.project_id }]);
    assert.deepEqual((await db.query('select intake_client_id,client_name,client_company,source_brief from studio_projects')).rows,
      [{ intake_client_id: saved.client_id, client_name: 'Morgan Sample', client_company: 'Sample Studio',
        source_brief: 'Confirm material samples before a decision.' }]);

    const legacyListing = await db.query("select * from studio_owner_client_directory('',null)");
    assert.equal(legacyListing.rows.length, 0, 'a canonical client and its project are not duplicated in the legacy directory');

    await auth('service_role');
    await db.query(`insert into studio_chat_messages (id,author,body,state,owner_user_id,reply_to_owner_id)
      values ($1,'michael','Second reply to an applied source','sent',$2,$3)`, [id(20), owner, id(101)]);
    await db.query('insert into studio_robin_intake_drafts(reply_id,owner_id,payload) values ($1,$2,$3)',
      [id(20), owner, JSON.stringify(draft({ clientEmail: null, projectTitle: 'Unrelated-sounding second draft' }))]);
    await auth('authenticated');
    await assert.rejects(apply(20, 'client'), { code: '23505' });

    await stage(2, draft({ clientName: 'Not a rename', clientEmail: 'MORGAN@EXAMPLE.TEST', projectTitle: 'South room' }));
    await stage(3, draft({ clientEmail: null, projectTitle: null, projectType: null }));
    await stage(4, draft({ clientEmail: null, projectTitle: null, projectType: null }));
    await stage(5, draft({ clientEmail: 'someone-else@example.test', projectTitle: 'NORTH   room' }));
    await stage(6, draft({ projectTitle: 'Force other provenance' }), { source: another });
    await stage(7, draft({ projectTitle: 'Unsent scoped draft' }), { replyState: 'thinking' });
    await stage(8, draft({ projectTitle: 'Existing context is not intake' }), { scopedProject: completed.project_id! });
    await auth('authenticated');
    assert.equal((await apply(2, 'client'))[0].client_id, saved.client_id, 'exact normalized email reuses the canonical client');
    assert.notEqual((await apply(3, 'client'))[0].client_id, (await apply(4, 'client'))[0].client_id,
      'same name and company alone never merge');
    await assert.rejects(apply(3, 'project'), { code: '22023' });
    await assert.rejects(apply(5, 'client'), { code: '23505' });
    assert.deepEqual(await apply(6, 'client'), []);
    assert.deepEqual(await apply(7, 'client'), []);
    assert.deepEqual(await apply(8, 'client'), []);
    assert.deepEqual((await db.query('select display_name,company from studio_clients where id=$1', [saved.client_id])).rows,
      [{ display_name: 'Morgan Sample', company: 'Sample Studio' }]);

    await stage(9, draft({ clientEmail: null, projectTitle: 'Sunroom' }));
    await stage(10, draft({ clientEmail: null, projectTitle: ' sunroom ' }));
    await auth('authenticated');
    await apply(9, 'client');
    await apply(10, 'client');
    const simultaneous = await Promise.allSettled([apply(9, 'project'), apply(10, 'project')]);
    assert.equal(simultaneous.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(simultaneous.filter(result => result.status === 'rejected').length, 1);
    assert.equal(await db.query("select * from studio_projects where lower(title)='sunroom'").then(r => r.rows.length), 1);

    await auth('service_role');
    await db.query("insert into studio_projects(title,project_type) values ('North  Room','Residential')");
    assert.deepEqual(await find('north room'), [{ matched: true, project_id: null }], 'ambiguity does not pick a project');
    await assert.rejects(stage(11, draft({ sendEmail: true })), { code: '23514' });
    await assert.rejects(stage(12, draft({ projectType: 'Other' })), { code: '23514' });
    await assert.rejects(stage(13, draft({ clientEmail: ['not a string'] })), { code: '23514' });

    await db.exec('reset role');
    const counters = await db.query(`select (select count(*)::int from studio_outbox) as outbox,
      (select count(*)::int from studio_tasks) as tasks, (select count(*)::int from studio_notifications) as notifications,
      (select count(*)::int from studio_client_memberships) as invites, (select count(*)::int from auth.users) as accounts`);
    assert.deepEqual(counters.rows, [{ outbox: 0, tasks: 0, notifications: 0, invites: 0, accounts: 4 }]);
    await db.query('delete from auth.sessions where id=$1', [session(owner)]);
    await auth('authenticated');
    await assert.rejects(apply(2, 'client'), { code: '42501' });
    assert.deepEqual((await db.query('select id from studio_clients')).rows, []);
  } finally {
    await db.close();
  }
});
