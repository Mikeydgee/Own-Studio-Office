export interface BookingClosure {
  closed_on: string;
  note: string | null;
}

export interface BookingClosureRead {
  dates: string[];
  closures: BookingClosure[];
  unavailable: boolean;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date in YYYY-MM-DD form. */
export function isClosureDate(value: unknown): value is string {
  if (typeof value !== 'string' || !isoDate.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function normalizeClosureDates(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter(isClosureDate))].sort();
}

const closureDayFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
});

export function formatClosureDay(value: string) {
  return isClosureDate(value) ? closureDayFormat.format(new Date(`${value}T12:00:00Z`)) : value;
}

// A project without the optional closure table behaves as if it has no closure
// dates. Any other read failure stays unavailable so closed days are never offered.
function closureTableMissing(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  return /studio_booking_closures/.test(error.message ?? '')
    && /does not exist|could not find the table|schema cache/i.test(error.message ?? '');
}

/**
 * Read owner closure dates from the booking diary. A read error is reported
 * as unavailable so the booking page never offers a closed day as open.
 */
export async function loadBookingClosures(
  db: { from: (table: string) => any }
): Promise<BookingClosureRead> {
  try {
    const { data, error } = await db.from('studio_booking_closures')
      .select('closed_on,note').order('closed_on', { ascending: true }).limit(400);
    if (error) {
      return closureTableMissing(error)
        ? { dates: [], closures: [], unavailable: false }
        : { dates: [], closures: [], unavailable: true };
    }
    if (!Array.isArray(data)) return { dates: [], closures: [], unavailable: true };
    const closures = data.flatMap((row: any) => isClosureDate(row?.closed_on)
      ? [{ closed_on: row.closed_on, note: typeof row.note === 'string' ? row.note : null }]
      : []);
    return { dates: closures.map((row) => row.closed_on), closures, unavailable: false };
  } catch {
    return { dates: [], closures: [], unavailable: true };
  }
}
