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
export const resendUsesOAuth = () => process.env.STUDIO_RESEND_AUTH_MODE === 'oauth';

export function vercelProductionOrigin() {
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (process.env.VERCEL !== '1' || process.env.VERCEL_ENV !== 'production' ||
      (process.env.VERCEL_TARGET_ENV && process.env.VERCEL_TARGET_ENV !== 'production') ||
      !domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return null;
  return `https://${domain.toLowerCase()}`;
}

export function resendOAuthConfig() {
  const origin = vercelProductionOrigin();
  const connector = process.env.STUDIO_RESEND_CONNECTOR;
  const owner = process.env.STUDIO_RESEND_CONNECT_OWNER;
  if (!origin || !connector || !owner ||
      !integrationSettings.resendOAuth[0].parse(connector) || !integrationSettings.resendOAuth[1].parse(owner)) return null;
  return { connector, owner, integrationUrl: `${origin}/integrations` };
}

export const outboundConfigured = () => Boolean(workerConfigured() && process.env.STUDIO_FROM_ADDRESS &&
  (resendUsesOAuth() ? resendOAuthConfig() : resendSendingKey()));
export const inboundConfigured = () => Boolean(workerConfigured() && process.env.RESEND_RECEIVE_API_KEY && process.env.RESEND_WEBHOOK_SECRET && process.env.STUDIO_INBOUND_ADDRESS);
export const linkConfigured = () => Boolean(process.env.OWN_SOURCE_DATABASE_URL);
export function monthlyTokenCap() {
  const value = Number(process.env.STUDIO_MONTHLY_TOKEN_CAP);
  return Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : 100_000;
}
