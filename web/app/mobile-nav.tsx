'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { LogOut, Menu, Search, ShieldCheck, X } from 'lucide-react';
import { signOut } from './auth-actions';

export interface MobileNavItem {
  key: string;
  label: string;
  path: string;
  badge: number;
  group?: string;
}

/** Compact phone header with two stable shortcuts and a More sheet. */
export function MobileNav({ items, active, email, preview }: {
  items: MobileNavItem[];
  active: string;
  email?: string;
  preview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const robinNavigation = items.some((item) => item.key === 'desk');
  const pinned = robinNavigation ? ['desk', 'work-queue'] : ['today', 'handoffs'];
  const quick = items.filter((item) => pinned.includes(item.key));
  const rest = items.filter((item) => !pinned.includes(item.key));

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) window.setTimeout(() => trigger.current?.focus(), 0);
  }

  useEffect(() => {
    if (!open) return;
    // The sheet disappears above the phone breakpoint. Release its focus and scroll lock too.
    const phone = window.matchMedia('(max-width: 680px)');
    const leavePhone = () => { if (!phone.matches) close(false); };
    phone.addEventListener('change', leavePhone);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab') return;
      const focusable = sheet.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), summary'
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    sheet.current?.querySelector<HTMLElement>('button, a[href]')?.focus();
    return () => {
      phone.removeEventListener('change', leavePhone);
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const link = (item: MobileNavItem) => <Link key={item.key} className="mobile-nav-link"
    href={item.path} aria-current={active === item.key ? 'page' : undefined}
    aria-label={item.badge ? `${item.label}, ${item.badge} waiting` : undefined}
    onClick={() => close(false)}>
    <span>{item.label}</span>
    {item.badge > 0 && <span className="nav-badge" aria-hidden="true">{item.badge > 9 ? '9+' : item.badge}</span>}
  </Link>;

  const groups = Array.from(new Set(rest.map((item) => item.group ?? 'More')));

  return <div className="mobile-header" data-open={open} data-robin-navigation={robinNavigation || undefined}>
    <div className="mobile-bar">
      <Link className="mobile-brand" href={preview ? '/preview' : '/'} aria-label="Own. Studio Desk home">
        <img src="/wordmark.png" alt="" width={64} height={16} />
        <span>Studio Desk</span>
      </Link>
      <nav className="mobile-quick" aria-label="Primary">
        {quick.map((item) => <Link key={item.key} href={item.path}
          aria-current={active === item.key ? 'page' : undefined}
          aria-label={item.badge ? `${item.label}, ${item.badge} waiting` : undefined}>
          {item.label}
          {item.badge > 0 && <span className="nav-badge" aria-hidden="true">{item.badge > 9 ? '9+' : item.badge}</span>}
        </Link>)}
      </nav>
      <button className="mobile-more" type="button" ref={trigger}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Menu size={17} aria-hidden /> <span>More</span>
      </button>
    </div>

    {open && <>
      <div className="mobile-backdrop" onClick={() => close()} aria-hidden="true" />
      <div className="mobile-sheet" role="dialog" aria-modal="true" aria-label="Workspace menu" ref={sheet}>
        <header className="mobile-sheet-head">
          <strong>Workspace</strong>
          <button className="quiet mobile-sheet-close" type="button" onClick={() => close()} aria-label="Close menu">
            <X size={18} aria-hidden />
          </button>
        </header>
        <form className="mobile-search" action={preview ? '/preview' : '/search'} method="get" role="search">
          {preview && <input type="hidden" name="view" value="search" />}
          <Search size={15} aria-hidden />
          <input name="q" type="search" maxLength={80} placeholder="Search the Desk" aria-label="Search the Desk" />
        </form>
        <div className="mobile-sheet-body">
          {groups.map((group) => <section key={group} aria-label={group}>
            <p className="eyebrow">{group}</p>
            <div className="mobile-nav-list">{rest.filter((item) => (item.group ?? 'More') === group).map(link)}</div>
          </section>)}
        </div>
        <footer className="mobile-account">
          {preview ? <span className="preview-label">Sample workspace</span> : <>
            {email && <p className="mobile-account-email">{email}</p>}
            <Link className="mobile-nav-link" href="/security" onClick={() => close(false)}>
              <ShieldCheck size={16} aria-hidden /> Security
            </Link>
            <form action={signOut}>
              <button className="mobile-nav-link mobile-signout"><LogOut size={16} aria-hidden /> Sign out</button>
            </form>
          </>}
        </footer>
      </div>
    </>}
  </div>;
}
