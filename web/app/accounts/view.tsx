'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import {
  accountNotices, accountPermissions, accountRoleLabel, accountsHref, accessEmailCopy,
  clientAccessState, clientAccessStateLabels, detectAccountAnomalies, formatLondonDate,
  formatLondonDateTime, permissionSummary, summariseAccessFailures, urgentAlertCopy,
  type AccessFailureRow, type AccountPanel, type ClientAccessRow, type ClientProjectRow,
  type DirectoryAccountRow, type OwnerAccountRow, type OwnerSecurityEventRow
} from '../../lib/accounts';
import type { ClientLinkPreview } from '../../lib/client-portal';
import { describeSecurityEvent } from '../../lib/security-events';
import {
  addMember, deleteAccount, endMemberSessions, grantClientAccess, parkAccount, revokeClientAccess,
  revokeClientLink, sendAccountEmail, sendClientAccessEmail, sendUrgentAlert, unparkAccount
} from './actions';
import styles from './accounts.module.css';

export interface MemberSessionSummary {
  country: string | null;
  created_at: string;
  last_active_at?: string | null;
}

export interface ClientViewerPreview {
  title: string | null;
  summary: string | null;
  next_step: string | null;
  next_actor: string | null;
  published: boolean;
  milestones: {
    id: string; title: string; start_on: string; end_on: string | null;
    certainty: string; owner_side: string; client_note: string;
  }[];
}

export interface AccountLinkRow {
  project_id: string;
  project_title: string;
  next_step: string;
  expires_at: string;
  active: boolean;
  preview: ClientLinkPreview | null;
  previewTruncated?: boolean;
}

export interface MemberSecurityDetail {
  accountId: string;
  sessions: MemberSessionSummary[] | null;
  passkeyCount: number | null;
  unavailable: boolean;
}

export interface AccountsTruncation {
  links: boolean;
  events: boolean;
  failures: boolean;
  sessions: boolean;
}

export interface AccountsViewProps {
  owner: boolean;
  currentUserId: string;
  notice: string | null;
  unavailable: string[];
  panel: AccountPanel | null;
  accountId: string | null;
  projectId: string | null;
  outboundReady: boolean;
  minDate: string;
  defaultExpiry: string;
  directory: DirectoryAccountRow[];
  accounts: OwnerAccountRow[] | null;
  clientAccess: ClientAccessRow[] | null;
  clientProjects: ClientProjectRow[] | null;
  clientLinks: AccountLinkRow[] | null;
  viewers: Record<string, ClientViewerPreview | null> | null;
  events: OwnerSecurityEventRow[] | null;
  failures: AccessFailureRow[] | null;
  sessionsByEmail: Record<string, MemberSessionSummary[]> | null;
  memberDetail: MemberSecurityDetail | null;
  emailRequestId: string | null;
  truncation: AccountsTruncation;
  emailByHash: Record<string, string>;
  emailHashByName: Record<string, string>;
}

function SubmitButton({ children, className = 'button', pendingLabel = 'Working…' }: {
  children: ReactNode; className?: string; pendingLabel?: string;
}) {
  const { pending } = useFormStatus();
  return <button className={className} type="submit" disabled={pending}>{pending ? pendingLabel : children}</button>;
}

function Dialog({ title, eyebrow, onClose, children }: {
  title: string; eyebrow?: string; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!node.open) node.showModal();
    heading.current?.focus();
    return () => {
      if (node.open) node.close();
      previous?.focus?.();
    };
  }, []);
  return <dialog
    ref={ref}
    className={styles.dialog}
    aria-label={title}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === ref.current) onClose(); }}
  >
    <header className={styles.dialogHead}>
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
      </div>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </header>
    <div className={styles.dialogBody}>{children}</div>
  </dialog>;
}

function EmailComposer({ email, role, client, project, kind, resend, outboundReady, requestId, onClose }: {
  email: string; role: string; client?: boolean; project?: string | null;
  kind: 'access' | 'urgent'; resend?: boolean; outboundReady: boolean; requestId: string; onClose: () => void;
}) {
  const defaults = client
    ? accessEmailCopy({ email, client: true })
    : kind === 'urgent'
      ? urgentAlertCopy({ email })
      : accessEmailCopy({ email, role, resend });
  const [subject, setSubject] = useState(defaults.subject);
  const [body, setBody] = useState(defaults.body);
  const action = client ? sendClientAccessEmail : kind === 'urgent' ? sendUrgentAlert : sendAccountEmail;
  return <form action={action} className={styles.form}>
    <input type="hidden" name="request" value={requestId} />
    {project && <input type="hidden" name="project" value={project} />}
    <p className={styles.metaLine}><strong>To:</strong> {email}</p>
    <label>Subject
      <input name="subject" value={subject} onChange={(event) => setSubject(event.target.value)} required maxLength={160} />
    </label>
    <label>Message
      <textarea name="body" rows={9} value={body} onChange={(event) => setBody(event.target.value)} required maxLength={8000} />
    </label>
    <div className={styles.preview} aria-live="polite">
      <p className="eyebrow">Exact email preview</p>
      <p className={styles.previewSubject}><strong>{subject || '(no subject)'}</strong></p>
      <pre className={styles.pre}>{body}</pre>
    </div>
    {!outboundReady && <p className="notice">Outbound email is not configured. The email is still queued and will wait until sending is configured.</p>}
    <p className={styles.hint}>Queueing creates one review task and one approved email row with your approval. Nothing is sent directly. The worker sends the exact message shown above.</p>
    <div className={styles.actions}>
      <SubmitButton pendingLabel="Queueing…">Queue email</SubmitButton>
      <button className="button secondary" type="button" onClick={onClose}>Cancel</button>
    </div>
  </form>;
}

export function AccountsView(props: AccountsViewProps) {
  const {
    owner, currentUserId, notice, unavailable, panel, accountId, projectId, outboundReady,
    minDate, defaultExpiry, directory, accounts, clientAccess, clientProjects, clientLinks,
    viewers, events, failures, sessionsByEmail, memberDetail, emailRequestId, truncation,
    emailByHash, emailHashByName
  } = props;
  const router = useRouter();
  const [query, setQuery] = useState('');
  const noticeInfo = notice ? accountNotices[notice] : undefined;
  const closePanel = () => router.push('/accounts', { scroll: false });
  const unavailableLabels: Record<string, string> = {
    directory: 'member directory', accounts: 'member accounts', 'client-access': 'client access',
    'client-projects': 'projects', 'security-events': 'account activity', failures: 'failed access attempts',
    'client-links': 'client links', 'client-link-previews': 'client link previews',
    'member-details': 'sessions and passkeys', 'member-sessions': 'session locations',
    'client-viewer-preview': 'client view preview'
  };

  const failureData = useMemo(() => {
    if (!failures) return null;
    const list = summariseAccessFailures(failures, emailByHash, { days: 14 });
    const byEmail = new Map<string, (typeof list)[number]>();
    for (const item of list) if (item.email) byEmail.set(item.email.toLowerCase(), item);
    return { list, byEmail };
  }, [failures, emailByHash]);

  const anomalies = useMemo(() => {
    if (!owner || !accounts || !failures || !events || !sessionsByEmail || unavailable.includes('member-sessions')) return null;
    return detectAccountAnomalies({
      members: accounts.map((account) => ({
        email: account.email, enabled: account.enabled, parked_at: account.parked_at, hash: emailHashByName[account.email]
      })),
      failures, events, sessionsByEmail
    });
  }, [owner, accounts, failures, events, sessionsByEmail, unavailable, emailHashByName]);

  const q = query.trim().toLowerCase();
  const memberList = accounts ?? directory;
  const visibleMembers = memberList.filter((account) => !q
    || `${account.email} ${accountRoleLabel(account.role)} ${account.enabled ? 'active' : 'parked'}`.toLowerCase().includes(q));
  const clientRows = (clientAccess ?? []).filter((row) => !q
    || `${row.email} ${row.display_name} ${row.project_title} ${clientAccessStateLabels[clientAccessState(row)]}`.toLowerCase().includes(q));
  const clientGroups = useMemo(() => {
    const groups = new Map<string, { title: string; rows: ClientAccessRow[] }>();
    for (const row of clientRows) {
      const group = groups.get(row.project_id) ?? { title: row.project_title, rows: [] };
      group.rows.push(row);
      groups.set(row.project_id, group);
    }
    return [...groups.entries()].sort((a, b) => a[1].title.localeCompare(b[1].title));
  }, [clientRows]);
  const visibleLinks = (clientLinks ?? []).filter((row) => !q
    || `${row.project_title} ${row.next_step}`.toLowerCase().includes(q));
  const visibleEvents = (events ?? []).filter((event) => !q
    || `${event.email} ${describeSecurityEvent({ event: event.event, detail: event.detail ?? {} })}`.toLowerCase().includes(q));
  const visibleFailureList = (failureData?.list ?? []).filter((item) => !q
    || `${item.label} ${item.kinds.map((kind) => kind.label).join(' ')}`.toLowerCase().includes(q));

  const activeMembers = memberList.filter((account) => account.enabled).length;
  const parkedMembers = memberList.length - activeMembers;
  const activeClientRows = (clientAccess ?? []).filter((row) => clientAccessState(row) === 'active').length;
  const now = Date.now();
  const failuresSevenDays = failures === null ? null
    : failures.filter((row) => Date.parse(row.created_at) >= now - 7 * 86_400_000).length;
  const securityUnavailable = ['accounts', 'security-events', 'failures', 'member-sessions'].filter((name) => unavailable.includes(name));

  const selectedAccount = accountId ? accounts?.find((row) => row.user_id === accountId) ?? null : null;
  const selectedDirectory = accountId ? directory.find((row) => row.user_id === accountId) ?? null : null;
  const permissionAccount = selectedAccount ?? selectedDirectory;
  const selectedClient = accountId && clientAccess
    ? clientAccess.find((row) => row.user_id === accountId && (!projectId || row.project_id === projectId)) ?? null : null;
  const selectedLink = projectId && clientLinks ? clientLinks.find((row) => row.project_id === projectId) ?? null : null;
  const selectedLinkPreview = selectedLink?.preview ?? null;
  const selectedViewer = projectId && viewers ? viewers[projectId] ?? null : null;
  const publishedProjects = (clientProjects ?? []).filter((project) => project.published);

  const dialogOpen = Boolean(panel) && (owner || panel === 'permissions');

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Account management</p>
        <h1>Accounts<span className="period" aria-hidden="true" /></h1>
        <p>{owner
          ? 'Members, permissions, project access, client links and account security in one place. Every change is recorded.'
          : 'Who works at the studio, what each role can do and where your own security settings are. Management stays with the studio owner.'}</p>
      </div>
      {owner
        ? <Link className="button" href={accountsHref({ panel: 'add' })} scroll={false}>Add a member</Link>
        : <Link className="button secondary" href="/security">Your security</Link>}
    </header>

    {noticeInfo && <p role={noticeInfo.error ? 'alert' : 'status'} className={noticeInfo.error ? 'notice' : 'security-notice'}>{noticeInfo.text}</p>}
    {unavailable.length > 0 && <p role="alert" className="notice">
      Some account data could not be loaded: {[...new Set(unavailable.map((name) => unavailableLabels[name] ?? name))].join(', ')}.
      {unavailable.includes('accounts') || unavailable.includes('directory') ? ' Apply migration 20261230160000_account_management.sql and refresh.' : ' Refresh to try again.'}
    </p>}

    <dl className={styles.summaryGrid} aria-label="Account summary">
      <div><dt>Studio members</dt><dd>{memberList.length}</dd><small>{activeMembers} active · {parkedMembers} parked</small></div>
      {owner && <div><dt>Client accounts</dt><dd>{clientAccess === null ? '—' : activeClientRows}</dd><small>{clientAccess === null ? 'Unavailable' : `${(clientAccess ?? []).length} grants in total`}</small></div>}
      {owner && <div><dt>Failed attempts (7 days)</dt><dd>{failuresSevenDays === null ? '—' : failuresSevenDays}</dd><small>{failures === null ? 'Unavailable' : 'Across sign-in and client sign-in'}</small></div>}
      {owner && <div><dt>Anomalies (14 days)</dt><dd>{securityUnavailable.length > 0 ? '—' : anomalies ? anomalies.length : '—'}</dd><small>{securityUnavailable.length > 0 ? 'Unavailable' : anomalies && anomalies.length === 0 ? 'None detected' : anomalies ? 'Needs review' : 'Not loaded'}</small></div>}
      {!owner && <div><dt>Your access</dt><dd>Staff</dd><small>Workspace pages only</small></div>}
      {!owner && <div><dt>Your security</dt><dd><Link className="text-link" href="/security">Open Security</Link></dd><small>Passkeys, sessions and sign-in activity</small></div>}
    </dl>

    <div className={styles.toolbar}>
      <label className={styles.search}>Search accounts
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          placeholder="Email, role, client or project" maxLength={100} />
      </label>
      {owner && <nav className={styles.jump} aria-label="Account sections">
        <a className="text-link" href="#members">Members</a>
        <a className="text-link" href="#client-access">Client access</a>
        <a className="text-link" href="#client-links">Client links</a>
        <a className="text-link" href="#security">Security and anomalies</a>
        <Link className="text-link" href="/integrations/access">Sessions and passkeys</Link>
      </nav>}
    </div>

    <section className="panel" id="members" aria-labelledby="accounts-members-title">
      <div className={styles.sectionHead}>
        <div>
          <p className="eyebrow">Directory and permissions</p>
          <h2 id="accounts-members-title">Studio members</h2>
          <p>Each member signs in with an email code and an authenticator. Only an owner can add, park or remove accounts.</p>
        </div>
        <span className="status" data-status={memberList.length ? 'done' : 'queued'}>{memberList.length} {memberList.length === 1 ? 'member' : 'members'}</span>
      </div>
      {!owner && <p className={styles.hint}>You are viewing the staff-safe directory. Last sign-in, sessions, failed attempts, anomalies, client access and management controls are visible to the studio owner only.</p>}
      {!owner && directory.length === 0 && unavailable.includes('directory') && <p className="empty">The member directory is unavailable.</p>}
      {memberList.length === 0 && !unavailable.includes('directory') && !unavailable.includes('accounts') && <p className="empty">No studio members are recorded yet.</p>}
      {memberList.length > 0 && visibleMembers.length === 0 && <p className="empty">No member matches “{query}”.</p>}
      <div className={styles.cardList}>
        {visibleMembers.map((account) => {
          const detail = accounts?.find((row) => row.user_id === account.user_id) ?? null;
          const failure = failureData?.byEmail.get(account.email.toLowerCase());
          const memberAnomalies = anomalies?.filter((item) => item.email.toLowerCase() === account.email.toLowerCase()) ?? [];
          const isSelf = account.user_id === currentUserId;
          return <article className={styles.card} id={`account-${account.user_id}`} key={account.user_id}>
            <div className={styles.cardHead}>
              <div>
                <h3>{account.email || 'No email on file'}</h3>
                <p className={styles.badges}>
                  <span className={styles.badge} data-role={account.role}>{accountRoleLabel(account.role)}</span>
                  <span className={styles.badge} data-state={account.enabled ? 'active' : 'parked'}>{account.enabled ? 'Active' : 'Parked'}</span>
                  {isSelf && <span className={styles.badge}>You</span>}
                  {owner && memberAnomalies.length > 0 && <span className={styles.badge} data-state="anomaly">{memberAnomalies.length} {memberAnomalies.length === 1 ? 'anomaly' : 'anomalies'}</span>}
                </p>
              </div>
              <Link className="button secondary" href={accountsHref({ panel: 'permissions', account: account.user_id })} scroll={false}>Permissions</Link>
            </div>
            <p className={styles.summary}>{permissionSummary(account.role)}</p>
            {owner && detail && !detail.enabled && <p className={styles.reason}>
              Parked{detail.parked_at ? ` ${formatLondonDate(detail.parked_at)}` : ''}{detail.park_reason ? `: ${detail.park_reason}` : '. Sign-in is disabled.'}
            </p>}
            {owner && detail && <dl className={styles.facts}>
              <div><dt>Last sign-in</dt><dd>{detail.last_sign_in_at ? formatLondonDateTime(detail.last_sign_in_at) : 'Never recorded'}</dd></div>
              <div><dt>Active sessions</dt><dd>{detail.session_count}{detail.last_active_at ? ` · last active ${formatLondonDateTime(detail.last_active_at)}` : ''}</dd></div>
              <div><dt>Project access</dt><dd>All {detail.project_count} studio {detail.project_count === 1 ? 'project' : 'projects'}</dd></div>
              <div><dt>Failed attempts (14 days)</dt><dd>{failureData === null ? 'Unavailable' : failure ? `${failure.total} · last ${formatLondonDateTime(failure.lastAt)}` : 'None recorded'}</dd></div>
              <div><dt>Client project grants</dt><dd>{detail.client_access_count}</dd></div>
            </dl>}
            {owner && detail && <div className={styles.actions}>
              <Link className="button secondary" href={accountsHref({ panel: 'account-security', account: detail.user_id })} scroll={false}>
                Sessions &amp; passkeys
              </Link>
              <Link className="button" href={accountsHref({ panel: 'email', account: detail.user_id })} scroll={false}>
                {detail.last_sign_in_at ? 'Resend access email' : 'Send access email'}
              </Link>
              <Link className="button secondary" href={accountsHref({ panel: 'alert', account: detail.user_id })} scroll={false}>Urgent alert</Link>
              {detail.enabled && detail.session_count > 0 && <details className={styles.confirm}>
                <summary className="button secondary">End all sessions</summary>
                <form action={endMemberSessions} className={styles.confirmForm}>
                  <input type="hidden" name="account" value={detail.user_id} />
                  <span>End every session for {detail.email || 'this account'} now?</span>
                  <SubmitButton pendingLabel="Ending…">End sessions</SubmitButton>
                </form>
              </details>}
              {detail.enabled
                ? !isSelf && <Link className="button secondary" href={accountsHref({ panel: 'park', account: detail.user_id })} scroll={false}>Park account</Link>
                : <form action={unparkAccount}>
                  <input type="hidden" name="account" value={detail.user_id} />
                  <SubmitButton className="button secondary" pendingLabel="Restoring…">Restore account</SubmitButton>
                </form>}
              {!isSelf && <Link className={`button secondary ${styles.dangerButton}`} href={accountsHref({ panel: 'delete', account: detail.user_id })} scroll={false}>Delete access</Link>}
            </div>}
          </article>;
        })}
      </div>
      <details className={styles.rules}>
        <summary>What each role can do</summary>
        <div className={styles.roleGrid}>
          <div><h3>Owner</h3><ul>{accountPermissions('owner').flatMap((group) => group.items).map((item) => <li key={item}>{item}</li>)}</ul></div>
          <div><h3>Staff</h3><ul>{accountPermissions('staff').flatMap((group) => group.items).map((item) => <li key={item}>{item}</li>)}</ul></div>
        </div>
      </details>
    </section>

    {owner && <>
      <section className="panel" id="client-access" aria-labelledby="accounts-client-title">
        <div className={styles.sectionHead}>
          <div>
            <p className="eyebrow">Named client access</p>
            <h2 id="accounts-client-title">Client accounts and project access</h2>
            <p>Clients sign in at <code>/client/sign-in</code> with their email and see only the published project summary, milestones and shared reviews.</p>
          </div>
          <Link className="button" href={accountsHref({ panel: 'grant' })} scroll={false}>Give client access</Link>
        </div>
        {clientAccess === null && <p role="alert" className="notice">Client access is unavailable. Apply migration 20261230160000_account_management.sql and refresh.</p>}
        {clientAccess !== null && (clientAccess ?? []).length === 0 && <p className="empty">No client accounts have project access yet. Publish a project’s client view, then choose “Give client access”.</p>}
        {clientAccess !== null && clientAccess.length > 0 && clientGroups.length === 0 && <p className="empty">No client access matches “{query}”.</p>}
        {clientGroups.map(([project, group]) => <div className={styles.group} key={project}>
          <div className={styles.groupHead}>
            <h3>{group.title}</h3>
            <Link className="text-link" href={`/projects/${project}/client-viewer`}>Open client viewer settings</Link>
          </div>
          <ul className={styles.rowList}>
            {group.rows.map((row) => {
              const state = clientAccessState(row);
              return <li className={styles.clientRow} key={`${row.project_id}:${row.user_id}`}>
                <div className={styles.rowMain}>
                  <strong>{row.display_name}</strong> <span className="muted">· {row.email}</span>
                  <p className={styles.badges}>
                    <span className={styles.badge} data-state={state === 'active' ? 'active' : 'parked'}>{clientAccessStateLabels[state]}</span>
                    <span className="muted">Expires {formatLondonDate(row.expires_at)} · granted {formatLondonDate(row.granted_at)}</span>
                  </p>
                </div>
                <div className={styles.rowActions}>
                  <Link className="button secondary" href={accountsHref({ panel: 'preview', project: row.project_id, account: row.user_id })} scroll={false}>Preview what they see</Link>
                  {!row.revoked_at && <Link className="button secondary" href={accountsHref({ panel: 'client-email', project: row.project_id, account: row.user_id })} scroll={false}>Queue access email</Link>}
                  {!row.revoked_at && <Link className="button secondary" href={accountsHref({ panel: 'revoke', project: row.project_id, account: row.user_id })} scroll={false}>Revoke</Link>}
                </div>
              </li>;
            })}
          </ul>
        </div>)}
      </section>

      <section className="panel" id="client-links" aria-labelledby="accounts-links-title">
        <div className={styles.sectionHead}>
          <div>
            <p className="eyebrow">Client links</p>
            <h2 id="accounts-links-title">Shared client links</h2>
            <p>Older client links open a read-only page for one project. Only a hash of the link is stored, so the full address is shown once when it is created.</p>
          </div>
          <Link className="text-link" href="/projects">Open projects</Link>
        </div>
        {clientLinks === null && <p role="alert" className="notice">Client links or their previews could not be loaded. Refresh to try again.</p>}
        {clientLinks !== null && clientLinks.length === 0 && <p className="empty">No client links exist yet. Open a project to create one.</p>}
        {clientLinks !== null && clientLinks.length > 0 && visibleLinks.length === 0 && <p className="empty">No client link matches “{query}”.</p>}
        {truncation.links && <p className={styles.hint}>Showing the first {clientLinks?.length ?? 0} client links. More records exist; open Projects to see older links.</p>}
        {visibleLinks.length > 0 && <ul className={styles.rowList}>
          {visibleLinks.map((link) => <li className={styles.clientRow} key={link.project_id}>
            <div className={styles.rowMain}>
              <strong>{link.project_title}</strong>
              <p className={styles.badges}>
                <span className={styles.badge} data-state={link.active ? 'active' : 'parked'}>{link.active ? 'Active' : 'Expired'}</span>
                <span className="muted">{link.active ? 'Expires' : 'Expired'} {formatLondonDateTime(link.expires_at)}</span>
              </p>
              <p className={styles.hint}>Next step shown to the client: {link.next_step}</p>
            </div>
            <div className={styles.rowActions}>
              <Link className="button secondary" href={accountsHref({ panel: 'link-preview', project: link.project_id })} scroll={false}>Preview what they see</Link>
            </div>
          </li>)}
        </ul>}
      </section>

      <section className="panel" id="security" aria-labelledby="accounts-security-title">
        <div className={styles.sectionHead}>
          <div>
            <p className="eyebrow">Account security</p>
            <h2 id="accounts-security-title">Anomalies and account activity</h2>
            <p>Sign-in failures are stored only as a hashed email bucket and hashed network bucket — never as raw addresses, codes or cookies.</p>
          </div>
          <Link className="text-link" href="/security">Your own sessions</Link>
        </div>
        {securityUnavailable.length > 0 && <p role="alert" className="notice">
          Some security data could not be loaded ({securityUnavailable.map((name) => unavailableLabels[name] ?? name).join(', ')}), so this section cannot show an all-clear.
        </p>}
        {truncation.sessions && <p className={styles.hint}>Session locations come from the most recent 500 sessions. More session records exist.</p>}
        {securityUnavailable.length === 0 && anomalies && <>
          <h3>Anomalies in the last 14 days</h3>
          {anomalies.length === 0
            ? <p className="empty">No anomalies detected in the last 14 days.</p>
            : <ul className={styles.anomalyList}>
              {anomalies.map((item) => <li className={styles.anomaly} data-severity={item.severity} key={item.key}>
                <p className={styles.badges}>
                  <span className={styles.badge} data-state={item.severity === 'high' ? 'anomaly' : 'parked'}>{item.severity === 'high' ? 'High' : 'Review'}</span>
                  <span className="muted">{item.email}</span>
                </p>
                <strong>{item.title}</strong>
                <p>{item.detail}</p>
                <small>{item.evidence}</small>
              </li>)}
            </ul>}
          <p className={styles.rulesNote}>Checks: 5 or more failed attempts for one email inside 10 minutes; any failed attempt on a parked account; 3 or more attempts for an unknown email; a revoked session refused; a security setting changed by another account; a session from a new country; 3 or more session sign-outs in 24 hours.</p>
        </>}

        <h3>Failed access attempts (14 days)</h3>
        {failures === null && <p role="alert" className="notice">Failed attempts are unavailable.</p>}
        {failureData && failureData.list.length === 0 && <p className="empty">No failed access attempts are recorded in the last 14 days.</p>}
        {failureData && failureData.list.length > 0 && visibleFailureList.length === 0 && <p className="empty">No failed attempt matches “{query}”.</p>}
        {truncation.failures && <p className={styles.hint}>Showing the most recent 4,000 failed attempts in this window. More records exist.</p>}
        {visibleFailureList.length > 0 && <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Account</th><th>Attempts</th><th>Kinds</th><th>Latest</th></tr></thead>
            <tbody>
              {visibleFailureList.map((item) => <tr key={item.hash}>
                <td>{item.label}</td>
                <td>{item.total}</td>
                <td>{item.kinds.map((kind) => `${kind.label} (${kind.count})`).join(', ')}</td>
                <td>{formatLondonDateTime(item.lastAt)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}

        <h3>Recent account activity</h3>
        {events === null && <p role="alert" className="notice">Account activity is unavailable.</p>}
        {events !== null && visibleEvents.length === 0 && <p className="empty">{events.length === 0 ? 'No account security events are recorded yet.' : `No account activity matches “${query}”.`}</p>}
        {visibleEvents.length > 30 && <p className={styles.hint}>Showing the latest 30 of {visibleEvents.length} events loaded.{truncation.events ? ' More records exist.' : ''}</p>}
        {visibleEvents.length > 0 && visibleEvents.length <= 30 && truncation.events && <p className={styles.hint}>Showing the latest {visibleEvents.length} events. More records exist.</p>}
        {visibleEvents.length > 0 && <ul className={styles.activityList}>
          {visibleEvents.slice(0, 30).map((event) => <li className={styles.activityRow} key={event.id}>
            <strong>{describeSecurityEvent({ event: event.event, detail: event.detail ?? {} })}</strong>
            <span className="muted">{event.email || 'Unknown account'} · {formatLondonDateTime(event.created_at)}</span>
            {typeof event.detail?.reason === 'string' && event.detail.reason !== 'account_management' && <small>Reason: {event.detail.reason.replace(/_/g, ' ')}</small>}
          </li>)}
        </ul>}
      </section>
    </>}

    {dialogOpen && panel === 'add' && owner && <Dialog title="Add a member" eyebrow="Accounts" onClose={closePanel}>
      <form action={addMember} className={styles.form}>
        <label>Email address
          <input name="email" type="email" required maxLength={254} autoComplete="off" placeholder="name@example.com" />
        </label>
        <label>Role
          <select name="role" defaultValue="staff">
            <option value="staff">Staff — workspace access</option>
            <option value="owner">Owner — full access</option>
          </select>
        </label>
        <p className={styles.hint}>Adding a member creates a confirmed sign-in identity without sending any email. The new member can request an email code at the sign-in page, or you can queue an access email from their card.</p>
        <div className={styles.actions}>
          <SubmitButton pendingLabel="Adding…">Add member</SubmitButton>
          <button className="button secondary" type="button" onClick={closePanel}>Cancel</button>
        </div>
      </form>
    </Dialog>}

    {dialogOpen && panel === 'permissions' && permissionAccount && <Dialog title={`Permissions — ${permissionAccount.email || 'Account'}`} eyebrow={accountRoleLabel(permissionAccount.role)} onClose={closePanel}>
      <p>{permissionSummary(permissionAccount.role)}</p>
      {accountPermissions(permissionAccount.role).map((group) => <section className={styles.permissionGroup} key={group.title}>
        <h3>{group.title}</h3>
        <ul>{group.items.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>)}
      <p className={styles.hint}>Permissions come from the role. Owners approve and queue email, see Finance and manage accounts; staff work on projects and tasks without the ledger or owner settings.</p>
      <div className={styles.actions}><button className="button secondary" type="button" onClick={closePanel}>Close</button></div>
    </Dialog>}

    {dialogOpen && panel === 'email' && owner && selectedAccount && <Dialog title={selectedAccount.last_sign_in_at ? 'Resend access email' : 'Send access email'} eyebrow="Exact approval" onClose={closePanel}>
      {emailRequestId
        ? <EmailComposer email={selectedAccount.email} role={selectedAccount.role} kind="access" requestId={emailRequestId}
            resend={Boolean(selectedAccount.last_sign_in_at)} outboundReady={outboundReady} onClose={closePanel} />
        : <p role="alert" className="notice">The email form could not be prepared. Close this dialog and open it again.</p>}
    </Dialog>}

    {dialogOpen && panel === 'alert' && owner && selectedAccount && <Dialog title="Send urgent alert" eyebrow="Exact approval" onClose={closePanel}>
      {emailRequestId
        ? <EmailComposer email={selectedAccount.email} role={selectedAccount.role} kind="urgent" requestId={emailRequestId}
            outboundReady={outboundReady} onClose={closePanel} />
        : <p role="alert" className="notice">The email form could not be prepared. Close this dialog and open it again.</p>}
    </Dialog>}

    {dialogOpen && panel === 'client-email' && owner && selectedClient && <Dialog title="Queue client access email" eyebrow="Exact approval" onClose={closePanel}>
      {emailRequestId
        ? <EmailComposer email={selectedClient.email} role="client" client project={selectedClient.project_id}
            kind="access" requestId={emailRequestId} outboundReady={outboundReady} onClose={closePanel} />
        : <p role="alert" className="notice">The email form could not be prepared. Close this dialog and open it again.</p>}
    </Dialog>}

    {dialogOpen && panel === 'account-security' && owner && selectedAccount && memberDetail && memberDetail.accountId === selectedAccount.user_id
      && <Dialog title={`Sessions and passkeys — ${selectedAccount.email || 'account'}`} eyebrow="Account security" onClose={closePanel}>
        <dl className={styles.facts}>
          <div><dt>Last sign-in</dt><dd>{selectedAccount.last_sign_in_at ? formatLondonDateTime(selectedAccount.last_sign_in_at) : 'Never recorded'}</dd></div>
          <div><dt>Active sessions</dt><dd>{selectedAccount.session_count}{selectedAccount.last_active_at ? ` · last active ${formatLondonDateTime(selectedAccount.last_active_at)}` : ''}</dd></div>
          <div><dt>Passkeys</dt><dd>{memberDetail.passkeyCount === null ? 'Unavailable' : memberDetail.passkeyCount}</dd></div>
          <div><dt>Failed attempts (14 days)</dt><dd>{failureData === null ? 'Unavailable' : failureData.byEmail.get(selectedAccount.email.toLowerCase())?.total ?? 'None recorded'}</dd></div>
          <div><dt>Client project grants</dt><dd>{selectedAccount.client_access_count}</dd></div>
        </dl>
        <h3>Active sessions</h3>
        {memberDetail.sessions === null
          ? <p role="alert" className="notice">Sessions could not be loaded. Refresh and try again.</p>
          : memberDetail.sessions.length === 0
            ? <p className="empty">No active sessions are recorded for this account.</p>
            : <ul className={styles.rowList}>
              {memberDetail.sessions.map((session, index) => <li className={styles.clientRow} key={`${session.created_at}-${index}`}>
                <div className={styles.rowMain}>
                  <strong>{session.country || 'Location unknown'}</strong>
                  <p className="muted">Started {formatLondonDateTime(session.created_at)}{session.last_active_at ? ` · last active ${formatLondonDateTime(session.last_active_at)}` : ''}</p>
                </div>
              </li>)}
            </ul>}
        {memberDetail.passkeyCount === null && <p role="alert" className="notice">Passkeys could not be loaded from the Auth service. Refresh and try again.</p>}
        <p className={styles.hint}>Session countries come from the network and can be approximate. Failed attempts never store raw emails or codes.</p>
        <div className={styles.actions}><button className="button secondary" type="button" onClick={closePanel}>Close</button></div>
      </Dialog>}

    {dialogOpen && panel === 'park' && owner && selectedAccount && <Dialog title={`Park ${selectedAccount.email || 'account'}`} eyebrow="Suspend access" onClose={closePanel}>
      <form action={parkAccount} className={styles.form}>
        <input type="hidden" name="account" value={selectedAccount.user_id} />
        <p>Parking disables sign-in at once, ends every session and removes any client project grants for this account. The member row, permissions and history stay, and you can restore the account later (client grants would need to be granted again).</p>
        <label>Reason (shown to owners only)
          <textarea name="reason" rows={3} required minLength={3} maxLength={300} placeholder="For example: left the studio, access under review" />
        </label>
        <div className={styles.actions}>
          <SubmitButton pendingLabel="Parking…">Park account</SubmitButton>
          <button className="button secondary" type="button" onClick={closePanel}>Cancel</button>
        </div>
      </form>
    </Dialog>}

    {dialogOpen && panel === 'delete' && owner && selectedAccount && <Dialog title={`Delete access for ${selectedAccount.email || 'account'}`} eyebrow="This cannot be undone" onClose={closePanel}>
      <form action={deleteAccount} className={styles.form}>
        <input type="hidden" name="account" value={selectedAccount.user_id} />
        <p>This removes:</p>
        <ul>
          <li>the studio membership and every role or permission,</li>
          <li>all named client project grants for this account,</li>
          <li>every active session and saved passkey.</li>
        </ul>
        <p>The sign-in identity is deleted too. If audit records refer to it, the identity is kept without any access and the page will say so.</p>
        <label>Type the account email to confirm
          <input name="confirm" required autoComplete="off" placeholder={selectedAccount.email} />
        </label>
        <div className={styles.actions}>
          <SubmitButton className={`button ${styles.dangerButton}`} pendingLabel="Deleting…">Delete access completely</SubmitButton>
          <button className="button secondary" type="button" onClick={closePanel}>Cancel</button>
        </div>
      </form>
    </Dialog>}

    {dialogOpen && panel === 'grant' && owner && <Dialog title="Give client access" eyebrow="Named client account" onClose={closePanel}>
      {clientProjects === null
        ? <>
          <p role="alert" className="notice">The project list could not be loaded, so client access cannot be granted right now. Refresh and try again.</p>
          <div className={styles.actions}><button className="button secondary" type="button" onClick={closePanel}>Close</button></div>
        </>
        : <form action={grantClientAccess} className={styles.form}>
          <label>Project
            <select name="project" required defaultValue="">
              <option value="" disabled>Choose a published project</option>
              {clientProjects.map((project) => <option key={project.project_id} value={project.project_id} disabled={!project.published}>
                {project.title}{project.published ? '' : ' (publish the client viewer first)'}
              </option>)}
            </select>
          </label>
          {publishedProjects.length === 0 && <p className="notice">
            No project has a published client-facing summary yet. Open a project’s client viewer and save a published summary first.
          </p>}
          <label>Client name
            <input name="name" required maxLength={120} placeholder="Client name" />
          </label>
          <label>Client email
            <input name="email" type="email" required maxLength={254} autoComplete="off" placeholder="client@example.com" />
          </label>
          <label>Access expiry
            <input name="expires" type="date" required min={minDate} defaultValue={defaultExpiry} />
          </label>
          <p className={styles.hint}>The Desk creates a verified client sign-in account if needed after checking the project is published. No email is sent. The client signs in at <code>/client/sign-in</code> with this email, or you can queue an access email after granting.</p>
          <div className={styles.actions}>
            <SubmitButton pendingLabel="Granting…">Grant project access</SubmitButton>
            <button className="button secondary" type="button" onClick={closePanel}>Cancel</button>
          </div>
        </form>}
    </Dialog>}

    {dialogOpen && panel === 'revoke' && owner && selectedClient && <Dialog title="Revoke client access" eyebrow={selectedClient.project_title} onClose={closePanel}>
      <form action={revokeClientAccess} className={styles.form}>
        <input type="hidden" name="project" value={selectedClient.project_id} />
        <input type="hidden" name="account" value={selectedClient.user_id} />
        <p>Revoke access for <strong>{selectedClient.display_name}</strong> ({selectedClient.email}) to <strong>{selectedClient.project_title}</strong>? Their sign-in stays for any other projects they can see.</p>
        <div className={styles.actions}>
          <SubmitButton className={`button ${styles.dangerButton}`} pendingLabel="Revoking…">Revoke access</SubmitButton>
          <button className="button secondary" type="button" onClick={closePanel}>Cancel</button>
        </div>
      </form>
    </Dialog>}

    {dialogOpen && panel === 'preview' && owner && projectId && <Dialog title="Exactly what the client sees" eyebrow="Named client view" onClose={closePanel}>
      {viewers === null && <p role="alert" className="notice">The client view could not be loaded. Refresh to try again.</p>}
      {viewers !== null && !selectedViewer && <p className="empty">The client view for this project could not be read.</p>}
      {selectedViewer && <>
        <p className={styles.hint}>Clients sign in at <code>/client/sign-in</code>, then open <code>/client/projects/{projectId}</code>. Only the published fields below are shown.</p>
        {!selectedViewer.published && <p className="notice">This client view is not published yet, so clients cannot open it.</p>}
        {selectedViewer.published && <>
          <h3>{selectedViewer.title || 'Untitled project view'}</h3>
          {selectedViewer.summary && <p>{selectedViewer.summary}</p>}
          {selectedViewer.next_step && <p><strong>Next step:</strong> {selectedViewer.next_step}
            {selectedViewer.next_actor ? ` · ${selectedViewer.next_actor === 'client' ? 'Client acts next' : selectedViewer.next_actor === 'studio' ? 'Studio acts next' : 'No action needed'}` : ''}</p>}
          <h4>Milestones</h4>
          {selectedViewer.milestones.length === 0 ? <p className="empty">No client milestones are published.</p>
            : <ul>{selectedViewer.milestones.map((item) => <li key={item.id}>
              <strong>{item.title}</strong> · {formatLondonDate(item.start_on)}{item.end_on ? ` to ${formatLondonDate(item.end_on)}` : ''} · {item.certainty}{item.client_note ? ` · ${item.client_note}` : ''}
            </li>)}</ul>}
        </>}
      </>}
      <div className={styles.actions}>
        <Link className="button secondary" href={`/projects/${projectId}/client-viewer`}>Open client viewer settings</Link>
        <button className="button secondary" type="button" onClick={closePanel}>Close</button>
      </div>
    </Dialog>}

    {dialogOpen && panel === 'link-preview' && owner && projectId && <Dialog title="Exactly what the client sees" eyebrow="Shared client link" onClose={closePanel}>
      {clientLinks === null && <p role="alert" className="notice">Client links could not be loaded. Refresh to try again.</p>}
      {clientLinks !== null && !selectedLink && <p className="empty">{truncation.links
        ? 'This link is outside the first 40 listed links. Open Projects to preview it.'
        : 'That client link no longer exists. It may have been revoked.'}</p>}
      {selectedLink && !selectedLinkPreview && <p role="alert" className="notice">The client link preview could not be loaded. Refresh to try again.</p>}
      {selectedLink && selectedLinkPreview && <>
        <p className={styles.badges}>
          <span className={styles.badge} data-state={selectedLink.active ? 'active' : 'parked'}>{selectedLink.active ? 'Active' : 'Expired'}</span>
          <span className="muted">{selectedLink.active ? 'Expires' : 'Expired'} {formatLondonDateTime(selectedLink.expires_at)}</span>
        </p>
        <p className={styles.hint}>The full link address is shown only once when it is created; only its hash is stored. This preview uses the same client-designated fields as the live page.</p>
        {selectedLink.previewTruncated && <p className="notice">This preview shows the first 200 updates and 300 decisions. More records exist.</p>}
        <h3>{selectedLinkPreview.title}</h3>
        <p><strong>Stage:</strong> {selectedLinkPreview.stage} · {selectedLinkPreview.progress}% complete</p>
        {selectedLinkPreview.nextStep && <p><strong>Next step:</strong> {selectedLinkPreview.nextStep}</p>}
        <p><strong>Payment:</strong> {selectedLinkPreview.payment} · <strong>Sign-off:</strong> {selectedLinkPreview.signoff}</p>
        <h4>Updates ({selectedLinkPreview.updates.length})</h4>
        {selectedLinkPreview.updates.length === 0 ? <p className="empty">No client-visible updates are published.</p>
          : <ul>{selectedLinkPreview.updates.map((update, index) => <li key={`${update.title}-${index}`}>
            <strong>{update.title}</strong> <span className="muted">{update.date}</span>
            <p>{update.note}</p>
          </li>)}</ul>}
        <h4>Open decisions ({selectedLinkPreview.decisions.length})</h4>
        {selectedLinkPreview.decisions.length === 0 ? <p className="empty">No client-visible decisions are open.</p>
          : <ul>{selectedLinkPreview.decisions.map((decision, index) => <li key={`${decision.title}-${index}`}>
            <strong>{decision.title}</strong>{decision.neededBy ? ` · needed by ${decision.neededBy}` : ''}
            <p>{decision.detail}</p>
          </li>)}</ul>}
        <details className={styles.confirm}>
          <summary className="button secondary">Revoke this client link</summary>
          <form action={revokeClientLink} className={styles.confirmForm}>
            <input type="hidden" name="project" value={selectedLink.project_id} />
            <span>Revoking stops the old URL working at once.</span>
            <button className={`button ${styles.dangerButton}`} type="submit">Revoke client link</button>
          </form>
        </details>
      </>}
      <div className={styles.actions}>
        <button className="button secondary" type="button" onClick={closePanel}>Close</button>
      </div>
    </Dialog>}
  </>;
}
