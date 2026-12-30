import { requireMember } from '../../lib/access';
import { emailHash } from '../../lib/access-failures';
import {
  parseAccountPanel, type AccessFailureRow, type ClientAccessRow, type ClientProjectRow,
  type DirectoryAccountRow, type OwnerAccountRow, type OwnerSecurityEventRow
} from '../../lib/accounts';
import { clientLinkPreview, type ClientLinkPreview } from '../../lib/client-portal';
import { outboundConfigured } from '../../lib/config';
import { londonToday } from '../../lib/growth';
import { stages } from '../../lib/project';
import { systemClient } from '../../lib/supabase';
import { Shell } from '../shell';
import {
  AccountsView, type AccountLinkRow, type ClientViewerPreview, type MemberSessionSummary
} from './view';

export const dynamic = 'force-dynamic';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LinkSourceRow { project_id: string; next_step: string; expires_at: string }
interface LinkProjectRow {
  id: string; title: string; current_stage: number; progress: number;
  payment_status: unknown; signoff_status: 'pending' | 'signed' | null;
}
interface UpdateRow {
  id: string; project_id: string; title: string; note: string;
  image_url: string | null; visible: boolean; created_at: string;
}
interface DecisionRow {
  id: string; project_id: string; title: string; detail: string | null;
  status: string; client_visible: boolean; needed_by: string | null;
}
interface SessionDetailRow {
  session_id: string; created_at: string; last_active_at: string | null;
  country: string | null;
}
interface ViewerAdminResult {
  published?: boolean; title?: string | null; summary?: string | null;
  next_step?: string | null; next_actor?: string | null;
  milestones?: ClientViewerPreview['milestones'];
}

export default async function AccountsPage({ searchParams }: {
  searchParams: Promise<{ panel?: string; account?: string; project?: string; notice?: string }>;
}) {
  const { db, owner, uid, email } = await requireMember();
  const query = await searchParams;
  const parsedPanel = parseAccountPanel(query.panel);
  const panel = owner ? parsedPanel : (parsedPanel === 'permissions' ? 'permissions' : null);
  const accountId = typeof query.account === 'string' && uuid.test(query.account) ? query.account : null;
  const projectId = typeof query.project === 'string' && uuid.test(query.project) ? query.project : null;
  const notice = typeof query.notice === 'string' && /^[a-z-]{1,40}$/.test(query.notice) ? query.notice : null;
  const outboundReady = outboundConfigured();
  const today = londonToday();
  const minDate = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const defaultExpiry = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);

  if (!owner) {
    const directoryResult = await db.rpc('studio_account_directory');
    const unavailable = directoryResult.error ? ['directory'] : [];
    const directory = directoryResult.error ? [] : (directoryResult.data ?? []) as DirectoryAccountRow[];
    return <Shell active="accounts" owner={false} email={email}>
      <AccountsView
        owner={false} currentUserId={uid} notice={notice} unavailable={unavailable}
        panel={panel} accountId={accountId} projectId={projectId}
        outboundReady={outboundReady} minDate={minDate} defaultExpiry={defaultExpiry}
        directory={directory} accounts={null} clientAccess={null} clientProjects={null}
        clientLinks={null} viewers={null} events={null} failures={null}
        memberSessions={null} passkeys={null} emailByHash={{}} emailHashByName={{}} />
    </Shell>;
  }

  const [accountsRes, clientAccessRes, clientProjectsRes, eventsRes, failuresRes, linksRes] = await Promise.all([
    db.rpc('studio_owner_account_list'),
    db.rpc('studio_owner_client_access'),
    db.rpc('studio_owner_client_projects'),
    db.rpc('studio_owner_security_events', { p_limit: 100 }),
    db.rpc('studio_owner_access_failures', { p_days: 14 }),
    db.from('studio_client_links').select('project_id,next_step,expires_at').order('expires_at')
  ]);

  const unavailable: string[] = [];
  if (accountsRes.error) unavailable.push('accounts');
  if (clientAccessRes.error) unavailable.push('client-access');
  if (clientProjectsRes.error) unavailable.push('client-projects');
  if (eventsRes.error) unavailable.push('security-events');
  if (failuresRes.error) unavailable.push('failures');
  if (linksRes.error) unavailable.push('client-links');

  const accounts = accountsRes.error ? null : (accountsRes.data ?? []) as OwnerAccountRow[];
  const clientAccess = clientAccessRes.error ? null : (clientAccessRes.data ?? []) as ClientAccessRow[];
  const clientProjects = clientProjectsRes.error ? null : (clientProjectsRes.data ?? []) as ClientProjectRow[];
  const events = eventsRes.error ? null : (eventsRes.data ?? []) as OwnerSecurityEventRow[];
  const failures = failuresRes.error ? null : (failuresRes.data ?? []) as AccessFailureRow[];

  // Per-member sessions and passkey counts for anomalies and detail lines.
  let memberSessions: Record<string, MemberSessionSummary[]> | null = null;
  let passkeys: Record<string, number | null> | null = null;
  if (accounts) {
    memberSessions = {};
    passkeys = {};
    const admin = systemClient().auth.admin;
    await Promise.all(accounts.slice(0, 60).map(async (account) => {
      const [sessions, passkeyResult] = await Promise.all([
        db.rpc('studio_owner_member_sessions', { p_user: account.user_id }),
        admin.passkey.listPasskeys({ userId: account.user_id }).catch(() => ({ data: null, error: true }))
      ]);
      if (sessions.error) {
        if (!unavailable.includes('member-details')) unavailable.push('member-details');
        memberSessions![account.user_id] = [];
      } else {
        const rows = (sessions.data ?? []) as SessionDetailRow[];
        memberSessions![account.user_id] = rows.map((row) => ({
          country: row.country, created_at: row.created_at, last_active_at: row.last_active_at
        }));
      }
      const passkeyError = Boolean((passkeyResult as { error?: unknown }).error);
      passkeys![account.user_id] = passkeyError
        ? null : (((passkeyResult as { data?: unknown[] | null }).data ?? []).length);
    }));
  }

  // Client links and exactly what each legacy link shows.
  let clientLinks: AccountLinkRow[] | null = null;
  const linkRows = linksRes.error ? [] : (linksRes.data ?? []) as LinkSourceRow[];
  if (!linksRes.error) {
    if (linkRows.length === 0) {
      clientLinks = [];
    } else {
      const ids = linkRows.slice(0, 40).map((row) => row.project_id);
      const [linkProjects, linkUpdates, linkDecisions] = await Promise.all([
        db.from('studio_projects').select('id,title,current_stage,progress,payment_status,signoff_status').in('id', ids),
        db.from('studio_project_updates').select('id,project_id,title,note,image_url,visible,created_at')
          .in('project_id', ids).order('created_at', { ascending: false }).limit(200),
        db.from('studio_project_decisions').select('id,project_id,title,detail,status,client_visible,needed_by')
          .in('project_id', ids).limit(300)
      ]);
      if (linkProjects.error || linkUpdates.error || linkDecisions.error) {
        unavailable.push('client-link-previews');
        clientLinks = null;
      } else {
        const projectsById = new Map(((linkProjects.data ?? []) as LinkProjectRow[]).map((row) => [row.id, row]));
        const updates = (linkUpdates.data ?? []) as UpdateRow[];
        const decisions = (linkDecisions.data ?? []) as DecisionRow[];
        const stageLabels = stages.map(([label]) => label);
        const now = Date.now();
        clientLinks = linkRows.flatMap((link) => {
          const project = projectsById.get(link.project_id);
          if (!project) return [];
          const preview: ClientLinkPreview = clientLinkPreview({
            project: {
              title: project.title, current_stage: project.current_stage, progress: project.progress,
              payment_status: project.payment_status, signoff_status: project.signoff_status
            },
            stageLabels,
            nextStep: link.next_step,
            updates: updates.filter((row) => row.project_id === link.project_id),
            decisions: decisions.filter((row) => row.project_id === link.project_id).map((row) => ({
              ...row, detail: row.detail ?? ''
            }))
          });
          return [{
            project_id: link.project_id, project_title: project.title, next_step: link.next_step,
            expires_at: link.expires_at, active: Date.parse(link.expires_at) > now, preview
          }];
        });
      }
    }
  }

  // Published named client viewer summaries for the preview dialogs.
  let viewers: Record<string, ClientViewerPreview | null> | null = null;
  if (clientProjects) {
    viewers = {};
    const published = clientProjects.filter((project) => project.published).slice(0, 50);
    await Promise.all(published.map(async (project) => {
      const result = await db.rpc('studio_client_viewer_admin', { p_project: project.project_id });
      if (result.error || !result.data) { viewers![project.project_id] = null; return; }
      const view = result.data as ViewerAdminResult;
      viewers![project.project_id] = {
        title: view.title ?? null, summary: view.summary ?? null, next_step: view.next_step ?? null,
        next_actor: view.next_actor ?? null, published: view.published === true,
        milestones: Array.isArray(view.milestones) ? view.milestones : []
      };
    }));
  }

  const directory: DirectoryAccountRow[] = accounts
    ? accounts.map(({ user_id, email: memberEmail, role, enabled }) => ({ user_id, email: memberEmail, role, enabled }))
    : [];
  const emailHashByName: Record<string, string> = {};
  const emailByHash: Record<string, string> = {};
  for (const account of accounts ?? []) {
    const hash = emailHash(account.email);
    if (hash) { emailHashByName[account.email] = hash; emailByHash[hash] = account.email; }
  }
  for (const row of clientAccess ?? []) {
    const hash = emailHash(row.email);
    if (hash) emailByHash[hash] = row.email;
  }

  return <Shell active="accounts" owner email={email}>
    <AccountsView
      owner currentUserId={uid} notice={notice} unavailable={unavailable}
      panel={panel} accountId={accountId} projectId={projectId}
      outboundReady={outboundReady} minDate={minDate} defaultExpiry={defaultExpiry}
      directory={directory} accounts={accounts} clientAccess={clientAccess} clientProjects={clientProjects}
      clientLinks={clientLinks} viewers={viewers} events={events} failures={failures}
      memberSessions={memberSessions} passkeys={passkeys} emailByHash={emailByHash} emailHashByName={emailHashByName} />
  </Shell>;
}
