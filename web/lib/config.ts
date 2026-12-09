import 'server-only';

export const studioAuthConfigured = () => Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);
export const workerConfigured = () => Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
export const modelConfigured = () => Boolean(workerConfigured() && process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_MODEL);
export const outboundConfigured = () => Boolean(workerConfigured() && process.env.RESEND_SEND_API_KEY && process.env.STUDIO_FROM_ADDRESS);
export const inboundConfigured = () => Boolean(workerConfigured() && process.env.RESEND_RECEIVE_API_KEY && process.env.RESEND_WEBHOOK_SECRET && process.env.STUDIO_INBOUND_ADDRESS);
export const linkConfigured = () => Boolean(process.env.OWN_SOURCE_DATABASE_URL);
export function monthlyTokenCap() {
  const value = Number(process.env.STUDIO_MONTHLY_TOKEN_CAP);
  return Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : 100_000;
}
