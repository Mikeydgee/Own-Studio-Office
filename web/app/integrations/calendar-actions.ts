'use server';

import { redirect } from 'next/navigation';
import { bookingBusy } from '../../lib/calendar-booking';
import { requireMember } from '../../lib/access';
import { authorizeGoogleCalendar, disconnectGoogleCalendar, googleCalendarConfig, upcomingStudioCalendar } from '../../lib/google-calendar';

function back(notice: string): never {
  redirect(`/integrations?calendar=${notice}`);
}

async function requireCalendarOwner() {
  const { owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const config = googleCalendarConfig();
  if (!config || config.owner !== uid) back('setup');
  return config;
}

export async function connectCalendar() {
  const config = await requireCalendarOwner();
  const url = await authorizeGoogleCalendar(config).catch(() => null);
  if (!url) back('unavailable');
  redirect(url);
}

export async function checkCalendar() {
  const config = await requireCalendarOwner();
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const [events, availability] = await Promise.allSettled([
    upcomingStudioCalendar(config, true),
    bookingBusy(config, now.toISOString(), tomorrow.toISOString(), true)
  ]);
  back(events.status === 'rejected' ? 'unavailable' : availability.status === 'rejected' ? 'availability-unavailable' : 'connected');
}

export async function revokeCalendar() {
  const config = await requireCalendarOwner();
  const revoked = await disconnectGoogleCalendar(config).then(() => true, () => false);
  back(revoked ? 'revoked' : 'revoke-failed');
}
