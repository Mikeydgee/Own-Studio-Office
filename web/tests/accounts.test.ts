import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  accessEmailCopy, accountPermissions, accountNotices, accountRequestId, accountsHref, clientAccessState,
  detectAccountAnomalies, formatLondonDate, formatLondonDateTime, parseAccountPanel, permissionSummary,
  summariseAccessFailures, urgentAlertCopy, type AccessFailureRow, type OwnerSecurityEventRow
} from '../lib/accounts.ts';
import { clientLinkPreview, portalOutcome, portalPaymentLabel } from '../lib/client-portal.ts';
import { ACCESS_FAILURE_KINDS, emailHash, ipHash } from '../lib/access-failures.ts';
import { describeSecurityEvent, sanitizeSecurityDetail, securityEventLabels } from '../lib/security-events.ts';

const now = new Date('2026-12-30T12:00:00Z');
const iso = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();

test('owner and staff permission summaries match the real access rules', () => {
  const owner = accountPermissions('owner').flatMap((group) => group.items).join(' ').toLowerCase();
  const staff = accountPermissions('staff').flatMap((group) => group.items).join(' ').toLowerCase();
  assert.match(owner, /finance ledger/);
  assert.match(owner, /accounts: add members/);
  assert.match(owner, /approve and queue outbound email/);
  assert.match(staff, /expenses/);
  assert.match(staff, /no finance ledger/);
  assert.match(staff, /no account management/);
  assert.match(permissionSummary('owner'), /Owner: full access/);
  assert.match(permissionSummary('staff'), /Staff: workspace access/);
  assert.equal(accountPermissions('owner').length, 3);
  assert.equal(accountPermissions('staff').length, 3);
});

test('email and network hashes are stable, bounded and never hold the raw value', () => {
  const hash = emailHash('  Someone@Example.COM ');
  assert.ok(hash);
  assert.match(hash, /^[a-f0-9]{40}$/);
  assert.equal(hash, emailHash('someone@example.com'));
  assert.notEqual(hash, emailHash('other@example.com'));
  assert.equal(emailHash(''), null);
  assert.equal(emailHash(null), null);
  assert.equal(hash!.includes('someone'), false);
  const ip = ipHash('203.0.113.9');
  assert.match(ip!, /^[a-f0-9]{40}$/);
  assert.equal(ipHash('unknown'), null);
  assert.equal(ipHash(''), null);
  assert.equal(ACCESS_FAILURE_KINDS.length, 9);
});

test('client access states handle active, expired, revoked and inactive grants', () => {
  const future = '2027-01-30T23:59:59Z';
  const past = '2026-12-01T23:59:59Z';
  assert.equal(clientAccessState({ active: true, revoked_at: null, expires_at: future }, now), 'active');
  assert.equal(clientAccessState({ active: true, revoked_at: null, expires_at: past }, now), 'expired');
  assert.equal(clientAccessState({ active: false, revoked_at: past, expires_at: future }, now), 'revoked');
  assert.equal(clientAccessState({ active: false, revoked_at: null, expires_at: future }, now), 'inactive');
});

test('access and urgent email copy are exact, plain and safe', () => {
  const invite = accessEmailCopy({ email: ' Sam@Example.com ', role: 'staff' });
  assert.equal(invite.subject, 'You have been added to Studio Desk');
  assert.match(invite.body, /sam@example\.com has been added to Studio Desk as a studio team member/);
  const resend = accessEmailCopy({ email: 'sam@example.com', role: 'owner', resend: true });
  assert.equal(resend.subject, 'Your Studio Desk sign-in details');
  assert.match(resend.body, /as an owner/);
  const client = accessEmailCopy({ email: 'client@example.com', client: true });
  assert.equal(client.subject, 'Your client project access');
  assert.match(client.body, /client sign-in page/);
  const urgent = urgentAlertCopy({ email: 'sam@example.com', reason: '  unusual login\n from abroad  ' });
  assert.equal(urgent.subject, 'Urgent: Studio Desk account alert');
  assert.match(urgent.body, /unusual login from abroad/);
  assert.match(urgent.body, /Do not share sign-in codes/);
  assert.equal(accountNotices.added.error, undefined);
  assert.equal(accountNotices.unavailable.error, true);
  assert.match(accountNotices['email-queued'].text, /already queued/i);
  assert.equal(accountNotices['email-queued'].error, undefined);
});

test('account panel parsing and href building accept only known values', () => {
  assert.equal(parseAccountPanel('email'), 'email');
  assert.equal(parseAccountPanel('delete'), 'delete');
  assert.equal(parseAccountPanel('something-else'), null);
  assert.equal(parseAccountPanel(undefined), null);
  assert.equal(accountsHref({ panel: 'park', account: 'a1', project: undefined, notice: 'queued' }),
    '/accounts?panel=park&account=a1&notice=queued');
  assert.equal(accountsHref({}), '/accounts');
  assert.equal(formatLondonDate('2026-07-01T12:00:00Z'), '1 Jul 2026');
  assert.match(formatLondonDateTime('2026-07-01T12:00:00Z'), /1 Jul 2026, 13:00/);
  assert.equal(formatLondonDateTime(null), 'Never');
});

test('failed attempts are grouped by hashed email inside the window', () => {
  const memberHash = emailHash('sam@example.com')!;
  const unknownHash = 'b'.repeat(40);
  const rows: AccessFailureRow[] = [
    { email_hash: memberHash, kind: 'email_code', created_at: iso(30) },
    { email_hash: memberHash, kind: 'email_code', created_at: iso(20) },
    { email_hash: memberHash, kind: 'verify_throttle', created_at: iso(10) },
    { email_hash: unknownHash, kind: 'client_code', created_at: iso(5) },
    { email_hash: memberHash, kind: 'email_code', created_at: new Date(now.getTime() - 20 * 86_400_000).toISOString() }
  ];
  const summary = summariseAccessFailures(rows, { [memberHash]: 'sam@example.com' }, { now, days: 14 });
  assert.equal(summary.length, 2);
  assert.equal(summary[0].email, 'sam@example.com');
  assert.equal(summary[0].total, 3);
  assert.equal(summary[0].kinds[0].kind, 'email_code');
  assert.equal(summary[0].kinds[0].count, 2);
  assert.equal(summary[1].label, 'Unknown email (bbbbbbbb…)');
  assert.equal(summary[1].total, 1);
});

test('anomaly rules detect bursts, parked and unknown attempts, refused sessions, other-actor changes, new countries and sign-out bursts', () => {
  const memberHash = emailHash('sam@example.com')!;
  const unknownHash = 'c'.repeat(40);
  const burstRows: AccessFailureRow[] = Array.from({ length: 5 }, (_, index) => ({
    email_hash: memberHash, kind: 'email_code', created_at: iso(1 + index)
  }));
  const clean = detectAccountAnomalies({
    members: [{ email: 'sam@example.com', enabled: true, hash: memberHash }],
    failures: burstRows.slice(0, 4),
    events: [],
    now
  });
  assert.deepEqual(clean, []);

  const burst = detectAccountAnomalies({
    members: [{ email: 'sam@example.com', enabled: true, hash: memberHash }],
    failures: burstRows,
    events: [],
    now
  });
  assert.equal(burst.length, 1);
  assert.equal(burst[0].key, `burst:${memberHash}`);
  assert.equal(burst[0].severity, 'high');
  assert.match(burst[0].detail, /5 failed attempts .* inside 10 minutes/);

  const parked = detectAccountAnomalies({
    members: [{ email: 'sam@example.com', enabled: false, parked_at: iso(60), hash: memberHash }],
    failures: [{ email_hash: memberHash, kind: 'not_member', created_at: iso(2) }],
    events: [],
    now
  });
  assert.ok(parked.some((item) => item.key === `parked:${memberHash}` && item.severity === 'high'));

  const unknown = detectAccountAnomalies({
    members: [],
    failures: Array.from({ length: 3 }, () => ({ email_hash: unknownHash, kind: 'email_code', created_at: iso(1) })),
    events: [],
    now
  });
  assert.ok(unknown.some((item) => item.key === `unknown:${unknownHash}`));
  const twoUnknown = detectAccountAnomalies({
    members: [],
    failures: Array.from({ length: 2 }, () => ({ email_hash: unknownHash, kind: 'email_code', created_at: iso(1) })),
    events: [],
    now
  });
  assert.equal(twoUnknown.some((item) => item.key.startsWith('unknown:')), false);

  const events: OwnerSecurityEventRow[] = [
    { id: '1', user_id: 'u1', email: 'sam@example.com', actor_id: 'u1', event: 'session_denied', detail: {}, created_at: iso(60) },
    { id: '2', user_id: 'u1', email: 'sam@example.com', actor_id: 'u2', event: 'passkey_removed', detail: { passkey_id: 'abc' }, created_at: iso(30) },
    { id: '3', user_id: 'u1', email: 'sam@example.com', actor_id: 'u1', event: 'session_revoked', detail: {}, created_at: iso(20) },
    { id: '4', user_id: 'u1', email: 'sam@example.com', actor_id: 'u1', event: 'session_revoked', detail: {}, created_at: iso(10) },
    { id: '5', user_id: 'u1', email: 'sam@example.com', actor_id: 'u1', event: 'session_revoked', detail: {}, created_at: iso(5) }
  ];
  const fromEvents = detectAccountAnomalies({
    members: [{ email: 'sam@example.com', enabled: true, hash: memberHash }],
    failures: [],
    events,
    now
  });
  assert.ok(fromEvents.some((item) => item.key === 'denied:u1'));
  assert.ok(fromEvents.some((item) => item.key === 'actor:u1:u2'));
  assert.ok(fromEvents.some((item) => item.key === 'revoked:u1'));
  assert.equal(fromEvents.some((item) => item.severity === 'high'), false);

  const countries = detectAccountAnomalies({
    members: [{ email: 'sam@example.com', enabled: true, hash: memberHash }],
    failures: [],
    events: [],
    sessionsByEmail: {
      'sam@example.com': [
        { country: 'GB', created_at: iso(5000) },
        { country: 'gb', created_at: iso(3000) },
        { country: 'FR', created_at: iso(30) }
      ]
    },
    now
  });
  assert.equal(countries.length, 1);
  assert.equal(countries[0].key, 'country:sam@example.com');
  assert.match(countries[0].detail, /FR/);
  const sameCountry = detectAccountAnomalies({
    members: [{ email: 'sam@example.com', enabled: true }],
    failures: [],
    events: [],
    sessionsByEmail: { 'sam@example.com': [{ country: 'GB', created_at: iso(3000) }, { country: 'GB', created_at: iso(30) }] },
    now
  });
  assert.deepEqual(sameCountry, []);
});

test('account security event labels cover the new lifecycle events', () => {
  assert.equal(securityEventLabels.account_added, 'A member account was added');
  assert.equal(securityEventLabels.account_parked, 'An account was parked');
  assert.equal(describeSecurityEvent({ event: 'account_deleted', detail: {} }), 'An account had its access deleted');
  assert.equal(describeSecurityEvent({ event: 'urgent_alert_queued', detail: {} }), 'An urgent account alert was queued');
  assert.deepEqual(
    sanitizeSecurityDetail({ target: 'u1', role: 'staff', kind: 'urgent', reason: 'left', secret: 'drop', token: 'drop' }),
    { target: 'u1', role: 'staff', kind: 'urgent', reason: 'left' }
  );
});

test('email request ids, the sessions panel and account notices stay strict', () => {
  assert.equal(parseAccountPanel('account-security'), 'account-security');
  const id = '30000000-0000-4000-8000-00000000000a';
  assert.equal(accountRequestId(id), id);
  assert.equal(accountRequestId(` ${id.toUpperCase()} `), id);
  assert.equal(accountRequestId('not-a-uuid'), null);
  assert.equal(accountRequestId(undefined), null);
  assert.equal(accountNotices['park-reason'].error, true);
  assert.match(accountNotices.parked.text, /client project grants removed/);
  assert.equal(accountNotices['grant-unavailable'].error, true);
  assert.equal(accountNotices['deleted-kept'].error, undefined);
});

test('client portal outage and ledger payment helpers separate outage from a bad link', () => {
  assert.equal(portalOutcome({ error: { message: 'down' } }), 'unavailable');
  assert.equal(portalOutcome({ data: null }), 'not-found');
  assert.equal(portalOutcome({ data: undefined }), 'not-found');
  assert.equal(portalOutcome({ data: { portal: {} } }), 'ok');
  assert.equal(portalPaymentLabel('payment_due'), 'Invoices issued — payment due');
  assert.equal(portalPaymentLabel('part_paid'), 'Part paid');
  assert.equal(portalPaymentLabel('paid_in_full'), 'Paid in full');
  assert.equal(portalPaymentLabel('not_set'), 'No payment update yet');
  assert.equal(portalPaymentLabel('deposit_due'), 'Deposit due');
  assert.equal(portalPaymentLabel('unexpected'), 'No payment update yet');
  const project = { title: 'Test', current_stage: 1, progress: 50, payment_status: 'deposit_due', signoff_status: 'pending' as const };
  const base = { project, stageLabels: ['A', 'B', 'C'], nextStep: 'Next', updates: [], decisions: [] };
  assert.equal(clientLinkPreview({ ...base, paymentStatus: 'payment_due' }).payment, 'Invoices issued — payment due');
  assert.equal(clientLinkPreview({ ...base, paymentStatus: null }).payment, 'Payment status unavailable');
  assert.equal(clientLinkPreview(base).payment, 'Deposit due');
});

test('account dialogs focus their heading and email forms carry a request id', async () => {
  const view = await readFile(new URL('../app/accounts/view.tsx', import.meta.url), 'utf8');
  assert.match(view, /const heading = useRef<HTMLHeadingElement \| null>\(null\)/);
  assert.match(view, /heading\.current\?\.focus\(\)/);
  assert.match(view, /<h2 ref=\{heading\} tabIndex=\{-1\}>\{title\}<\/h2>/);
  assert.match(view, /<input type="hidden" name="request" value=\{requestId\} \/>/);
  assert.match(view, /disabled=\{pending\}/);
  const page = await readFile(new URL('../app/accounts/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /studio_owner_member_session_summary/);
  assert.doesNotMatch(page, /admin\.listUsers/);
  assert.doesNotMatch(page, /project_id === projectId\)\.slice\(0, VIEWER/);
});

test('client self-service cancellation uses a confirming native dialog', async () => {
  const dialog = await readFile(new URL('../app/booking/[token]/cancel-dialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /<dialog/);
  assert.match(dialog, /node\.showModal\(\)/);
  assert.match(dialog, /trigger\.current\?\.focus\(\)/);
  assert.match(dialog, /onCancel=/);
  assert.match(dialog, /Yes, cancel my booking/);
  assert.match(dialog, /Keep my booking/);
  const page = await readFile(new URL('../app/booking/[token]/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /<CancelBooking token=\{token\} \/>/);
  assert.doesNotMatch(page, /action=\{cancelClientBooking\}/);
});
