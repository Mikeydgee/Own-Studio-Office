import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, BookOpen, ChevronDown, Inbox, CalendarClock, CalendarDays, FileText, Globe, Plug, LogOut, BriefcaseBusiness, LayoutGrid, ListTodo, Mail, MessageCircleQuestion, MessagesSquare, PackageSearch, ReceiptText, Search, Send, Settings, ShieldCheck, TrendingUp, Users } from 'lucide-react';
import { Suspense, type ReactNode } from 'react';
import { londonToday } from '../lib/growth';
import { loadNavBadges, type NavBadges } from '../lib/nav-badges';
import { sessionClient } from '../lib/supabase';
import { signOut } from './auth-actions';
import { QuickAdd } from './quick-add/view';
import { RegisterStudioWorker } from './register-studio-worker';
import { OwnerNoticeBar } from './notifications/notice-bar';
import { SearchShortcut } from './search-shortcut';
import { MichaelChatPanel } from './michael-chat/panel';
import { showRobinHome } from '../lib/robin-home';
import { RememberWorkspace } from './workspace-return';
import { MobileNav, type MobileNavItem } from './mobile-nav';
import { navigationFor } from '../lib/navigation';

export function Wordmark() {
  return <div className="brand">
    <Image src="/wordmark.png" alt="Own." width={76} height={19} priority />
    <span>Studio Desk</span>
  </div>;
}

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

export async function Shell({ active, owner, preview, email, viewer, inlineChat = false, focusedQueue = false, returnKey, children }: {
  active: 'desk' | 'work-queue' | 'today' | 'brief' | 'office' | 'team' | 'handoffs' | 'enquiries' | 'questions' | 'follow-ups' | 'projects' | 'finance' | 'sourcing' | 'bookings' | 'growth' | 'customers' | 'search' | 'knowledge' | 'templates' | 'own-site' | 'integrations' | 'security' | 'approvals' | 'studio-ai' | 'studio-services' | 'capacity'; owner: boolean; preview?: boolean; email?: string; viewer?: string; inlineChat?: boolean; focusedQueue?: boolean; returnKey?: string; children: ReactNode;
}) {
  const badges: NavBadges = preview ? {} : await loadNavBadges();
  const account = !preview && (!email || !viewer) ? await signedInAccount() : undefined;
  const accountEmail = email ?? account?.email;
  const accountId = viewer ?? account?.uid;
  const robinPilot = !preview && showRobinHome(owner, process.env.STUDIO_ROBIN_HOME_ENABLED, {});
  const activeItem = active;
  const navRouteId = active === 'desk' ? 'today' : active === 'work-queue' ? 'work' : active === 'brief' ? 'today' : active;
  const nav = navigationFor({ uid: accountId ?? 'preview', role: owner ? 'owner' : 'staff', enabled: true, aal: 'aal2' }, navRouteId, returnKey ?? null, { env: process.env });
  const navAllowed = new Set(nav.ok ? nav.destinations.flatMap((destination) => destination.children).flatMap((child) => child.routeIds) : []);
  const canOpen = (routeId: string) => navAllowed.has(routeId);
  const items = [
    ...(robinPilot ? [
      { key: 'desk', label: 'Desk', icon: CalendarDays, path: '/' },
      { key: 'work-queue', label: 'Work', icon: ListTodo, path: '/?view=queue' }
    ] : [{ key: 'today', label: inlineChat ? 'Desk' : 'Today',
      icon: CalendarDays, path: preview ? '/preview' : '/' }]),
    ...(owner ? [{ key: 'brief' as const, label: 'Studio brief', icon: FileText, path: preview ? '/preview?view=brief' : '/brief' }] : []),
    ...(!preview && owner && canOpen('approvals') ? [{ key: 'approvals' as const, label: 'Approvals', icon: ListTodo, path: '/approvals' }] : []),
    ...(!preview && canOpen('capacity') ? [{ key: 'capacity' as const, label: 'Capacity', icon: CalendarClock, path: '/projects/capacity' }] : []),
    { key: 'office', label: 'Office', icon: LayoutGrid, path: preview ? '/preview?view=office' : '/office' },
    ...(owner && !preview ? [{ key: 'team' as const, label: 'Team', icon: MessagesSquare, path: '/team' }] : []),
    ...(!preview ? [{ key: 'bookings' as const, label: 'Bookings', icon: CalendarClock, path: '/bookings' }] : []),
    { key: 'enquiries', label: 'Enquiries', icon: Inbox, path: preview ? '/preview?view=enquiries' : '/enquiries' },
    ...(owner ? [{ key: 'questions' as const, label: 'Questions', icon: MessageCircleQuestion, path: preview ? '/preview?view=questions' : '/questions' }] : []),
    ...(owner ? [{ key: 'follow-ups' as const, label: 'Follow-ups', icon: Send, path: preview ? '/preview?view=follow-ups' : '/follow-ups' }] : []),
    { key: 'projects', label: 'Projects', icon: BriefcaseBusiness, path: preview ? '/preview?view=projects' : '/projects' },
    ...(!preview ? [{ key: 'finance' as const, label: owner ? 'Finance' : 'Expenses', icon: ReceiptText, path: '/finance' }] : []),
    ...(!preview ? [{ key: 'sourcing' as const, label: 'Procurement', icon: PackageSearch, path: '/sourcing' }] : []),
    ...(owner ? [{ key: 'growth' as const, label: 'Growth', icon: TrendingUp, path: preview ? '/preview?view=growth' : '/growth' }] : []),
    ...(owner ? [{ key: 'customers' as const, label: preview ? 'Customers' : 'Clients', icon: Users, path: preview ? '/preview?view=customer' : '/customers' }] : []),
    ...(!preview ? [{ key: 'knowledge' as const, label: 'Knowledge', icon: BookOpen, path: '/knowledge' }] : []),
    ...(!preview ? [{ key: 'templates' as const, label: 'Templates', icon: Mail, path: '/templates' }] : []),
    ...(owner && !preview ? [{ key: 'own-site', label: 'own.site', icon: Globe, path: '/own.site' }] : []),
    ...(!preview && owner && canOpen('studio-ai') ? [{ key: 'studio-ai' as const, label: 'AI controls', icon: Settings, path: '/studio/ai' }] : []),
    ...(!preview && owner && canOpen('studio-services') ? [{ key: 'studio-services' as const, label: 'Services & pricing', icon: FileText, path: '/studio/services' }] : []),
    ...(owner ? [{ key: 'integrations', label: 'Integrations', icon: Plug, path: preview ? '/preview?view=integrations' : '/integrations' }] : []),
    ...(!preview ? [{ key: 'security' as const, label: 'Security', icon: ShieldCheck, path: '/security' }] : [])
  ];
  const byKey = new Map(items.map((item) => [item.key, item]));
  const pick = (keys: readonly string[]) => keys.flatMap((key) => {
    const item = byKey.get(key);
    return item ? [item] : [];
  });
  const ownerPrimary = ['desk', 'work-queue', 'projects', 'customers'];
  const primary = pick(robinPilot ? ownerPrimary : ['today', 'office', 'projects']);
  const phonePrimary = pick(robinPilot ? ownerPrimary : preview ? ['today'] : ['today', 'projects']);
  // One tools drawer, with headings for scanning rather than more expandable menus.
  const toolGroups = [
    { label: 'Studio work', keys: ['brief', 'approvals', 'capacity', 'office', 'team', 'bookings', 'enquiries', 'questions', 'follow-ups'] },
    { label: 'Money and orders', keys: ['finance', 'sourcing', 'growth'] },
    { label: 'Studio records', keys: ['customers', 'knowledge', 'templates', 'own-site'] },
    { label: 'Settings', keys: ['studio-ai', 'studio-services', 'integrations', 'security'] }
  ];
  const groupsFor = (pinned: typeof items) => toolGroups
    .map(({ label, keys }) => ({ label, items: pick(keys).filter((item) => !pinned.includes(item)) }))
    .filter((group) => group.items.length > 0);
  const desktopTools = groupsFor(primary);
  // Today's legacy badge aggregates unrelated reviews and follow-ups; it is not a Work count.
  const countFor = (key: string) => key === 'work-queue' ? 0 : (badges[key] ?? 0);
  const badge = (count: number) => count > 0 &&
    <span className="nav-badge" aria-hidden="true">{count > 9 ? '9+' : count}</span>;
  const mobileItem = (item: (typeof items)[number]): MobileNavItem => ({
    key: item.key, label: item.label, path: item.path, badge: countFor(item.key)
  });
  const phoneTools = groupsFor(phonePrimary).map(({ label, items }) => ({ label, items: items.map(mobileItem) }));
  const navLink = (item: (typeof items)[number]) => {
    const count = countFor(item.key);
    return <Link className="nav-link" aria-current={activeItem === item.key ? 'page' : undefined} key={item.key} href={item.path}
      aria-label={count ? `${item.label}, ${count} waiting` : undefined}>
      <item.icon aria-hidden size={17} strokeWidth={1.65} /><span>{item.label}</span>{badge(count)}
    </Link>;
  };
  return <div className={`shell${inlineChat ? ' robin-home-shell' : owner && !preview && !focusedQueue ? ' has-chat' : ''}`}>
    {!preview && <RegisterStudioWorker />}
    <SearchShortcut preview={preview} />
    {!preview && accountId && <Suspense fallback={null}><RememberWorkspace viewer={accountId} owner={owner} /></Suspense>}
    {!preview && !inlineChat && !focusedQueue && <QuickAdd owner={owner} today={londonToday()} />}
    <a className="skip-link" href="#main">Skip to workspace</a>
    <MobileNav primary={phonePrimary.map(mobileItem)} groups={phoneTools}
      active={activeItem} email={accountEmail} preview={preview} compact={robinPilot} />
    <aside className="sidebar">
      <Link className="brand-link" href={preview ? '/preview' : '/'} aria-label="Own. Studio Desk home"><Wordmark /></Link>
      <form className="sidebar-search" action={preview ? '/preview' : '/search'} method="get" role="search">
        {preview && <input type="hidden" name="view" value="search" />}
        <Search size={15} aria-hidden />
        <input name="q" type="search" maxLength={80} placeholder="Search the Desk" aria-label="Search the Desk" />
      </form>
      <nav aria-label="Workspace">
        {primary.map(navLink)}
        {desktopTools.length > 0 && <details className="nav-group nav-tools"
          open={desktopTools.some((group) => group.items.some((item) => item.key === activeItem))}>
          <summary><Settings aria-hidden size={17} strokeWidth={1.65} /><span>Studio tools</span>
            <ChevronDown className="nav-chevron" aria-hidden size={14} />
          </summary>
          <div className="nav-group-links">
            {desktopTools.map(({ label, items }) => <section className="nav-tool-section" key={label} aria-label={label}>
              <p className="nav-tool-heading">{label}</p>
              {items.map(navLink)}
            </section>)}
          </div>
        </details>}
      </nav>
      <div className="sidebar-footer">
        <p>Own. Interior Design</p>
        <a href="https://www.own-id.co.uk/" target="_blank" rel="noreferrer">Studio website <ArrowUpRight size={13} aria-hidden /></a>
        {!preview && <>
          <div className="sidebar-account">
            {accountEmail && <p className="sidebar-account-email">{accountEmail}</p>}
          </div>
          <form action={signOut}>
            <button className="quiet sign-out"><LogOut size={15} aria-hidden /> Sign out</button>
          </form>
        </>}
      </div>
    </aside>
    <main id="main" className="workspace" tabIndex={-1}>
      {preview && <p className="notice">Sample workspace</p>}
      {owner && !preview && !focusedQueue && <OwnerNoticeBar />}
      {!preview && nav.back && <Link className="text-link" href={nav.back.href}>{nav.back.label}</Link>}
      {children}
    </main>
    {owner && !preview && !inlineChat && !focusedQueue && <MichaelChatPanel />}
  </div>;
}

export function AuthShell({ children }: { children: ReactNode }) {
  return <main className="auth-shell">
    <div className="auth-brand"><Wordmark /><p>Own. Interior Design</p></div>
    <div className="auth-content">{children}</div>
  </main>;
}
