import type { SupabaseClient } from '@supabase/supabase-js';

export const bookingDiaryViews = {
  requests: 'Requests',
  upcoming: 'Upcoming',
  history: 'Past and cancelled',
  sync: 'Calendar repairs'
} as const;
export type BookingDiaryView = keyof typeof bookingDiaryViews;
export const bookingDiaryPageSize = 25;

export interface BookingDiaryRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
  status: 'pending' | 'confirmed' | 'cancelled';
  calendar_event_id: string | null;
  task_id: string | null;
  requested_starts_at: string | null;
  reschedule_status: string | null;
  cancelled_via: string | null;
  calendar_cleanup_status: string | null;
  calendar_move_status: string | null;
  calendar_sync_reason: string | null;
  calendar_sync_at: string | null;
  calendar_move_at: string | null;
  calendar_sync_attempt_at: string | null;
}

const columns = 'id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,task_id,requested_starts_at,reschedule_status,cancelled_via,calendar_cleanup_status,calendar_move_status,calendar_sync_reason,calendar_sync_at,calendar_move_at,calendar_sync_attempt_at';
const requests = 'status.eq.pending,and(status.eq.confirmed,reschedule_status.eq.requested)';
/** Keep this in step with studio_booking_calendar_sync_claim_all and bookingCalendarSync. */
const repairs = 'and(status.eq.confirmed,or(calendar_event_id.is.null,calendar_move_status.in.(failed,not_configured,pending))),and(status.eq.cancelled,calendar_event_id.not.is.null)';

export function bookingDiaryHref(view: BookingDiaryView, page = 1) {
  return `/bookings?view=${view}${page > 1 ? `&page=${page}` : ''}#booking-diary`;
}

/** Reads the selected page and independent counts; no diary total comes from a bounded list. */
export async function readBookingDiary(
  db: SupabaseClient, input: { view?: string; page?: string }, now = new Date()
) {
  const [requestTotal, repairTotal] = await Promise.all([
    db.from('studio_bookings').select('id', { count: 'exact', head: true }).or(requests),
    db.from('studio_bookings').select('id', { count: 'exact', head: true }).or(repairs)
  ]);
  const requestCount = requestTotal.error ? null : requestTotal.count;
  const repairCount = repairTotal.error ? null : repairTotal.count;
  const view = typeof input.view === 'string' && Object.hasOwn(bookingDiaryViews, input.view)
    ? input.view as BookingDiaryView : (requestCount ?? 0) > 0 ? 'requests' : 'upcoming';
  const page = typeof input.page === 'string' && /^[1-9]\d{0,5}$/.test(input.page) ? Number(input.page) : 1;
  const first = (page - 1) * bookingDiaryPageSize;
  const cutoff = now.toISOString();
  let query = db.from('studio_bookings').select(columns, { count: 'exact' });
  if (view === 'requests') query = query.or(requests);
  else if (view === 'sync') query = query.or(repairs);
  else if (view === 'history') query = query.or(`status.eq.cancelled,and(status.eq.confirmed,starts_at.lt.${cutoff})`);
  else query = query.eq('status', 'confirmed').gte('starts_at', cutoff);

  const ascending = view !== 'history';
  const { data, count, error } = await query.order('starts_at', { ascending }).order('id', { ascending })
    .range(first, first + bookingDiaryPageSize - 1);
  return {
    view, page, requestCount, repairCount, error,
    rows: (data ?? []) as BookingDiaryRow[],
    total: error ? null : count,
    hasNext: !error && count !== null && count > first + bookingDiaryPageSize
  };
}
