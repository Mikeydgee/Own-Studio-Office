import { withBookingApi } from '../../../../../lib/booking-api';
import { bookingApiError, bookingApiJson } from '../../../../../lib/booking-api-contract';
import {
  parseWebhookDeliveryQuery, webhookDeliveryView, type WebhookDeliverySource
} from '../../../../../lib/webhook-delivery-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return withBookingApi(request, 'webhooks:read', async ({ db, ownerId }) => {
    const parsed = parseWebhookDeliveryQuery(new URL(request.url).searchParams);
    if (!parsed.ok) {
      return bookingApiError(400, 'invalid_input', parsed.problem.message, parsed.problem.field);
    }
    const query = parsed.query;
    const { data, error } = await db.rpc('studio_api_webhook_delivery_page', {
      p_owner: ownerId,
      p_limit: query.limit,
      p_endpoint: query.endpoint,
      p_status: query.status
    });
    if (error) {
      return bookingApiError(500, 'database_error', 'Webhook deliveries could not be read.');
    }
    const rows = (data ?? []) as WebhookDeliverySource[];
    return bookingApiJson({
      data: rows.map(webhookDeliveryView),
      count: rows.length,
      filters: { limit: query.limit, endpoint: query.endpoint, status: query.status }
    });
  });
}
