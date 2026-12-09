import { ArrowUpRight } from 'lucide-react';
import { supabaseOAuthConfig, supabaseOAuthRedirectUri } from '../../lib/supabase-oauth';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { SettingsFields } from './settings-fields';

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

const providerLinks = {
  mem0: { name: 'Connect Mem0 via Vercel', href: 'https://vercel.com/marketplace/mem0' },
  outbound: { name: 'Connect Resend via Vercel', href: 'https://vercel.com/marketplace/resend' },
  inbound: { name: 'Open Resend webhooks', href: 'https://resend.com/webhooks' },
  model: { name: 'Open Anthropic Console', href: 'https://console.anthropic.com/settings/keys' }
};

export function ProviderConnection({ group, connected }: { group: keyof typeof providerLinks; connected?: boolean }) {
  const { name, href } = group === 'mem0' && connected ? { name: 'Open Mem0 dashboard', href: 'https://app.mem0.ai/dashboard' } : providerLinks[group];
  return <div className="provider-connection"><a className="button secondary" href={href} target="_blank" rel="noreferrer">{name} <ArrowUpRight size={13} aria-hidden /></a></div>;
}
