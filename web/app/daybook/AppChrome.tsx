'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowUpRight, BriefcaseBusiness, CalendarDays, ListTodo, LogOut, Menu, Search, Users, X, type LucideIcon
} from 'lucide-react';
import { signOut } from '../auth-actions';
import type { DaybookNav, DaybookPrimaryKey } from './app-nav';
import { AppSearch } from './AppSearch';

const MOBILE_ICONS: Partial<Record<DaybookPrimaryKey, LucideIcon>> = {
  today: CalendarDays,
  work: ListTodo,
  projects: BriefcaseBusiness,
  clients: Users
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
export function AppChrome({ nav, activePrimary, accountEmail, quickAdd, children }: {
  nav: DaybookNav;
  activePrimary: DaybookPrimaryKey | null;
  accountEmail?: string;
  quickAdd?: ReactNode;
  children: ReactNode;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const searchIconRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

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

  return <div className="daybook db-app">
    <a className="db-skip" href="#db-main">Skip to workspace</a>

    <header className="db-top">
      <div className="db-top-inner">
        <Link className="db-brand" href="/" aria-label="Own. Studio Desk home">
          <img src="/wordmark.png" alt="Own." width={64} height={16} />
          <span className="db-brand-name">Studio Desk</span>
        </Link>
        <nav className="db-nav" aria-label="Primary">
          {nav.primary.map((item) => <Link
            key={item.key}
            href={item.href}
            aria-current={activePrimary === item.key ? 'page' : undefined}
          >{item.label}</Link>)}
        </nav>
        <div className="db-top-tools">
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
          aria-current={bottomActive(item.key) ? 'page' : undefined}
        >
          {Icon && <Icon size={19} strokeWidth={1.65} aria-hidden="true" />}
          <span>{item.label}</span>
        </Link>;
      })}
      <button
        ref={moreButtonRef}
        type="button"
        className="db-bottom-more"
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
        className="db-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="More pages"
        ref={sheetRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="db-sheet-head">
          <strong>More</strong>
          <button type="button" className="db-icon-btn" onClick={() => closeMore()} aria-label="Close menu"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="db-sheet-body">
          {nav.more.map((group) => <section key={group.label} className="db-sheet-group" aria-label={group.label}>
            <p className="db-sheet-group-title">{group.label}</p>
            {group.items.map((item) => <Link
              key={`${group.label}-${item.href}-${item.label}`}
              href={item.href}
              className="db-sheet-link"
              onClick={() => closeMore(false)}
            >
              <span>
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </Link>)}
          </section>)}
        </div>
        <footer className="db-sheet-foot">
          {accountEmail && <p className="db-sheet-account">{emailName(accountEmail)}<span>{accountEmail}</span></p>}
          <form action={signOut}>
            <button type="submit" className="db-link db-sheet-signout"><LogOut size={14} aria-hidden="true" /> Sign out</button>
          </form>
        </footer>
      </div>
    </div>}
  </div>;
}
