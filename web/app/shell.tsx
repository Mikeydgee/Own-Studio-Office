import { cookies } from 'next/headers';
import { Suspense, type ReactNode } from 'react';
import { londonToday } from '../lib/growth';
import { sessionClient } from '../lib/supabase';
import { QuickAdd } from './quick-add/view';
import { RegisterStudioWorker } from './register-studio-worker';
import { OwnerNoticeBar } from './notifications/notice-bar';
import { RememberWorkspace } from './workspace-return';
import { navigationFor } from '../lib/navigation';
import { AppChrome } from './daybook/AppChrome';
import { buildAppNav, primaryForActive, type DaybookPrimaryKey } from './daybook/app-nav';
import type { RolloutSession } from '../lib/rollout/shared.ts';
import { DESK_THEME_COOKIE, resolveDeskTheme, type DeskTheme } from './daybook/desk-theme';
import { AuthFrame } from './auth-frame';

export { Wordmark } from './auth-frame';

async function signedInAccount() {
  try {
    const db = await sessionClient();
    const { data } = await db.auth.getClaims();
    return { email: typeof data?.claims?.email === 'string' ? data.claims.email : undefined,
      uid: typeof data?.claims?.sub === 'string' ? data.claims.sub : undefined };
  } catch {
    return undefined;
  }
}

async function tourPendingFor(uid: string) {
  try {
    const db = await sessionClient();
    const { data, error } = await db.from('studio_members').select('tour_seen_at')
      .eq('user_id', uid).eq('enabled', true).maybeSingle();
    return !error && data != null && data.tour_seen_at == null;
  } catch {
    return false;
  }
}

const ACTIVE_ROUTE_IDS: Record<string, string> = {
  desk: 'today', today: 'today', brief: 'today', approvals: 'approvals', 'work-queue': 'work',
  office: 'office', handoffs: 'work', projects: 'projects', capacity: 'capacity', customers: 'customers',
  enquiries: 'enquiries', questions: 'questions', 'follow-ups': 'follow-ups', bookings: 'bookings',
  finance: 'finance', sourcing: 'sourcing', growth: 'growth', knowledge: 'knowledge', templates: 'templates',
  team: 'team', 'own-site': 'own-site', integrations: 'integrations', 'studio-ai': 'studio-ai',
  'studio-services': 'studio-services', security: 'security', accounts: 'accounts', studio: 'studio', search: 'today'
};

/**
 * The signed-in workspace shell. Every real page passes an `active` key and
 * receives the Daybook chrome around its own server-rendered content.
 */
export async function Shell({ active, owner, preview, email, viewer, inlineChat = false, focusedQueue = false, returnKey, deskTheme, children }: {
  active: 'desk' | 'work-queue' | 'today' | 'brief' | 'office' | 'team' | 'handoffs' | 'enquiries' | 'questions' | 'follow-ups' | 'projects' | 'finance' | 'sourcing' | 'bookings' | 'growth' | 'customers' | 'search' | 'knowledge' | 'templates' | 'own-site' | 'integrations' | 'security' | 'accounts' | 'approvals' | 'studio-ai' | 'studio-services' | 'capacity' | 'studio' | 'ask'; owner: boolean; preview?: boolean; email?: string; viewer?: string; inlineChat?: boolean; focusedQueue?: boolean; returnKey?: string; deskTheme?: DeskTheme; children: ReactNode;
}) {
  const account = !preview && (!email || !viewer) ? await signedInAccount() : undefined;
  const accountEmail = email ?? account?.email;
  const accountId = viewer ?? account?.uid;
  const role = owner ? 'owner' as const : 'staff' as const;
  const session: RolloutSession = { uid: accountId ?? 'preview', role, enabled: true, aal: 'aal2' };
  const navSession = preview ? null : navigationFor(session, ACTIVE_ROUTE_IDS[active] ?? 'today', returnKey ?? null, { env: process.env });
  const allowed = preview ? null : navSession?.ok
    ? new Set(navSession.destinations.flatMap((destination) => destination.children).flatMap((child) => child.routeIds))
    : null;
  const nav = buildAppNav({ owner, allowed });
  const activePrimary: DaybookPrimaryKey | null = preview ? null : primaryForActive(active);
  // Every signed-in page follows the same Day light / Evening cookie as Today.
  const theme: DeskTheme = deskTheme ?? resolveDeskTheme((await cookies()).get(DESK_THEME_COOKIE)?.value);
  // New members see the first-login tour once; existing members keep their workspace as it is.
  const tourPending = !preview && accountId ? await tourPendingFor(accountId) : false;

  return <AppChrome nav={nav} activePrimary={activePrimary} accountEmail={accountEmail} deskTheme={theme} tourPending={tourPending}
    quickAdd={!preview && !inlineChat && !focusedQueue ? <QuickAdd owner={owner} today={londonToday()} /> : undefined}>
    {!preview && <RegisterStudioWorker />}
    {!preview && accountId && <Suspense fallback={null}><RememberWorkspace viewer={accountId} owner={owner} /></Suspense>}
    {owner && !preview && <OwnerNoticeBar />}
    {children}
  </AppChrome>;
}

export async function AuthShell({ layout = 'sheet', children }: { layout?: 'sheet' | 'page'; children: ReactNode }) {
  const theme = resolveDeskTheme((await cookies()).get(DESK_THEME_COOKIE)?.value);
  return <AuthFrame theme={theme} layout={layout}>{children}</AuthFrame>;
}

