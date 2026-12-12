import 'server-only';
import { integrationSettings } from './integration-settings.ts';
import { resolveModelSettings } from './ai-providers.ts';

export function studioSupabaseSettings() {
  const marketplaceUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const url = process.env.STUDIO_SUPABASE_URL || process.env.SUPABASE_URL || marketplaceUrl;
  const marketplaceMatches = Boolean(marketplaceUrl && url && marketplaceUrl.replace(/\/$/, '') === url.replace(/\/$/, ''));
  return {
    url,
    publishableKey: process.env.STUDIO_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY ||
      (marketplaceMatches ? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY : undefined),
    secretKey: process.env.STUDIO_SUPABASE_SECRET_KEY || process.env.SUPABASE_SECRET_KEY
  };
}

export const studioAuthConfigured = () => {
  const { url, publishableKey } = studioSupabaseSettings();
  return Boolean(url && publishableKey);
};
export const workerConfigured = () => {
  const { url, secretKey } = studioSupabaseSettings();
  return Boolean(url && secretKey);
};
export const modelConfigured = () => Boolean(workerConfigured() && resolveModelSettings(process.env));
export const resendSendingKey = () => process.env.RESEND_SEND_API_KEY || process.env.RESEND_API_KEY;
// Receiving can reuse the full-access Marketplace key when no separate scoped
// receiving key is saved.
export const resendReceivingKey = () => process.env.RESEND_RECEIVE_API_KEY || process.env.RESEND_API_KEY;
export const resendUsesOAuth = () => process.env.STUDIO_RESEND_AUTH_MODE === 'oauth';

// The verified Own. sender. A STUDIO_FROM_ADDRESS value still wins.
export const defaultStudioFromAddress = 'Own. Studio Desk <desk@ownsupport.co.uk>';
export const studioFromAddress = () => process.env.STUDIO_FROM_ADDRESS?.trim() || defaultStudioFromAddress;

export function vercelProductionOrigin() {
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (process.env.VERCEL !== '1' || process.env.VERCEL_ENV !== 'production' ||
      (process.env.VERCEL_TARGET_ENV && process.env.VERCEL_TARGET_ENV !== 'production') ||
      !domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return null;
  return `https://${domain.toLowerCase()}`;
}

// A canonical HTTPS origin for provider webhooks and owner links.
export function studioDeskOrigin() {
  const configured = process.env.STUDIO_DESK_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'https:' && !url.username && !url.password &&
          url.pathname === '/' && !url.search && !url.hash) return url.origin;
    } catch { /* Fall back to the Vercel production origin. */ }
  }
  return vercelProductionOrigin();
}

export function resendOAuthConfig() {
  const origin = vercelProductionOrigin();
  const connector = process.env.STUDIO_RESEND_CONNECTOR;
  const owner = process.env.STUDIO_RESEND_CONNECT_OWNER;
  if (!origin || !connector || !owner ||
      !integrationSettings.resendOAuth[0].parse(connector) || !integrationSettings.resendOAuth[1].parse(owner)) return null;
  return { connector, owner, integrationUrl: `${origin}/integrations` };
}

export function outboundProblem() {
  if (!workerConfigured()) return 'Set the Supabase server key before the Desk can send email.';
  if (resendUsesOAuth()) {
    return resendOAuthConfig() ? null : 'The Resend OAuth connection is not ready. Add the connector settings, then deploy.';
  }
  return resendSendingKey() ? null : 'No Resend sending key is saved. Add it in Integrations → Approved email.';
}
export const outboundConfigured = () => workerConfigured() && outboundProblem() === null;
export const inboundConfigured = () => Boolean(workerConfigured() && resendReceivingKey() && process.env.RESEND_WEBHOOK_SECRET);
export const resendEventsConfigured = () => Boolean(workerConfigured() && process.env.RESEND_EVENTS_WEBHOOK_SECRET);
export const linkConfigured = () => Boolean(process.env.OWN_SOURCE_DATABASE_URL);
export function monthlyTokenCap() {
  const value = Number(process.env.STUDIO_MONTHLY_TOKEN_CAP);
  return Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : 100_000;
}
