import { withBookingApi } from '../../../../../../lib/booking-api';
import { bookingApiError, bookingApiJson } from '../../../../../../lib/booking-api-contract';
import { isEnquiryId } from '../../../../../../lib/studio';
import { webhookDeliveryView, type WebhookDeliverySource } from '../../../../../../lib/webhook-delivery-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBookingApi(request, 'webhooks:read', async ({ db, ownerId }) => {
    const { id } = await params;
    if (!isEnquiryId(id)) {
      return bookingApiError(400, 'invalid_input', 'The delivery id must be a UUID.', 'id');
    }
    const { data, error } = await db.rpc('studio_api_webhook_delivery_read', {
      p_owner: ownerId, p_delivery: id
    });
    if (error) {
      return bookingApiError(500, 'database_error', 'The webhook delivery could not be read.');
    }
    const row = (data as WebhookDeliverySource[] | null)?.[0];
    if (!row) {
      return bookingApiError(404, 'not_found', 'No webhook delivery has that id.');
    }
    return bookingApiJson({ data: webhookDeliveryView(row) });
  });
}
