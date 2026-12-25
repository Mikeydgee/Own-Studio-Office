'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BookOpen, BriefcaseBusiness, CalendarClock, CalendarDays, FileText, Globe, Inbox, LayoutGrid,
  ListTodo, LogOut, Mail, Menu, MessageCircleQuestion, MessagesSquare, PackageSearch, Plug,
  ReceiptText, Search, Send, Settings, ShieldCheck, TrendingUp, Users, X, type LucideIcon
} from 'lucide-react';
import { signOut } from './auth-actions';

export interface MobileNavItem {
  key: string;
  label: string;
  path: string;
  badge: number;
  /** Which icon to draw beside the destination in the side navigation. */
  iconKey?: string;
}

// The server sends a stable key, so the client keeps the icon lookup.
const navIcons: Record<string, LucideIcon> = {
  today: CalendarDays, desk: CalendarDays, 'work-queue': ListTodo, brief: FileText,
  approvals: ListTodo, capacity: CalendarClock, office: LayoutGrid, team: MessagesSquare,
  bookings: CalendarClock, enquiries: Inbox, questions: MessageCircleQuestion, 'follow-ups': Send,
  projects: BriefcaseBusiness, finance: ReceiptText, sourcing: PackageSearch, growth: TrendingUp,
  customers: Users, knowledge: BookOpen, templates: Mail, 'own-site': Globe, 'studio-ai': Settings,
  'studio-services': FileText, integrations: Plug, security: ShieldCheck
};

/** Carbon UI shell: a 48px header with a hamburger that opens the full side navigation. */
export function MobileNav({ groups, active, email, preview }: {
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
    // The overlay side navigation disappears at the large breakpoint.
    const compact = window.matchMedia('(max-width: 1055px)');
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

  const link = (item: MobileNavItem) => {
    const Icon = navIcons[item.iconKey ?? item.key] ?? LayoutGrid;
    return <Link key={item.key} className="mobile-nav-link"
      href={item.path} aria-current={active === item.key ? 'page' : undefined}
      aria-label={item.badge ? `${item.label}, ${item.badge} waiting` : undefined}
      onClick={() => close(false)}>
      <Icon aria-hidden size={16} strokeWidth={1.5} />
      <span>{item.label}</span>
      {item.badge > 0 && <span className="nav-badge" aria-hidden="true">{item.badge > 9 ? '9+' : item.badge}</span>}
    </Link>;
  };

  return <div className="mobile-header" data-open={open}>
    <div className="mobile-bar">
      <Link className="mobile-brand" href={preview ? '/preview' : '/'} aria-label="Own. Studio Desk home">
        <img src="/wordmark.png" alt="" width={64} height={16} />
        <span>Studio Desk</span>
      </Link>
      <button className="mobile-more" type="button" ref={trigger} aria-label={toolsLabel}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Menu size={20} aria-hidden /> <span>{preview ? 'More' : 'Tools'}</span>
      </button>
    </div>

    {open && <>
      <div className="mobile-backdrop" onClick={() => close()} aria-hidden="true" />
      <div className="mobile-sheet" role="dialog" aria-modal="true" aria-label={preview ? 'Workspace menu' : toolsLabel} ref={sheet}>
        <header className="mobile-sheet-head">
          <strong>{preview ? 'Workspace' : toolsLabel}</strong>
          <button className="quiet mobile-sheet-close" type="button" onClick={() => close()} aria-label="Close menu">
            <X size={20} aria-hidden />
          </button>
        </header>
        <form className="mobile-search" action={preview ? '/preview' : '/search'} method="get" role="search">
          {preview && <input type="hidden" name="view" value="search" />}
          <Search size={16} aria-hidden />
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
