import 'server-only';
import { getToken, revokeToken, startAuthorization, type ConnectTokenParams } from '@vercel/connect';
import { vercelProductionOrigin } from './config.ts';
import { googleConnectorUid, studioCalendarId } from './integration-settings.ts';
import { isEnquiryId, studioDate } from './studio.ts';

const scope = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
export const googleCalendarFreeBusyScope = 'https://www.googleapis.com/auth/calendar.events.freebusy';
const displayLimit = 8;

export function googleCalendarConfig() {
  const origin = vercelProductionOrigin();
  const connector = googleConnectorUid(process.env.STUDIO_GOOGLE_CALENDAR_CONNECTOR ?? '');
  const owner = process.env.STUDIO_GOOGLE_CALENDAR_OWNER;
  const calendar = studioCalendarId(process.env.STUDIO_GOOGLE_CALENDAR_ID ?? '');
  return origin && connector && isEnquiryId(owner) && calendar
    ? { connector, owner, calendar, callbackUrl: `${origin}/integrations?calendar=returned` } : null;
}

type CalendarConnection = NonNullable<ReturnType<typeof googleCalendarConfig>>;

function readScope(config: CalendarConnection): ConnectTokenParams {
  return { subject: { type: 'user', id: config.owner }, scopes: [scope] };
}

export async function authorizeGoogleCalendar(config: CalendarConnection) {
  const { url } = await startAuthorization(config.connector, { ...readScope(config), scopes: [scope, googleCalendarFreeBusyScope] }, {
    callbackUrl: config.callbackUrl, expiresInMs: 15 * 60_000
  });
  const consent = new URL(url);
  if (!['https://connect.vercel.com', 'https://accounts.google.com'].includes(consent.origin) || consent.username || consent.password) {
    throw new Error('Unexpected Google authorisation URL');
  }
  return consent.href;
}

export async function disconnectGoogleCalendar(config: CalendarConnection) {
  await revokeToken(config.connector, { subject: readScope(config).subject });
}

export interface CalendarAppointment {
  id: string;
  title: string;
  start: string;
  allDay: boolean;
}

function appointment(raw: unknown): CalendarAppointment | null {
  if (!raw || typeof raw !== 'object') return null;
  const event = raw as { id?: unknown; summary?: unknown; status?: unknown; visibility?: unknown;
    start?: { date?: unknown; dateTime?: unknown } };
  if (typeof event.id !== 'string' || event.status === 'cancelled' ||
      event.visibility === 'private' || event.visibility === 'confidential') return null;
  const title = typeof event.summary === 'string' && event.summary.trim().slice(0, 180) || 'Studio appointment';
  const { date, dateTime } = event.start ?? {};
  if (typeof date === 'string' && studioDate(date)) return { id: event.id, title, start: date, allDay: true };
  if (typeof dateTime === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(dateTime) && Number.isFinite(Date.parse(dateTime))) {
    return { id: event.id, title, start: dateTime, allDay: false };
  }
  return null;
}

export async function upcomingStudioCalendar(config: CalendarConnection, forceRefresh = false): Promise<CalendarAppointment[]> {
  const token = await getToken(config.connector, readScope(config), { forceRefresh });
  const from = new Date();
  const to = new Date(from.getTime() + 30 * 24 * 60 * 60_000);
  const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(config.calendar)}/events`);
  url.search = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone: 'Europe/London',
    eventTypes: 'default', singleEvents: 'true', orderBy: 'startTime', maxResults: '50',
    fields: 'items(id,summary,start,status,visibility)' }).toString();
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Studio calendar unavailable');
  const { items } = await response.json() as { items?: unknown };
  if (items === undefined) return [];
  if (!Array.isArray(items)) throw new Error('Invalid studio calendar response');
  return items.map(appointment).filter((event) => event !== null).slice(0, displayLimit);
}
