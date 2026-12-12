import { requireMember } from '../../../../lib/access';
import { bookingExportFilename, bookingExportIcs, type BookingCalendarExport } from '../../../../lib/booking';
import { isEnquiryId } from '../../../../lib/studio';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404 });
  const { data, error } = await db.rpc('studio_booking_calendar_export', { p_booking: id });
  if (error) return new Response(null, { status: 503 });
  const booking = (Array.isArray(data) ? data[0] : null) as BookingCalendarExport | null;
  if (!booking) return new Response(null, { status: 404 });
  const body = bookingExportIcs(booking);
  if (!body) return new Response(null, { status: 404 });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${bookingExportFilename(booking)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
