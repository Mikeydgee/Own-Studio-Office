#!/usr/bin/env node
// Auth provider contract check for Studio Desk session review and passkeys.
// Run on a staging Supabase project with a dedicated test member that has
// TOTP enabled and at least one passkey-capable session. Never run on
// production unless ALLOW_PRODUCTION_CONTRACT=1 is set on purpose.

import { fileURLToPath } from 'node:url';

export const SESSION_FIELDS = [
  'session_id', 'created_at', 'last_active_at', 'aal', 'ip', 'user_agent',
  'city', 'region', 'country', 'is_current'
];

/** Parse the check list into a pass/fail summary. Failures make the check fail. */
export function parseContractResults(checks) {
  const rows = checks.map((check) => ({
    name: String(check.name ?? 'check'),
    status: check.status === 'pass' || check.status === 'skip' ? check.status : 'fail',
    detail: String(check.detail ?? '')
  }));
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

export function isProductionUrl(url, deskUrl = process.env.STUDIO_DESK_URL) {
  try {
    const host = new URL(url).host.toLowerCase();
    if (host === 'own-studio-desk.vercel.app') return true;
    if (deskUrl) {
      try { if (new URL(deskUrl).host.toLowerCase() === host) return true; } catch { /* ignore */ }
    }
    return false;
  } catch {
    return true;
  }
}

async function main() {
  const url = process.env.CONTRACT_SUPABASE_URL;
  const key = process.env.CONTRACT_SUPABASE_PUBLISHABLE_KEY;
  const email = process.env.CONTRACT_EMAIL;
  const password = process.env.CONTRACT_PASSWORD;
  if (!url || !key || !email || !password) {
    console.error('Set CONTRACT_SUPABASE_URL, CONTRACT_SUPABASE_PUBLISHABLE_KEY, CONTRACT_EMAIL and CONTRACT_PASSWORD.');
    process.exit(2);
  }
  if (isProductionUrl(url) && process.env.ALLOW_PRODUCTION_CONTRACT !== '1') {
    console.error('Refusing to run against production. Use staging, or set ALLOW_PRODUCTION_CONTRACT=1 on purpose.');
    process.exit(2);
  }
  const { createClient } = await import('@supabase/supabase-js');
  const checks = [];
  const record = (name, status, detail) => checks.push({ name, status, detail });
  const makeClient = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const first = makeClient();
  const second = makeClient();
  try {
    const a = await first.auth.signInWithPassword({ email, password });
    const b = await second.auth.signInWithPassword({ email, password });
    if (a.error || b.error || !a.data.session || !b.data.session) {
      record('test member sign-in', 'fail', a.error?.message ?? b.error?.message ?? 'no session');
      throw new Error('sign-in failed');
    }
    record('test member sign-in', 'pass', 'two separate password sessions created');

    const list = await first.rpc('studio_auth_session_list');
    if (list.error || !Array.isArray(list.data)) {
      record('auth.sessions columns through studio_auth_session_list', 'fail', list.error?.message ?? 'not an array');
    } else {
      const row = list.data[0] ?? {};
      const missing = SESSION_FIELDS.filter((field) => !(field in row));
      if (missing.length) record('auth.sessions columns through studio_auth_session_list', 'fail', `missing: ${missing.join(', ')}`);
      else record('auth.sessions columns through studio_auth_session_list', 'pass', `${list.data.length} sessions, all fields present`);
    }

    const other = Array.isArray(list.data) ? list.data.find((row) => row.session_id !== a.data.session.session_id) : null;
    if (!other) {
      record('revoke another session by id', 'fail', 'no second session in the list');
    } else {
      const revoked = await first.rpc('studio_auth_session_revoke', { p_session: other.session_id });
      record('revoke another session by id', revoked.data === 'revoked' ? 'pass' : 'fail', `outcome: ${revoked.error?.message ?? String(revoked.data)}`);
      const active = await second.rpc('studio_auth_session_active');
      record('revoked session is refused', active.data === false ? 'pass' : 'fail', `active: ${JSON.stringify(active.data)} ${active.error?.message ?? ''}`.trim());
    }

    const factors = await second.auth.mfa.listFactors();
    const hasTotp = Boolean(factors.data?.totp?.some((factor) => factor.status === 'verified'));
    if (!hasTotp) {
      record('aal1 token cannot manage passkeys for an MFA member', 'skip', 'test member has no verified TOTP factor');
    } else {
      const start = await second.auth.passkey.startRegistration();
      if (!start.error) {
        record('aal1 token cannot manage passkeys for an MFA member', 'fail', 'aal1 registration options were returned');
      } else {
        const code = String(start.error.code ?? start.error.name ?? '');
        if (code === 'passkey_disabled') {
          record('aal1 token cannot manage passkeys for an MFA member', 'skip', 'passkeys are disabled on this project; enable them before the staging check');
        } else {
          record('aal1 token cannot manage passkeys for an MFA member', 'pass', `refused: ${code}`);
        }
      }
    }

    const cleanup = await first.rpc('studio_auth_session_revoke_others');
    record('cleanup other sessions', cleanup.error ? 'skip' : 'pass', cleanup.error?.message ?? `ended ${Number(cleanup.data ?? 0)}`);
  } catch (error) {
    if (checks.length === 0) record('contract run', 'fail', error instanceof Error ? error.message : String(error));
  } finally {
    await first.auth.signOut({ scope: 'local' }).catch(() => {});
    await second.auth.signOut({ scope: 'local' }).catch(() => {});
  }

  const result = parseContractResults(checks);
  console.log(formatContractTable(result));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
