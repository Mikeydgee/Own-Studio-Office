import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { parseRobinClientEmailChange } from '../lib/robin-client-email-change.ts';

const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');
const oldEmail = 'former@example.test';
const newEmail = 'replacement@example.test';
const owner = id(1), staff = id(2), otherOwner = id(3), oldUser = id(4), newUser = id(5), collaborator = id(6);
const session = (user: string) => user.replace(/^2/, '5');
const main = id(20), unpublished = id(21), other = id(22), contact = id(23), client = id(30), contactOnly = id(31), unrelatedClient = id(32);
type Result = { status: string; client_id: string | null; client_name: string | null; old_email: string | null; new_email: string | null;
  projects: { project_id: string; title: string; published: boolean; expires_at: string }[]; applied: boolean;
  legacy_project_links: number; legacy_sourcing_links: number };

test('owner-confirmed email replacement transfers only snapshotted grants and denies old sessions only on the affected projects', async () => {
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

    const as = async (role: 'authenticated' | 'service_role' | 'anon', user = owner, aal = 'aal2', sid = session(user)) => {
      await db.exec(`set role ${role}`);
      await db.query("select set_config('request.jwt.claims', $1, false)",
        [JSON.stringify({ sub: user, aal, role, session_id: sid })]);
    };
    const account = async (user: string, email: string, verified = true) => {
      await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,case when $3 then now() else null end)',
        [user,email,verified]);
      await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [session(user),user]);
    };
    for (const [user, email] of [[owner,'owner@example.test'],[staff,'staff@example.test'],[otherOwner,'second@example.test'],
      [oldUser,oldEmail],[newUser,newEmail],[collaborator,'collaborator@example.test']]) await account(user,email);
    await account(id(7),'unverified@example.test',false);
    await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [id(70),oldUser]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner'),($2,'staff'),($3,'owner')", [owner,staff,otherOwner]);
    await db.query(`insert into studio_clients(id,display_name,email) values
      ($1,'Morgan Sample',$2), ($3,'Contact Only','contact-old@example.test'), ($4,'Separate Client','other@example.test')`,
      [client,oldEmail,contactOnly,unrelatedClient]);
    await db.query(`insert into studio_projects(id,title,project_type,intake_client_id) values
      ($1,'Main project','Residential',$5),($2,'Unpublished','Residential',$5),
      ($3,'Unrelated','Residential',$6),($4,'Contact project without grant','Residential',$7)`,
      [main,unpublished,other,contact,client,unrelatedClient,contactOnly]);
    await db.query(`insert into studio_client_views(project_id,title,published_at) values
      ($1,'Main project',now()),($2,'Unpublished',null),($3,'Unrelated',now())`, [main,unpublished,other]);
    await db.query(`insert into studio_client_links(project_id,token_hash,next_step,expires_at)
      values ($1,repeat('1',64),'Legacy follow up',now()+interval '3 days')`, [main]);
    await db.query(`insert into studio_sourcing_links(project_id,token_hash,expires_at)
      values ($1,repeat('2',64),now()+interval '3 days')`, [main]);
    const grant = (project: string, user: string, email: string, interval = '3 days') =>
      db.query(`insert into studio_client_memberships(project_id,user_id,email,display_name,expires_at)
        values ($1,$2,$3,'Fixture named client',now()+$4::interval)`,[project,user,email,interval]);
    await grant(main,oldUser,oldEmail);
    await grant(unpublished,oldUser,oldEmail);
    await grant(main,collaborator,'collaborator@example.test');
    const chat = async (n: number, actor = owner, project: string | null = null) => {
      await as('service_role');
      await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id,studio_project_id)
        values ($1,'owner','Synthetic request','sent',$2,$3)`, [id(n+100),actor,project]);
      await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id,reply_to_owner_id,studio_project_id)
        values ($1,'michael','Synthetic review','sent',$2,$3,$4)`, [id(n),actor,id(n+100),project]);
    };
    const stage = async (n: number, next: string, record: string | null = client, name: string | null = null, previous: string | null = oldEmail) =>
      (await db.query<Result>('select * from studio_stage_robin_client_email_change($1,$2,$3,$4,$5)', [id(n),record,name,previous,next])).rows[0];
    const apply = async (n: number) =>
      (await db.query<Result>('select * from studio_apply_robin_client_email_change($1)', [id(n)])).rows[0];
    const visible = async (project: string) => (await db.query<{ accessible: boolean }>(
      'select studio_client_viewer($1) is not null as accessible',[project])).rows[0].accessible;

    await chat(40);
    const preview = await stage(40, ' Replacement@Example.Test ');
    assert.equal(preview.status, 'ready');
    assert.equal(parseRobinClientEmailChange(JSON.parse(JSON.stringify(preview)))?.projects.length,2,'real SQL preview reaches the card parser');
    assert.equal(preview.new_email,newEmail);
    assert.equal(preview.old_email,oldEmail);
    assert.equal(preview.applied,false);
    assert.ok(preview.projects.every(project => Number.isFinite(Date.parse(project.expires_at))));
    assert.deepEqual(preview.projects.map(({ expires_at, ...details }) => details),[
      {project_id:main,title:'Main project',published:true},
      {project_id:unpublished,title:'Unpublished',published:false}
    ]);
    assert.equal(preview.legacy_project_links,1);
    assert.equal(preview.legacy_sourcing_links,1);
    await assert.rejects(apply(40), { code:'42501' });
    await as('authenticated',oldUser,'aal1');
    assert.equal(await visible(main),true,'draft does not change access');
    await as('authenticated',newUser,'aal1');
    assert.equal(await visible(main),false);
    await as('authenticated',staff);
    await assert.rejects(apply(40), { code:'42501' });
    await as('authenticated',otherOwner);
    assert.equal((await db.query('select reply_id from studio_robin_client_email_changes')).rows.length,0);
    assert.equal((await apply(40)).status,'invalid');
    await as('authenticated',owner,'aal1');
    await assert.rejects(apply(40), { code:'42501' });
    await as('authenticated');
    await assert.rejects(stage(40,newEmail), { code:'42501' });
    await assert.rejects(db.query('select snapshot from studio_robin_client_email_changes'), { code:'42501' });

    await chat(41);
    assert.equal((await stage(41,'unverified@example.test')).status,'new_email_unverified');
    await chat(42);
    assert.equal((await stage(42,'other@example.test')).status,'email_collision');
    await chat(43,owner,main);
    assert.equal((await stage(43,newEmail)).status,'invalid');
    await chat(44,staff);
    assert.equal((await stage(44,newEmail)).status,'invalid');
    await chat(45);
    assert.equal((await stage(45,'contact-new@example.test',null,'CONTACT only',null)).status,'ready');
    await as('authenticated');
    const changedContact = await apply(45);
    assert.equal(changedContact.status,'applied');
    assert.deepEqual(changedContact.projects,[]);
    await db.exec('reset role');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from auth.sessions where user_id=$1',[oldUser])).rows[0].n,2);

    // Adding the first contact email cannot grant access or overwrite an
    // address filled in between opening a client, previewing and approving.
    const empty = id(33);
    await db.query("insert into studio_clients(id,display_name) values ($1,'New Contact')", [empty]);
    await chat(50);
    assert.equal((await stage(50,'first@example.test',null,null,'[none]')).status,'invalid');
    assert.equal((await stage(50,'first@example.test',client,null,'[none]')).status,'stale');
    assert.equal((await stage(50,'first@example.test',empty,null,oldEmail)).status,'client_missing');
    assert.equal((await stage(50,'other@example.test',empty,null,'[none]')).status,'email_collision');
    const first = await stage(50,'first@example.test',empty,null,'[none]');
    assert.equal(first.status,'ready');
    assert.equal(first.old_email,null);
    assert.deepEqual(first.projects,[]);
    assert.equal(parseRobinClientEmailChange(first)?.oldEmail,null);
    await chat(51);
    assert.equal((await stage(51,'second@example.test',null,'New Contact',null)).status,'ready');
    await as('authenticated',owner,'aal1');
    await assert.rejects(apply(50), { code:'42501' });
    await as('authenticated',staff);
    await assert.rejects(apply(50), { code:'42501' });
    await as('authenticated',otherOwner);
    assert.equal((await apply(50)).status,'invalid');
    await as('authenticated');
    assert.equal((await db.query<{ email: string | null }>('select email from studio_clients where id=$1',[empty])).rows[0].email,null);
    const added = await apply(50);
    assert.equal(added.status,'applied');
    assert.deepEqual(added.projects,[]);
    assert.equal(parseRobinClientEmailChange(JSON.parse(JSON.stringify(added)))?.oldEmail,null);
    assert.deepEqual(await apply(50),added);
    assert.equal((await apply(51)).status,'stale');
    assert.equal((await db.query<{ email: string | null }>('select email from studio_clients where id=$1',[empty])).rows[0].email,'first@example.test');
    await db.exec('reset role');

    await grant(other,oldUser,oldEmail);
    await chat(46);
    assert.equal((await stage(46,newEmail)).status,'ready','unrelated grants do not block a scoped change');
    await db.exec('reset role');
    await db.query('update studio_client_memberships set expires_at=expires_at+interval \'1 hour\' where project_id=$1 and user_id=$2',[main,oldUser]);
    await as('authenticated');
    assert.equal((await apply(40)).status,'stale','changed live grants require an exact fresh preview');
    await db.exec('reset role');
    await grant(main,newUser,newEmail);
    await chat(47);
    assert.equal((await stage(47,newEmail)).status,'email_collision','do not overwrite an existing destination grant');
    await db.exec('reset role');
    await db.query('delete from studio_client_memberships where project_id=$1 and user_id=$2',[main,newUser]);
    await chat(49);
    assert.equal((await stage(49,newEmail)).status,'ready');
    await db.exec('reset role');
    await db.query("update studio_robin_client_email_changes set created_at=now()-interval '25 hours' where reply_id=$1",[id(49)]);
    await as('service_role');
    assert.equal((await stage(49,newEmail)).status,'stale','retries do not refresh a 24-hour proposal in place');
    await as('authenticated');
    assert.equal((await apply(49)).status,'stale','an unapplied review expires after 24 hours');

    await chat(48);
    const finalPreview = await stage(48,newEmail);
    assert.equal(finalPreview.status,'ready');
    await db.exec('reset role');
    const expiry = await db.query<{ expires_at: Date }>('select expires_at from studio_client_memberships where project_id=$1 and user_id=$2',[main,oldUser]);
    await as('authenticated');
    const done = await apply(48);
    assert.equal(done.status,'applied');
    assert.equal(parseRobinClientEmailChange(JSON.parse(JSON.stringify(done)))?.applied,true,'real SQL receipt reaches the card parser');
    assert.deepEqual(done.projects,finalPreview.projects);
    assert.equal(new Date(done.projects[0].expires_at).getTime(),expiry.rows[0].expires_at.getTime());
    assert.deepEqual(await apply(48),done,'repeating the click returns the same receipt');
    await db.exec('reset role');
    await db.query("update studio_robin_client_email_changes set created_at=now()-interval '25 hours' where reply_id=$1",[id(48)]);
    await as('authenticated');
    assert.deepEqual(await apply(48),done,'an applied historical receipt does not expire');
    await as('authenticated',oldUser,'aal1');
    assert.equal(await visible(main),false,'old signed-in session loses exactly the transferred access');
    assert.equal(await visible(other),true,'the same old session keeps unrelated access');
    assert.equal((await db.query<{ active: boolean }>('select studio_auth_session_active() as active')).rows[0].active,true);
    await as('authenticated',newUser,'aal1');
    assert.equal(await visible(main),true);
    assert.equal(await visible(unpublished),false,'does not publish an unpublished project');
    await as('authenticated',collaborator,'aal1');
    assert.equal(await visible(main),true,'other named access is not touched');
    await db.exec('reset role');
    const grants = await db.query('select user_id,expires_at,revoked_at is not null as revoked from studio_client_memberships where project_id=$1 order by user_id',[main]);
    assert.deepEqual(grants.rows.slice(0,2), [
      {user_id:oldUser,expires_at:expiry.rows[0].expires_at,revoked:true},
      {user_id:newUser,expires_at:expiry.rows[0].expires_at,revoked:false}
    ]);
    const effects = await db.query(`select
      (select count(*)::int from auth.sessions where user_id=$1) as former_sessions,
      (select count(*)::int from auth.sessions where user_id=$2) as replacement_sessions,
      (select count(*)::int from studio_client_links) as legacy,(select count(*)::int from studio_sourcing_links) as sourcing,
      (select count(*)::int from studio_outbox) as mail,(select count(*)::int from studio_tasks) as tasks,
      (select count(*)::int from auth.users) as users`,[oldUser,newUser]);
    assert.deepEqual(effects.rows,[{former_sessions:2,replacement_sessions:1,legacy:1,sourcing:1,mail:0,tasks:0,users:7}]);
    await as('authenticated');
    assert.equal((await db.query<{ granted: boolean }>("select studio_client_viewer_grant($1,$2,'Independently approved',now()+interval '2 days') as granted",
      [main,oldEmail])).rows[0].granted,true,'a separately confirmed future owner grant is still permitted');
    await as('authenticated',oldUser,'aal1');
    assert.equal(await visible(main),true);
  } finally {
    await db.close();
  }
});
