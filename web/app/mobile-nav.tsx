'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { LogOut, Menu, Search, X } from 'lucide-react';
import { signOut } from './auth-actions';

export interface MobileNavItem {
  key: string;
  label: string;
  path: string;
  badge: number;
}

/** Stable studio destinations, with other permitted tools in one phone sheet. */
export function MobileNav({ primary, groups, active, email, preview, compact }: {
  primary: MobileNavItem[];
  groups: { label: string; items: MobileNavItem[] }[];
  active: string;
  email?: string;
  preview?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const toolsLabel = preview ? 'More' : 'Studio tools';

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) window.setTimeout(() => trigger.current?.focus(), 0);
  }

  useEffect(() => {
    if (!open) return;
    // The panel disappears at the large breakpoint, where the left nav takes over.
    const compact = window.matchMedia('(max-width: 1023px)');
    const leaveCompact = () => { if (!compact.matches) close(false); };
    compact.addEventListener('change', leaveCompact);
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
      compact.removeEventListener('change', leaveCompact);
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

  return <div className="mobile-header" data-open={open} data-compact-navigation={compact || undefined}>
    <div className="mobile-bar">
      <Link className="mobile-brand" href={preview ? '/preview' : '/'} aria-label="Own. Studio Desk home">
        <img src="/wordmark.png" alt="" width={64} height={16} />
        <span>Studio Desk</span>
      </Link>
      <nav className="mobile-quick" aria-label="Primary">
        {primary.map((item) => <Link key={item.key} href={item.path}
          aria-current={active === item.key ? 'page' : undefined}
          aria-label={item.badge ? `${item.label}, ${item.badge} waiting` : undefined}>
          <span className="mobile-quick-label">{item.label}</span>
          {item.badge > 0 && <span className="nav-badge" aria-hidden="true">{item.badge > 9 ? '9+' : item.badge}</span>}
        </Link>)}
      </nav>
      <button className="mobile-more" type="button" ref={trigger} aria-label={toolsLabel}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Menu size={17} aria-hidden /> <span>{preview ? 'More' : 'Tools'}</span>
      </button>
    </div>

    {open && <>
      <div className="mobile-backdrop" onClick={() => close()} aria-hidden="true" />
      <div className="mobile-sheet" role="dialog" aria-modal="true" aria-label={preview ? 'Workspace menu' : toolsLabel} ref={sheet}>
        <header className="mobile-sheet-head">
          <strong>{preview ? 'Workspace' : toolsLabel}</strong>
          <button className="quiet mobile-sheet-close" type="button" onClick={() => close()} aria-label="Close menu">
            <X size={18} aria-hidden />
          </button>
        </header>
        <form className="mobile-search" action={preview ? '/preview' : '/search'} method="get" role="search">
          {preview && <input type="hidden" name="view" value="search" />}
          <Search size={15} aria-hidden />
          <input data-desk-search name="q" type="search" maxLength={80} placeholder="Search the Desk" aria-label="Search the Desk" />
        </form>
        <div className="mobile-sheet-body">
          {groups.map(({ label, items }) => <section key={label} aria-label={label}>
            <p className="eyebrow">{label}</p>
            <div className="mobile-nav-list">{items.map(link)}</div>
          </section>)}
        </div>
        <footer className="mobile-account">
          {preview ? <span className="preview-label">Sample workspace</span> : <>
            {email && <p className="mobile-account-email">{email}</p>}
            <form action={signOut}>
              <button className="mobile-nav-link mobile-signout"><LogOut size={16} aria-hidden /> Sign out</button>
            </form>
          </>}
        </footer>
      </div>
    </>}
  </div>;
}
