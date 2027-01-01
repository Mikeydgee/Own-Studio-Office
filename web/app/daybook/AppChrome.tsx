'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity, ArrowLeftRight, ArrowUpRight, BadgeCheck, BellRing, BookOpen, Briefcase, BriefcaseBusiness,
  CalendarDays, Compass, FileText, Gauge, Globe, Handshake, Inbox, LayoutGrid, ListTodo, LogOut, Mail, Menu,
  MessageSquareText, Moon, Package, Plug, Scale, Search, ShieldCheck, Sparkles, Sun, TrendingUp, Users, UsersRound,
  Wallet, X, type LucideIcon
} from 'lucide-react';
import { signOut } from '../auth-actions';
import type { DaybookNav, DaybookPrimaryKey } from './app-nav';
import { AppSearch } from './AppSearch';
import { StudioTour } from './StudioTour';
import { deskThemeCookie, type DeskTheme } from './desk-theme';
import { DeskThemeContext, type DeskThemeControl } from './desk-theme-context';

const MOBILE_ICONS: Partial<Record<DaybookPrimaryKey, LucideIcon>> = {
  today: CalendarDays,
  work: ListTodo,
  projects: BriefcaseBusiness,
  clients: Users
};

const MORE_ICONS: Record<string, LucideIcon> = {
  '/brief': FileText,
  '/approvals': BadgeCheck,
  '/work': ListTodo,
  '/office': UsersRound,
  '/handoffs': ArrowLeftRight,
  '/projects/capacity': Gauge,
  '/customers': Users,
  '/enquiries': Inbox,
  '/questions': MessageSquareText,
  '/follow-ups': BellRing,
  '/bookings': CalendarDays,
  '/projects/decisions': Scale,
  '/follow-ups/promises': Handshake,
  '/finance': Wallet,
  '/sourcing': Package,
  '/growth': TrendingUp,
  '/studio': LayoutGrid,
  '/own.site': Globe,
  '/knowledge': BookOpen,
  '/templates': Mail,
  '/team': UsersRound,
  '/accounts': UsersRound,
  '/integrations': Plug,
  '/studio/ai': Sparkles,
  '/studio/services': Briefcase,
  '/security': ShieldCheck,
  '/ask': Sparkles,
  '/search': Search,
  '/work/activity': Activity
};

const MORE_GROUP_ICONS: Record<string, LucideIcon> = {
  'Work & planning': ListTodo,
  'Clients & projects': Users,
  'Money & orders': Wallet,
  Studio: LayoutGrid,
  Records: Search
};

function emailName(email?: string) {
  if (!email) return null;
  const local = email.split('@')[0] ?? '';
  return local.replace(/[._-]+/g, ' ').trim() || email;
}

/**
 * The Daybook chrome for the real signed-in app: night top bar, paper canvas,
 * plain links and a mobile bottom bar with one More sheet. No page in the
 * studio loses its route; every link comes from the role-aware nav model.
 */
export function AppChrome({ nav, activePrimary, accountEmail, quickAdd, deskTheme, tourPending = false, children }: {
  nav: DaybookNav;
  activePrimary: DaybookPrimaryKey | null;
  accountEmail?: string;
  quickAdd?: ReactNode;
  deskTheme?: DeskTheme;
  tourPending?: boolean;
  children: ReactNode;
}) {
  const [theme, setTheme] = useState<DeskTheme>(deskTheme ?? 'evening');
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourDone, setTourDone] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const tourFootRef = useRef<HTMLButtonElement>(null);
  const tourReturnRef = useRef<'more' | 'footer' | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const searchIconRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  // The server resolves the cookie for each page; keep the state in step.
  useEffect(() => {
    setTheme(deskTheme ?? 'evening');
  }, [deskTheme]);

  // The first-login tour opens by itself once for each member.
  useEffect(() => {
    if (!tourPending || tourDone || tourOpen) return;
    const seen = document.cookie.split('; ').some((part) => part.startsWith('own_desk_tour_seen='));
    if (seen) return;
    const timer = window.setTimeout(() => setTourOpen(true), 500);
    return () => window.clearTimeout(timer);
  }, [tourPending, tourDone, tourOpen]);

  const closeTour = useCallback(() => {
    setTourOpen(false);
    setTourDone(true);
    const source = tourReturnRef.current;
    tourReturnRef.current = null;
    if (source) window.setTimeout(() => {
      (source === 'more' ? moreButtonRef.current : tourFootRef.current)?.focus();
    }, 0);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: DeskTheme = themeRef.current === 'day' ? 'evening' : 'day';
    themeRef.current = next;
    setTheme(next);
    document.cookie = deskThemeCookie(next);
  }, []);
  const themeControl = useMemo<DeskThemeControl>(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    window.setTimeout(() => {
      const trigger = window.matchMedia('(max-width: 980px)').matches ? searchIconRef.current : searchButtonRef.current;
      (trigger ?? searchButtonRef.current)?.focus();
    }, 0);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setMoreOpen(false);
        setSearchOpen((current) => !current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Leaving a page closes any open sheet or palette.
  useEffect(() => {
    setMoreOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  // The More sheet closes when the viewport leaves the phone layout.
  useEffect(() => {
    if (!moreOpen) return;
    const phone = window.matchMedia('(max-width: 980px)');
    const leavePhone = () => { if (!phone.matches) setMoreOpen(false); };
    phone.addEventListener('change', leavePhone);
    return () => phone.removeEventListener('change', leavePhone);
  }, [moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMoreOpen(false);
        window.setTimeout(() => moreButtonRef.current?.focus(), 0);
        return;
      }
      if (event.key !== 'Tab' || !sheetRef.current) return;
      const focusable = Array.from(sheetRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'))
        .filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    sheetRef.current?.querySelector<HTMLElement>('a[href], button:not([disabled])')?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  function closeMore(returnFocus = true) {
    setMoreOpen(false);
    if (returnFocus) window.setTimeout(() => moreButtonRef.current?.focus(), 0);
  }

  const bottomActive = (key: DaybookPrimaryKey) => activePrimary === key;

  return <DeskThemeContext.Provider value={themeControl}>
  <div className="daybook db-app" data-desk-theme={theme}>
    <a className="db-skip" href="#db-main">Skip to workspace</a>

    <header className="db-top">
      <div className="db-top-inner">
        <Link className="db-brand" href="/" aria-label="Own. Studio Desk home">
          <img src={theme === 'day' ? '/own-light.png' : '/own-dark.png'} alt="Own. Interior Design" width={1200} height={406} />
          <span className="db-brand-name">Studio Desk</span>
        </Link>
        <nav className="db-nav" aria-label="Primary">
          {nav.primary.map((item) => <Link
            key={item.key}
            href={item.href}
            data-tour={item.key}
            aria-current={activePrimary === item.key ? 'page' : undefined}
          >{item.label}</Link>)}
        </nav>
        <div className="db-top-tools">
          <button
            type="button"
            className="db-mode-top"
            onClick={toggleTheme}
            aria-label="Dark mode"
            aria-pressed={theme === 'evening'}
            title={theme === 'evening' ? 'Dark mode is on. Switch to day light.' : 'Dark mode is off. Switch to evening.'}
          >
            {theme === 'evening' ? <Moon size={15} aria-hidden="true" /> : <Sun size={15} aria-hidden="true" />}
            <span className="db-mode-name">Dark mode</span>
            <span className="db-switch" data-on={theme === 'evening'} aria-hidden="true"><i /></span>
          </button>
          <button
            ref={searchButtonRef}
            type="button"
            className="db-search-trigger"
            onClick={() => { setMoreOpen(false); setSearchOpen(true); }}
            aria-label="Search or ask Robin K"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
          >
            <Search size={15} aria-hidden="true" />
            <span>Search or ask Robin</span>
            <kbd aria-hidden="true">⌘K</kbd>
          </button>
          <button
            ref={searchIconRef}
            type="button"
            className="db-top-search-icon"
            onClick={() => { setMoreOpen(false); setSearchOpen(true); }}
            aria-label="Search or ask Robin"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
          >
            <Search size={19} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>

    <main id="db-main" className="db-main" tabIndex={-1}>
      {children}
    </main>

    <footer className="db-footer">
      <p>Own. Interior Design <span aria-hidden="true">·</span> Studio Desk</p>
      <div className="db-foot-meta">
        <span>Private workspace{accountEmail ? <><span aria-hidden="true"> · </span>{accountEmail}</> : null}</span>
        {accountEmail && <button
          ref={tourFootRef}
          type="button"
          className="db-foot-tour"
          onClick={() => { tourReturnRef.current = 'footer'; setTourOpen(true); }}
        ><Compass size={13} aria-hidden="true" /> Take the tour</button>}
        {accountEmail && <form action={signOut}>
          <button type="submit" className="db-foot-signout"><LogOut size={13} aria-hidden="true" /> Sign out</button>
        </form>}
      </div>
    </footer>

    {quickAdd}

    <nav className="db-bottom-nav" aria-label="Primary mobile">
      {nav.mobile.map((item) => {
        const Icon = MOBILE_ICONS[item.key];
        return <Link
          key={item.key}
          href={item.href}
          data-tour={item.key}
          aria-current={bottomActive(item.key) ? 'page' : undefined}
        >
          {Icon && <Icon size={19} strokeWidth={1.65} aria-hidden="true" />}
          <span>{item.label}</span>
        </Link>;
      })}
      {nav.owner && <Link
        href="/ask"
        prefetch={false}
        aria-current={pathname === '/ask' ? 'page' : undefined}
      >
        <MessageSquareText size={19} strokeWidth={1.65} aria-hidden="true" />
        <span>Chat</span>
      </Link>}
      <button
        ref={moreButtonRef}
        type="button"
        className="db-bottom-more"
        data-tour="more"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        aria-current={bottomActive('money') || bottomActive('studio') ? 'page' : undefined}
        onClick={() => setMoreOpen(true)}
      >
        <Menu size={19} strokeWidth={1.65} aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>

    {searchOpen && <AppSearch jumps={nav.jumps} askRobin={nav.owner} onClose={closeSearch} />}

    {moreOpen && <div className="db-sheet-backdrop" onClick={() => closeMore()}>
      <div
        className="db-sheet db-more-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="More pages"
        ref={sheetRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="db-more-head">
          <div>
            <p className="db-eyebrow">Studio Desk</p>
            <h2 className="db-more-title">All pages<span className="db-period" aria-hidden="true" /></h2>
          </div>
          <button type="button" className="db-icon-btn" onClick={() => closeMore()} aria-label="Close menu"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="db-more-body">
          <button
            type="button"
            className="db-more-search"
            onClick={() => { setMoreOpen(false); setSearchOpen(true); }}
          >
            <Search size={16} aria-hidden="true" />
            <span>Search or ask Robin</span>
            <kbd aria-hidden="true">⌘K</kbd>
          </button>
          <button
            type="button"
            className="db-more-mode"
            onClick={toggleTheme}
            aria-label="Dark mode"
            aria-pressed={theme === 'evening'}
          >
            <span className="db-more-mode-icon" aria-hidden="true">{theme === 'evening' ? <Moon size={16} /> : <Sun size={16} />}</span>
            <span className="db-more-mode-copy">
              <strong>Dark mode</strong>
              <small>{theme === 'evening' ? 'Evening is on. Tap for day light.' : 'Day light is on. Tap for evening.'}</small>
            </span>
            <span className="db-switch" data-on={theme === 'evening'} aria-hidden="true"><i /></span>
          </button>
          {accountEmail && <button
            type="button"
            className="db-more-mode db-more-tour"
            onClick={() => {
              setMoreOpen(false);
              tourReturnRef.current = 'more';
              window.setTimeout(() => setTourOpen(true), 0);
            }}
          >
            <span className="db-more-mode-icon" aria-hidden="true"><Compass size={16} /></span>
            <span className="db-more-mode-copy">
              <strong>Take the tour</strong>
              <small>See the main areas of Studio Desk again.</small>
            </span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>}
          {nav.more.map((group, index) => {
            const GroupIcon = MORE_GROUP_ICONS[group.label] ?? LayoutGrid;
            return <section key={group.label} className="db-more-group" aria-labelledby={`more-group-${index}`}>
              <header className="db-more-group-head">
                <span className="db-more-group-num" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <GroupIcon size={15} strokeWidth={1.7} aria-hidden="true" />
                <h3 id={`more-group-${index}`}>{group.label}</h3>
                <span className="db-more-group-count">{group.items.length} pages</span>
              </header>
              <ul className="db-more-links">
                {group.items.map((item) => {
                  const Icon = MORE_ICONS[item.href] ?? ArrowUpRight;
                  return <li key={`${group.label}-${item.href}-${item.label}`}>
                    <Link href={item.href} className="db-more-link" onClick={() => closeMore(false)}>
                      <span className="db-more-link-icon" aria-hidden="true"><Icon size={15} strokeWidth={1.7} /></span>
                      <span className="db-more-link-label">{item.label}</span>
                    </Link>
                  </li>;
                })}
              </ul>
            </section>;
          })}
        </div>
        <footer className="db-more-foot">
          {accountEmail && <p className="db-sheet-account">{emailName(accountEmail)}<span>{accountEmail}</span></p>}
          <form action={signOut}>
            <button type="submit" className="db-link db-sheet-signout"><LogOut size={14} aria-hidden="true" /> Sign out</button>
          </form>
        </footer>
      </div>
    </div>}

    {tourOpen && <StudioTour owner={nav.owner} onClose={closeTour} />}
  </div>
  </DeskThemeContext.Provider>;
}
