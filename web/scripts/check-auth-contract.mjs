#!/usr/bin/env node
// Auth provider contract check for Studio Desk session review and passkeys.
// Run only on a separately verified staging Supabase project, with a
// temporary AAL2 session and password for the same disposable test member.

import { fileURLToPath } from 'node:url';

export const SESSION_FIELDS = [
  'session_id', 'created_at', 'last_active_at', 'aal', 'ip', 'user_agent',
  'city', 'region', 'country', 'is_current'
];

/** Parse the check list into a pass/fail summary. Failures make the check fail. */
export function parseContractResults(checks, required = []) {
  const rows = checks.map((check) => ({
    name: String(check.name ?? 'check'),
    status: check.status === 'pass' || check.status === 'skip' ? check.status : 'fail',
    detail: String(check.detail ?? '')
  }));
  for (const name of required) {
    if (!rows.some((row) => row.name === name && row.status !== 'skip')) {
      rows.push({ name, status: 'fail', detail: 'required check did not run' });
    }
  }
  if (!rows.length) rows.push({ name: 'contract run', status: 'fail', detail: 'no checks ran' });
  const failures = rows.filter((row) => row.status === 'fail');
  const skipped = rows.filter((row) => row.status === 'skip');
  return { ok: failures.length === 0, rows, failures, skipped };
}

export function formatContractTable(result) {
  const width = Math.max(10, ...result.rows.map((row) => row.name.length));
  const lines = result.rows.map((row) => `${row.name.padEnd(width)}  ${row.status.toUpperCase().padEnd(4)}  ${row.detail}`);
  lines.push('');
  lines.push(result.ok ? `Contract check passed${result.skipped.length ? ` (${result.skipped.length} skipped)` : ''}.` : `Contract check failed: ${result.failures.length} failure(s).`);
  return lines.join('\n');
}

/** Both project refs must be independently known. Never accept a live override. */
export function isIsolatedStaging(url, stagingRef, liveRef) {
  const validRef = (ref) => /^[a-z0-9]{20}$/.test(ref ?? '');
  return validRef(stagingRef) && validRef(liveRef) && stagingRef !== liveRef
    && url === `https://${stagingRef}.supabase.co`;
}

function isPublishableKey(key) {
  if (key?.startsWith('sb_publishable_')) return true;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role === 'anon';
  } catch { return false; }
}

/** Unverified claims are only used to constrain the fixture, never to grant access. */
export function decodeFixtureSession(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    const isUuid = (v) => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
    if (!isUuid(payload.sub) || !isUuid(payload.session_id) || !['aal1', 'aal2'].includes(payload.aal)) return null;
    return { user: payload.sub, session: payload.session_id, aal: payload.aal };
  } catch { return null; }
}

async function main() {
  const {
    CONTRACT_SUPABASE_URL: url, CONTRACT_SUPABASE_PUBLISHABLE_KEY: key,
    CONTRACT_EMAIL: email, CONTRACT_PASSWORD: password, CONTRACT_AAL2_ACCESS_TOKEN: ownerToken,
    CONTRACT_STAGING_PROJECT_REF: stagingRef, CONTRACT_LIVE_PROJECT_REF: liveRef
  } = process.env;
  if (!isIsolatedStaging(url, stagingRef, liveRef) || !isPublishableKey(key) || !email || !password
    || !ownerToken) {
    console.error('An isolated staging origin, separate verified project refs, and disposable member credentials are required.');
    process.exit(2);
  }
  const owner = decodeFixtureSession(ownerToken);
  if (owner?.aal !== 'aal2') {
    console.error('A verified staging AAL2 session for the disposable test member is required.');
    process.exit(2);
  }
  const { createClient } = await import('@supabase/supabase-js');
  const checks = [];
  const record = (name, status, detail) => checks.push({ name, status, detail });
  const first = createClient(url, key, { accessToken: async () => ownerToken });
  const second = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const required = ['disposable fixture sign-in', 'session list schema', 'revoke the new fixture session', 'revoked session refused'];
  try {
    const { data, error } = await second.auth.signInWithPassword({ email, password });
    const session = decodeFixtureSession(data.session?.access_token);
    if (error || !session || session.aal !== 'aal1' || session.user !== owner.user || session.session === owner.session) {
      throw new Error('Could not establish a second session for the same disposable member.');
    }
    record(required[0], 'pass', 'AAL1 fixture session created');

    const list = await first.rpc('studio_auth_session_list');
    const current = Array.isArray(list.data) && list.data.find((row) => row.session_id === owner.session && row.is_current === true);
    const other = Array.isArray(list.data) && list.data.find((row) => row.session_id === session.session && row.is_current === false);
    if (list.error || !current || !other || SESSION_FIELDS.some((field) => !(field in current) || !(field in other))) {
      throw new Error('The expected AAL2 session and the newly created fixture session must both appear with all required fields.');
    }
    const before = await second.rpc('studio_auth_session_active');
    if (before.error || before.data !== true) throw new Error('The second session must be active before revocation.');
    record(required[1], 'pass', 'current and fixture sessions verified');

    const factors = await second.auth.mfa.listFactors();
    if (factors.error) {
      record('AAL1 passkey setup refused', 'fail', 'Could not verify the fixture factors.');
    } else if (!factors.data?.totp?.some((factor) => factor.status === 'verified')) {
      record('AAL1 passkey setup refused', 'fail', 'The disposable test member has no verified TOTP factor.');
    } else {
      const start = await second.auth.passkey.startRegistration();
      const code = String(start.error?.code ?? '');
      if (code === 'passkey_disabled') record('AAL1 passkey setup refused', 'skip', 'Passkeys are disabled in staging.');
      else if (code === 'insufficient_aal') record('AAL1 passkey setup refused', 'pass', 'AAL1 setup refused');
      else record('AAL1 passkey setup refused', 'fail', 'Expected an MFA assurance refusal.');
    }

    // Only revoke the exact session created by this run, never an arbitrary listed
    // session, the supplied AAL2 session or all other sessions of the member.
    const revoked = await first.rpc('studio_auth_session_revoke', { p_session: session.session });
    record(required[2], !revoked.error && revoked.data === 'revoked' ? 'pass' : 'fail', 'exact fixture session only');
    const active = await second.rpc('studio_auth_session_active');
    record(required[3], !active.error && active.data === false ? 'pass' : 'fail', 'revoked fixture session checked');
  } catch {
    record('contract run interrupted', 'fail', 'No completion is assumed after an unexpected error.');
  } finally {
    await second.auth.signOut({ scope: 'local' }).catch(() => {});
  }
  const result = parseContractResults(checks, required);
  console.log(formatContractTable(result));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
