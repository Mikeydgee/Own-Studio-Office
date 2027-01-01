import { ArrowUpRight } from 'lucide-react';
import { supabaseOAuthConfig, supabaseOAuthRedirectUri } from '../../lib/supabase-oauth';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { SettingsFields } from './settings-fields';
import { resendOAuthConfig, resendUsesOAuth } from '../../lib/config';
import { changeResendSending, checkResendConnection, connectResend, sendResendTest } from './resend-actions';
import { retryMail } from '../mail-actions';
import { mailRetryNoticeOk, mailRetryNotices, type RetryableMail } from '../../lib/mail-retry';

const notices = {
  saved: 'Supabase authorised the current Desk project. Its keys were saved in Vercel. Deploy saved settings to activate them.',
  partial: 'Vercel confirmed one key. Reconnect Supabase to finish saving both keys before deploying.',
  scope: 'Choose only the current Desk project in Supabase and grant Secrets Read. Use an OAuth app with the documented scopes.',
  keys: 'Supabase did not return both modern project keys. Check the project’s publishable and secret keys.',
  state: 'This connection request expired or belongs to a different Desk session. Start again from Integrations.',
  exchange: 'Supabase could not complete authorisation. Check the OAuth app and try again.',
  cancelled: 'Supabase authorisation was cancelled.',
  save: 'The project keys could not be saved in Vercel. Check the current Vercel deployment and its connection.',
  setup: 'Activate the Vercel connection and the Supabase OAuth app before signing in with Supabase.'
};

export function SupabaseConnection({ settings, notice }: { settings?: SettingsStatus; notice?: string }) {
  const callback = supabaseOAuthRedirectUri();
  const ready = Boolean(supabaseOAuthConfig()) && settings?.state === 'ready';
  return <div className="provider-connection">
    {ready ? <a className="button secondary" href="/integrations/supabase/authorize">Log in with Supabase</a>
      : <a className="button secondary" href="https://vercel.com/marketplace/supabase" target="_blank" rel="noreferrer">Connect Supabase via Vercel <ArrowUpRight size={13} aria-hidden /></a>}
    {notice && Object.hasOwn(notices, notice) && <p className="notice" role={notice === 'saved' || notice === 'cancelled' ? 'status' : 'alert'}>
      {notices[notice as keyof typeof notices]}
    </p>}
    <details className="integration-settings">
      <summary>Supabase OAuth app setup</summary>
      <p>Register a Supabase OAuth app for the current Desk project with <strong>Secrets Read</strong>. Then save its credentials below and deploy the saved settings.</p>
      {callback && <p>Redirect URL <code className="provider-callback">{callback}</code></p>}
      <p><a className="text-link" target="_blank" rel="noreferrer" href="https://supabase.com/dashboard/org/_/apps">Open Supabase OAuth apps <ArrowUpRight size={13} aria-hidden /></a></p>
      <SettingsFields group="supabaseOAuth" settings={settings} title="Enter OAuth app credentials" />
    </details>
  </div>;
}

const resendNotices = {
  returned: 'Check the connection to confirm that Resend granted sending access.',
  connected: 'Vercel Connect confirmed Resend sending access.',
  unavailable: 'Resend sending access could not be verified. Check the connector’s project access and send-only consent, then try again.',
  setup: 'Use the designated Desk owner account and deploy the Resend connector settings and verified sender first.',
  workspace: 'Confirm you are using the same Resend workspace for any replacement sending credentials.',
  'queue-busy': 'Wait for queued client emails to finish before switching the sender.',
  'queue-unavailable': 'The client email queue could not be checked. Try again when it is available.',
  'no-key': 'Save and deploy a sending key for the same Resend workspace before selecting API key mode.',
  save: 'Vercel could not save the sending mode. Check the Desk’s Vercel connection.',
  saved: 'Sending mode saved in Vercel. Deploy saved settings to activate it.',
  'test-sent': 'Resend accepted the test email. Check the recipient inbox for the message.',
  'test-failed': 'Resend did not accept the test email. Check the verified sender domain and the sending key in Resend.',
  'test-setup': 'Save a sending key and the verified sender address, then deploy before sending a test.',
  'test-address': 'Enter one valid email address for the test.'
};

export function ResendConnection({ settings, notice, uid, ownerEmail, ready, problem, retryable = [], mailNotice }: {
  settings?: SettingsStatus; notice?: string; uid: string; ownerEmail?: string; ready?: boolean;
  problem?: string; retryable?: RetryableMail[]; mailNotice?: string;
}) {
  const oauth = resendUsesOAuth();
  const canConnect = resendOAuthConfig()?.owner === uid;
  return <div className="provider-connection">
    <p>Sending mode <strong>{oauth ? 'Resend OAuth' : 'Resend API key'}</strong></p>
    {problem && <p className="notice" role="alert">{problem}</p>}
    {mailNotice && !mailNotice.startsWith('suppression-') && mailRetryNotices[mailNotice] && <p className={mailRetryNoticeOk(mailNotice) ? 'security-notice' : 'notice'} role={mailRetryNoticeOk(mailNotice) ? 'status' : 'alert'}>
      {mailRetryNotices[mailNotice]}
    </p>}
    {retryable.length > 0 && <div className="mail-retry">
      <h3>Emails that need attention</h3>
      <p>Retry a message through the same approved sender. The exact recipient and subject are shown. The owner-only review queue on Today lists the task behind each email.</p>
      <ul className="quote-document-list">{retryable.map((row) => <li key={row.id}>
        <div><strong>{row.recipient}</strong><small>{row.subject}</small>
          {row.failure_reason && <small className="muted">{row.failure_reason}</small>}</div>
        <span className="status" data-status="failed">{row.status === 'attention' ? 'Needs attention' : 'Stuck'}</span>
        <form action={retryMail}>
          <input type="hidden" name="mail" value={row.id} />
          <input type="hidden" name="view" value="integrations" />
          <button className="button secondary">Retry send</button>
        </form>
      </li>)}</ul>
    </div>}
    {ready && !problem && <details className="integration-settings">
      <summary>Send a test email</summary>
      <form action={sendResendTest} className="stack">
        <p>Check the sending key and verified sender. This does not add a row to the client email queue.</p>
        <label>Test recipient<input name="recipient" type="email" maxLength={254} defaultValue={ownerEmail} required autoComplete="off" spellCheck={false} /></label>
        <button className="button secondary">Send test email</button>
      </form>
    </details>}
    {canConnect && <div className="project-buttons">
      <form action={connectResend} className={oauth ? 'stack' : undefined}>
        {oauth && <label className="checkbox"><input type="checkbox" name="same-workspace" value="yes" required /> I’ll reconnect the same Resend workspace.</label>}
        <button className="button secondary">{oauth ? 'Reconnect Resend' : 'Log in with Resend'}</button>
      </form>
      <form action={checkResendConnection}><button className="button secondary">Check Resend connection</button></form>
    </div>}
    {notice && Object.hasOwn(resendNotices, notice) && <p className="notice" role={['returned', 'connected', 'saved', 'test-sent'].includes(notice) ? 'status' : 'alert'}>
      {resendNotices[notice as keyof typeof resendNotices]}
    </p>}
    {(canConnect || oauth) && settings?.state === 'ready' && <form action={changeResendSending} className="stack integration-settings">
      <input type="hidden" name="mode" value={oauth ? 'api-key' : 'oauth'} />
      <label className="checkbox"><input type="checkbox" name="same-workspace" value="yes" required /> I’ve checked the sender’s workspace and will pause approvals until deployment finishes.</label>
      <button className="button secondary">{oauth ? 'Save API key sending mode' : 'Save OAuth sending mode'}</button>
    </form>}
    {!oauth && <details className="integration-settings">
      <summary>Resend OAuth setup</summary>
      <p>Create a custom OAuth connector in Vercel Connect with the Resend authorization-code flow and <strong>emails:send</strong>. Link it to this project’s Production environment. Save the connector UID and your Desk owner user ID, then deploy.</p>
      <p>Your Desk owner user ID <code className="provider-callback">{uid}</code></p>
      <p><a className="text-link" href="https://vercel.com/docs/connect/concepts/authentication" target="_blank" rel="noreferrer">Vercel Connect setup <ArrowUpRight size={13} aria-hidden /></a></p>
      <SettingsFields group="resendOAuth" settings={settings} title="Enter connector settings" />
    </details>}
    <ProviderConnection group="outbound" />
  </div>;
}

const providerLinks = {
  mem0: { name: 'Connect Mem0 via Vercel', href: 'https://vercel.com/marketplace/mem0' },
  outbound: { name: 'Connect Resend via Vercel', href: 'https://vercel.com/marketplace/resend' },
  inbound: { name: 'Open Resend webhooks', href: 'https://resend.com/webhooks' },
  model: { name: 'Open provider console', href: '' }
};

export function ProviderConnection({ group, connected, name, href }: {
  group: keyof typeof providerLinks; connected?: boolean; name?: string; href?: string;
}) {
  const preset = group === 'mem0' && connected ? { name: 'Open Mem0 dashboard', href: 'https://app.mem0.ai/dashboard' } : providerLinks[group];
  const link = { name: name ?? preset.name, href: href ?? preset.href };
  if (!link.href) return null;
  return <div className="provider-connection"><a className="button secondary" href={link.href} target="_blank" rel="noreferrer">{link.name} <ArrowUpRight size={13} aria-hidden /></a></div>;
}
