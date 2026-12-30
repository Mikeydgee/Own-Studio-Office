import { randomUUID } from 'node:crypto';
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
  AccountsView, type AccountLinkRow, type ClientViewerPreview, type MemberSessionSummary,
  type MemberSecurityDetail
} from './view';

export const dynamic = 'force-dynamic';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_LIMIT = 40;
const UPDATE_LIMIT = 200;
const DECISION_LIMIT = 300;
const EVENT_LIMIT = 100;
const FAILURE_LIMIT = 4000;
const SESSION_SUMMARY_LIMIT = 500;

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
interface SessionSummaryRow {
  user_id: string; session_id: string; country: string | null;
  created_at: string; last_active_at: string | null;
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
        sessionsByEmail={null} memberDetail={null} emailRequestId={null}
        truncation={{ links: false, events: false, failures: false, sessions: false }}
        emailByHash={{}} emailHashByName={{}} />
    </Shell>;
  }

  // Base load: one parallel wave of bounded owner reads. Per-member sessions,
  // passkeys, link previews and viewer previews are loaded only for the open
  // panel instead of fanning out over every member and project.
  const [accountsRes, clientAccessRes, clientProjectsRes, eventsRes, failuresRes, linksRes, sessionSummaryRes] = await Promise.all([
    db.rpc('studio_owner_account_list'),
    db.rpc('studio_owner_client_access'),
    db.rpc('studio_owner_client_projects'),
    db.rpc('studio_owner_security_events', { p_limit: EVENT_LIMIT + 1 }),
    db.rpc('studio_owner_access_failures', { p_days: 14 }),
    db.from('studio_client_links').select('project_id,next_step,expires_at').order('expires_at').limit(LINK_LIMIT + 1),
    db.rpc('studio_owner_member_session_summary', { p_limit: SESSION_SUMMARY_LIMIT + 1 })
  ]);

  const unavailable: string[] = [];
  if (accountsRes.error) unavailable.push('accounts');
  if (clientAccessRes.error) unavailable.push('client-access');
  if (clientProjectsRes.error) unavailable.push('client-projects');
  if (eventsRes.error) unavailable.push('security-events');
  if (failuresRes.error) unavailable.push('failures');
  if (linksRes.error) unavailable.push('client-links');
  if (sessionSummaryRes.error) unavailable.push('member-sessions');

  const accounts = accountsRes.error ? null : (accountsRes.data ?? []) as OwnerAccountRow[];
  const clientAccess = clientAccessRes.error ? null : (clientAccessRes.data ?? []) as ClientAccessRow[];
  const clientProjects = clientProjectsRes.error ? null : (clientProjectsRes.data ?? []) as ClientProjectRow[];

  const rawEvents = eventsRes.error ? [] : (eventsRes.data ?? []) as OwnerSecurityEventRow[];
  const eventsTruncated = rawEvents.length > EVENT_LIMIT;
  const events = eventsRes.error ? null : rawEvents.slice(0, EVENT_LIMIT);

  const rawFailures = failuresRes.error ? [] : (failuresRes.data ?? []) as AccessFailureRow[];
  const failuresTruncated = rawFailures.length > FAILURE_LIMIT;
  const failures = failuresRes.error ? null : rawFailures.slice(0, FAILURE_LIMIT);

  const rawLinks = linksRes.error ? [] : (linksRes.data ?? []) as LinkSourceRow[];
  const linksTruncated = rawLinks.length > LINK_LIMIT;
  const linkRows = rawLinks.slice(0, LINK_LIMIT);

  // Email hash maps are needed for failure labels and session-owner mapping.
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

  // Session locations for all members from one bounded read (anomaly rule F).
  let sessionsByEmail: Record<string, MemberSessionSummary[]> | null = null;
  let sessionsTruncated = false;
  if (!sessionSummaryRes.error) {
    const raw = (sessionSummaryRes.data ?? []) as SessionSummaryRow[];
    sessionsTruncated = raw.length > SESSION_SUMMARY_LIMIT;
    const emailByUser = new Map((accounts ?? []).map((account) => [account.user_id, account.email]));
    sessionsByEmail = {};
    for (const row of raw.slice(0, SESSION_SUMMARY_LIMIT)) {
      const memberEmail = emailByUser.get(row.user_id);
      if (!memberEmail) continue;
      const list = sessionsByEmail[memberEmail] ?? [];
      list.push({ country: row.country, created_at: row.created_at, last_active_at: row.last_active_at });
      sessionsByEmail[memberEmail] = list;
    }
  }

  // Base link list shows titles only; the full client-safe preview is built on
  // demand for the one open link-preview panel.
  const linkTitles = new Map<string, string>();
  if (linkRows.length > 0) {
    const { data: titleRows, error: titleError } = await db.from('studio_projects')
      .select('id,title').in('id', linkRows.map((row) => row.project_id));
    if (titleError) unavailable.push('client-link-previews');
    else for (const row of (titleRows ?? []) as { id: string; title: string }[]) linkTitles.set(row.id, row.title);
  }
  let clientLinks: AccountLinkRow[] | null = linksRes.error ? null : linkRows.map((link) => ({
    project_id: link.project_id,
    project_title: linkTitles.get(link.project_id) ?? 'Project',
    next_step: link.next_step,
    expires_at: link.expires_at,
    active: Date.parse(link.expires_at) > Date.now(),
    preview: null,
    previewTruncated: false
  }));

  // On-demand link preview for the open dialog only.
  const selectedLinkSource = panel === 'link-preview' && projectId
    ? linkRows.find((row) => row.project_id === projectId) ?? null : null;
  if (panel === 'link-preview' && projectId && clientLinks && !unavailable.includes('client-link-previews')) {
    if (!selectedLinkSource) {
      clientLinks = clientLinks.filter((row) => row.project_id !== projectId);
      // Keep an explicit not-found marker when the link is outside the listed window.
      if (!linksTruncated) clientLinks = clientLinks;
    } else {
      const [projectRes, updatesRes, decisionsRes, paymentRes] = await Promise.all([
        db.from('studio_projects').select('id,title,current_stage,progress,payment_status,signoff_status')
          .eq('id', projectId).maybeSingle<LinkProjectRow>(),
        db.from('studio_project_updates').select('id,project_id,title,note,image_url,visible,created_at')
          .eq('project_id', projectId).order('created_at', { ascending: false }).limit(UPDATE_LIMIT + 1),
        db.from('studio_project_decisions').select('id,project_id,title,detail,status,client_visible,needed_by')
          .eq('project_id', projectId).limit(DECISION_LIMIT + 1),
        db.rpc('studio_project_client_payment', { p_project: projectId })
      ]);
      if (projectRes.error || updatesRes.error || decisionsRes.error || !projectRes.data) {
        unavailable.push('client-link-previews');
      } else {
        const projectRow = projectRes.data;
        const updateRows = (updatesRes.data ?? []) as UpdateRow[];
        const decisionRows = (decisionsRes.data ?? []) as DecisionRow[];
        const previewTruncated = updateRows.length > UPDATE_LIMIT || decisionRows.length > DECISION_LIMIT;
        const preview: ClientLinkPreview = clientLinkPreview({
          project: {
            title: projectRow.title, current_stage: projectRow.current_stage,
            progress: projectRow.progress, payment_status: projectRow.payment_status,
            signoff_status: projectRow.signoff_status
          },
          stageLabels: stages.map(([label]) => label),
          paymentStatus: paymentRes.error ? null : (paymentRes.data as string | null) ?? 'not_set',
          nextStep: selectedLinkSource.next_step,
          updates: updateRows.slice(0, UPDATE_LIMIT),
          decisions: decisionRows.slice(0, DECISION_LIMIT).map((row) => ({ ...row, detail: row.detail ?? '' }))
        });
        clientLinks = clientLinks.map((row) => row.project_id === projectId
          ? { ...row, project_title: projectRow.title, preview, previewTruncated } : row);
      }
    }
  }

  // Published named client viewer preview: one RPC, only for the open preview.
  let viewers: Record<string, ClientViewerPreview | null> | null = null;
  if (panel === 'preview' && projectId) {
    if (clientProjects) {
      const project = clientProjects.find((row) => row.project_id === projectId);
      if (!project) {
        viewers = {};
      } else if (!project.published) {
        viewers = { [projectId]: {
          title: null, summary: null, next_step: null, next_actor: null, published: false, milestones: []
        } };
      } else {
        const result = await db.rpc('studio_client_viewer_admin', { p_project: projectId });
        if (result.error || !result.data) {
          viewers = null;
          unavailable.push('client-viewer-preview');
        } else {
          const view = result.data as ViewerAdminResult;
          viewers = { [projectId]: {
            title: view.title ?? null, summary: view.summary ?? null, next_step: view.next_step ?? null,
            next_actor: view.next_actor ?? null, published: view.published === true,
            milestones: Array.isArray(view.milestones) ? view.milestones : []
          } };
        }
      }
    }
  } else {
    viewers = {};
  }

  // Per-member sessions and passkey count: only for the open account-security panel.
  let memberDetail: MemberSecurityDetail | null = null;
  if (panel === 'account-security' && accountId && accounts) {
    const account = accounts.find((row) => row.user_id === accountId);
    if (account) {
      const admin = systemClient().auth.admin;
      const [sessions, passkeyResult] = await Promise.all([
        db.rpc('studio_owner_member_sessions', { p_user: accountId }),
        admin.passkey.listPasskeys({ userId: accountId }).catch(() => ({ data: null, error: true }))
      ]);
      const passkeyError = Boolean((passkeyResult as { error?: unknown }).error);
      const rows = sessions.error ? null : ((sessions.data ?? []) as SessionDetailRow[]).map((row) => ({
        country: row.country, created_at: row.created_at, last_active_at: row.last_active_at
      }));
      if (sessions.error) unavailable.push('member-details');
      memberDetail = {
        accountId,
        sessions: rows,
        passkeyCount: passkeyError ? null : ((passkeyResult as { data?: unknown[] | null }).data ?? []).length,
        unavailable: Boolean(sessions.error) || passkeyError
      };
    }
  }

  const directory: DirectoryAccountRow[] = accounts
    ? accounts.map(({ user_id, email: memberEmail, role, enabled }) => ({ user_id, email: memberEmail, role, enabled }))
    : [];

  // One request id per rendered email dialog: a double submit posts the same id
  // and is queued once; opening the dialog again renders a new id.
  const emailRequestId = ['email', 'alert', 'client-email'].includes(panel ?? '') ? randomUUID() : null;

  return <Shell active="accounts" owner email={email}>
    <AccountsView
      owner currentUserId={uid} notice={notice} unavailable={[...new Set(unavailable)]}
      panel={panel} accountId={accountId} projectId={projectId}
      outboundReady={outboundReady} minDate={minDate} defaultExpiry={defaultExpiry}
      directory={directory} accounts={accounts} clientAccess={clientAccess} clientProjects={clientProjects}
      clientLinks={clientLinks} viewers={viewers} events={events} failures={failures}
      sessionsByEmail={sessionsByEmail} memberDetail={memberDetail} emailRequestId={emailRequestId}
      truncation={{ links: linksTruncated, events: eventsTruncated, failures: failuresTruncated, sessions: sessionsTruncated }}
      emailByHash={emailByHash} emailHashByName={emailHashByName} />
  </Shell>;
}
