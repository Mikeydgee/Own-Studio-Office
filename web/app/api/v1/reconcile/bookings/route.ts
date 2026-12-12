import { withBookingApi } from '../../../../../lib/booking-api';
import { bookingApiError, bookingApiJson, bookingApiView } from '../../../../../lib/booking-api-contract';
import {
  bookingReconcilePage, parseBookingReconcileQuery
} from '../../../../../lib/booking-reconcile';

export const dynamic = 'force-dynamic';

interface ReconcileRow {
  id: string;
  status: string;
  kind: string;
  starts_at: string;
  created_at: string;
  calendar_event_id: string | null;
  cancelled_via: string | null;
  calendar_sync_at: string | null;
  calendar_move_at: string | null;
  updated_at: string;
  snapshot: string;
}

export async function GET(request: Request) {
  return withBookingApi(request, 'bookings:reconcile', async ({ db, ownerId }) => {
    const parsed = parseBookingReconcileQuery(new URL(request.url).searchParams);
    if (!parsed.ok) {
      return bookingApiError(400, 'invalid_input', parsed.problem.message, parsed.problem.field);
    }
    const query = parsed.query;
    const { data, error } = await db.rpc('studio_api_booking_page', {
      p_owner: ownerId,
      p_limit: query.limit,
      p_from: query.from,
      p_to: query.to,
      p_status: query.status,
      p_updated_since: query.updatedSince,
      p_snapshot: query.cursor?.snapshot ?? null,
      p_cursor_updated: query.cursor?.updatedAt ?? null,
      p_cursor_id: query.cursor?.id ?? null
    });
    if (error) return bookingApiError(500, 'database_error', 'Bookings could not be read.');

    const rows = (data ?? []) as ReconcileRow[];
    const page = bookingReconcilePage(
      rows, query.limit, query.cursor?.snapshot ?? new Date().toISOString()
    );
    return bookingApiJson({
      data: rows.slice(0, query.limit).map((row) => bookingApiView(row)),
      pagination: {
        limit: page.limit,
        has_more: page.hasMore,
        next_cursor: page.nextCursor,
        snapshot: page.snapshot
      }
    });
  });
}
