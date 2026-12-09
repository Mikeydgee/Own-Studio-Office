import 'server-only';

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
export const modelConfigured = () => Boolean(workerConfigured() && process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_MODEL);
export const resendSendingKey = () => process.env.RESEND_SEND_API_KEY || process.env.RESEND_API_KEY;
export const outboundConfigured = () => Boolean(workerConfigured() && resendSendingKey() && process.env.STUDIO_FROM_ADDRESS);
export const inboundConfigured = () => Boolean(workerConfigured() && process.env.RESEND_RECEIVE_API_KEY && process.env.RESEND_WEBHOOK_SECRET && process.env.STUDIO_INBOUND_ADDRESS);
export const linkConfigured = () => Boolean(process.env.OWN_SOURCE_DATABASE_URL);
export function monthlyTokenCap() {
  const value = Number(process.env.STUDIO_MONTHLY_TOKEN_CAP);
  return Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : 100_000;
}
