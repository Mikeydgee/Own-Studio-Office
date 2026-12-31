import 'server-only';
import { handleMailApi, mailApiError, type MailApiScope } from './mail-api';
import { workerConfigured } from './config';
import { systemClient } from './supabase';

/**
 * Route wrapper for the mail API. Uses the shared API token table for
 * owner-issued hashed tokens and keeps the legacy environment token working
 * with the same rate limits and audit rows.
 */
export function withMailApi(
  request: Request,
  scope: MailApiScope,
  handler: (context: {
    db: ReturnType<typeof systemClient>;
    tokenId: string | null;
    tokenName: string | null;
    legacy: boolean;
  }) => Promise<Response>
): Promise<Response> {
  if (!workerConfigured()) {
    return Promise.resolve(mailApiError(503, 'database_not_configured', 'The mail API is not available right now.'));
  }
  const db = systemClient();
  return handleMailApi(request, scope, handler, { db, envToken: process.env.STUDIO_MAIL_API_TOKEN });
}
