import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, Inbox, CalendarDays, Globe, Plug, LogOut, BriefcaseBusiness, LayoutGrid } from 'lucide-react';
import type { ReactNode } from 'react';
import { signOut } from './auth-actions';
import { RegisterStudioWorker } from './register-studio-worker';

export function Wordmark() {
  return <div className="brand">
    <Image src="/wordmark.png" alt="Own." width={76} height={19} priority />
    <span>Studio Desk</span>
  </div>;
}

export function Shell({ active, owner, preview, children }: {
  active: 'today' | 'office' | 'enquiries' | 'projects' | 'own-site' | 'integrations'; owner: boolean; preview?: boolean; children: ReactNode;
}) {
  const items = [
    { key: 'today', label: 'Today', icon: CalendarDays, path: preview ? '/preview' : '/' },
    { key: 'office', label: 'Office', icon: LayoutGrid, path: preview ? '/preview?view=office' : '/office' },
    { key: 'enquiries', label: 'Enquiries', icon: Inbox, path: preview ? '/preview?view=enquiries' : '/enquiries' },
    { key: 'projects', label: 'Projects', icon: BriefcaseBusiness, path: preview ? '/preview?view=projects' : '/projects' },
    ...(owner && !preview ? [{ key: 'own-site', label: 'own.site', icon: Globe, path: '/own.site' }] : []),
    ...(owner ? [{ key: 'integrations', label: 'Integrations', icon: Plug, path: preview ? '/preview?view=integrations' : '/integrations' }] : [])
  ];
  return <div className="shell">
    {!preview && <RegisterStudioWorker />}
    <a className="skip-link" href="#main">Skip to workspace</a>
    <aside className="sidebar">
      <Link className="brand-link" href={preview ? '/preview' : '/'} aria-label="Own. Studio Desk home"><Wordmark /></Link>
      <nav aria-label="Workspace">
        {items.map(({ key, label, icon: Icon, path }) =>
          <Link className="nav-link" aria-current={active === key ? 'page' : undefined} key={key} href={path}>
            <Icon aria-hidden size={17} strokeWidth={1.65} /><span>{label}</span>
          </Link>)}
      </nav>
      <div className="sidebar-footer">
        <p>Own. Interior Design</p>
        <a href="https://www.own-id.co.uk/" target="_blank" rel="noreferrer">Studio website <ArrowUpRight size={13} aria-hidden /></a>
        {preview ? <span className="preview-label">Sample workspace</span> : <form action={signOut}>
          <button className="quiet sign-out"><LogOut size={15} aria-hidden /> Sign out</button>
        </form>}
      </div>
    </aside>
    <main id="main" className="workspace" tabIndex={-1}>{children}</main>
  </div>;
}

export function AuthShell({ children }: { children: ReactNode }) {
  return <main className="auth-shell">
    <div className="auth-brand"><Wordmark /><p>Own. Interior Design</p></div>
    <div className="auth-content">{children}</div>
  </main>;
}
