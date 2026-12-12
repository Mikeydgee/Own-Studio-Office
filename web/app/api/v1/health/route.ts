import { withBookingApi } from '../../../../lib/booking-api';
import { API_VERSION } from '../../../../lib/api-tokens';
import { bookingApiJson } from '../../../../lib/booking-api-contract';

export const dynamic = 'force-dynamic';

/**
 * Token health check. Any live, unrevoked token can call this route without an
 * extra scope. The request still resolves the token (so last-used is recorded)
 * and is rate limited and audited like the other versioned routes.
 */
export async function GET(request: Request) {
  return withBookingApi(request, null, async ({ tokenName, scopes }) =>
    bookingApiJson({
      ok: true,
      service: 'studio-desk',
      api: API_VERSION,
      time: new Date().toISOString(),
      token: { name: tokenName, scopes }
    }));
}
