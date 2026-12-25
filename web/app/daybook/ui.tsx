'use client';

import type { ReactNode } from 'react';
import type { View } from './data';
import { DAYBOOK_TABS } from './routes';

export function PageHead({ eyebrow, title, lede, aside }: {
  eyebrow: string;
  title: string;
  lede: string;
  aside?: ReactNode;
}) {
  return <header className="db-page-head">
    <div className="db-page-head-copy">
      <p className="db-eyebrow">{eyebrow}</p>
      <h1>{title}<span className="db-period" aria-hidden="true" /></h1>
      <p className="db-lede">{lede}</p>
    </div>
    {aside && <div className="db-page-head-aside">{aside}</div>}
  </header>;
}

export function SectionTabs({ view, active, onChange }: {
  view: View;
  active: string;
  onChange: (tab: string) => void;
}) {
  const tabs = DAYBOOK_TABS[view];
  if (!tabs.length) return null;
  const label = `${view.charAt(0).toUpperCase()}${view.slice(1)} sections`;
  return <nav className="db-tabs" aria-label={label}>
    {tabs.map((tab) => <button
      key={tab.id}
      type="button"
      className="db-tab"
      aria-current={active === tab.id ? 'page' : undefined}
      onClick={() => onChange(tab.id)}
    >{tab.label}</button>)}
  </nav>;
}

export function TinyBar({ value, tone = 'clay', label }: { value: number; tone?: 'clay' | 'olive' | 'ink'; label?: string }) {
  const width = Math.max(0, Math.min(100, value));
  return <span className="db-bar" data-tone={tone} role={label ? 'img' : undefined} aria-label={label}>
    <span style={{ width: `${width}%` }} />
  </span>;
}

export function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  const initials = name.split(' ').map((part) => part[0]).slice(0, 2).join('');
  return <span className="db-avatar-initial" data-small={small || undefined} aria-hidden="true">{initials}</span>;
}

export function isPlainClick(event: { defaultPrevented: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
