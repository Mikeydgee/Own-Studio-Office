import 'server-only';
import { getToken, startAuthorization, type ConnectTokenParams } from '@vercel/connect';
import { resendOAuthConfig, resendSendingKey, resendUsesOAuth } from './config.ts';

type ResendConnection = NonNullable<ReturnType<typeof resendOAuthConfig>>;

function sendScope(config: ResendConnection): ConnectTokenParams {
  return { subject: { type: 'user', id: config.owner }, scopes: ['emails:send'] };
}

export async function authorizeResend(config: ResendConnection) {
  const callbackUrl = `${config.integrationUrl}?resend=returned`;
  const { url } = await startAuthorization(config.connector, sendScope(config), { callbackUrl, expiresInMs: 15 * 60_000 });
  const consent = new URL(url);
  if (!['https://connect.vercel.com', 'https://api.resend.com'].includes(consent.origin) || consent.username || consent.password) {
    throw new Error('Unexpected Resend authorisation URL');
  }
  return consent.href;
}

export async function resendConnectionToken(config: ResendConnection, forceRefresh = false) {
  const token = await getToken(config.connector, sendScope(config), { forceRefresh });
  if (!token || /\s/.test(token)) throw new Error('Invalid Resend bearer');
  return token;
}

export async function resendSendingToken() {
  if (!resendUsesOAuth()) return resendSendingKey();
  const config = resendOAuthConfig();
  if (!config) throw new Error('Resend OAuth configuration unavailable');
  return resendConnectionToken(config);
}
