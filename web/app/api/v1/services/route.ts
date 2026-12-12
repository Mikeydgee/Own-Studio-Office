import { withBookingApi } from '../../../../lib/booking-api';
import { bookingApiJson } from '../../../../lib/booking-api-contract';
import { BOOKING_SERVICES } from '../../../../lib/booking';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return withBookingApi(request, 'services:read', async () =>
    bookingApiJson({ data: BOOKING_SERVICES, count: BOOKING_SERVICES.length }));
}
