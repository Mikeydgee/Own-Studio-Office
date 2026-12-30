'use client';

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronLeft, ChevronRight, Moon, Sun } from 'lucide-react';
import { useDeskTheme } from '../daybook/desk-theme-context';
import type { DeskTheme } from '../daybook/desk-theme';

export type { DeskTheme };

export interface DeskLane {
  id: string;
  label: string;
  href: string;
  active: boolean;
  onSelect?: () => void;
}

export interface DeskItem {
  id: string;
  href: string;
  kind: string;
  kindLabel: string;
  title: string;
  meta: string;
  current: boolean;
  done?: boolean;
  count?: number;
  onSelect?: () => void;
}

function isPlainClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function follow(event: MouseEvent<HTMLAnchorElement>, onSelect?: () => void) {
  if (!onSelect || !isPlainClick(event)) return;
  event.preventDefault();
  onSelect();
}

export function DeskLanding({
  theme: initialTheme,
  persistTheme = true,
  onThemeChange,
  dateLine,
  greeting,
  lede,
  headLinks,
  stats,
  lanes,
  waiting,
  items,
  railEmpty,
  railFoot,
  progressText,
  prevHref,
  nextHref,
  onMove,
  sheet,
  studioSummary,
  studio,
  sheetId = 'today-sheet'
}: {
  theme: DeskTheme;
  persistTheme?: boolean;
  onThemeChange?: (theme: DeskTheme) => void;
  dateLine: string;
  greeting: string;
  lede: string;
  headLinks: ReactNode;
  stats: { label: string; value: string }[];
  lanes: DeskLane[];
  waiting: number;
  items: DeskItem[];
  railEmpty: string;
  railFoot?: ReactNode;
  progressText: string;
  prevHref?: string | null;
  nextHref?: string | null;
  onMove?: (direction: -1 | 1) => void;
  sheet: ReactNode;
  studioSummary: string;
  studio: ReactNode;
  sheetId?: string;
}) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(false);
  // Inside the signed-in app the chrome owns the theme, so the menu toggle
  // and this switch always agree. The /preview walkthrough keeps local state.
  const deskTheme = useDeskTheme();
  const [ownTheme, setOwnTheme] = useState<DeskTheme>(initialTheme);
  const theme = deskTheme?.theme ?? ownTheme;
  const [studioOpen, setStudioOpen] = useState(true);
  const currentId = items.find((item) => item.current)?.id ?? '';
  const movable = items.length > 1;

  useEffect(() => {
    setOwnTheme(initialTheme);
  }, [initialTheme]);

  // All clear opens the studio floor again and rests on the clear sheet.
  const previousWaiting = useRef(waiting);
  useEffect(() => {
    if (waiting === 0 && previousWaiting.current > 0) {
      setStudioOpen(true);
      document.getElementById(sheetId)?.focus({ preventScroll: false });
    }
    previousWaiting.current = waiting;
  }, [waiting, sheetId]);

  // Move focus to the sheet after a keyboard move, or when the control that
  // had focus (such as "Next need") leaves the page with the old sheet.
  const previousId = useRef(currentId);
  useEffect(() => {
    const changed = previousId.current !== currentId;
    previousId.current = currentId;
    if (!changed) return;
    const active = document.activeElement;
    const lost = !active || active === document.body;
    if (!pendingFocus.current && !lost) return;
    pendingFocus.current = false;
    document.getElementById(sheetId)?.focus({ preventScroll: false });
  }, [currentId, sheetId]);

  function toggleTheme() {
    if (deskTheme) {
      deskTheme.toggleTheme();
      return;
    }
    const next: DeskTheme = theme === 'day' ? 'evening' : 'day';
    setOwnTheme(next);
    rootRef.current?.closest('.db-app, .daybook')?.setAttribute('data-desk-theme', next);
    if (persistTheme) document.cookie = `own_desk_theme=${next}; path=/; max-age=31536000; samesite=lax`;
    onThemeChange?.(next);
  }

  const moveRef = useRef({ items, prevHref, nextHref, onMove });
  moveRef.current = { items, prevHref, nextHref, onMove };

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const key = event.key.toLowerCase();
      const direction = event.key === 'ArrowRight' || key === 'j' ? 1 : event.key === 'ArrowLeft' || key === 'k' ? -1 : 0;
      if (!direction) return;
      const { items: list, prevHref: prev, nextHref: next, onMove: move } = moveRef.current;
      if (list.length < 2) return;
      event.preventDefault();
      pendingFocus.current = true;
      if (move) {
        move(direction as -1 | 1);
        return;
      }
      const index = list.findIndex((item) => item.current);
      if (index < 0) return;
      const destination = direction === 1 ? next : prev;
      if (destination) router.push(destination);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router]);

  return <div className="dsk" ref={rootRef} data-desk-view="quiet-desk">
    <header className="dsk-mast">
      <div className="dsk-mast-copy">
        <p className="dsk-eyebrow">{dateLine}</p>
        <h1 className="dsk-hello">{greeting}<span className="dsk-dot" aria-hidden="true">.</span></h1>
        <p className="dsk-lede">{lede}</p>
      </div>
      <div className="dsk-mast-side">
        <dl className="dsk-mast-stats">
          {stats.map((stat) => <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
          </div>)}
        </dl>
        <div className="dsk-mast-tools">
          {headLinks}
          <button
            type="button"
            className="dsk-mode"
            onClick={toggleTheme}
            aria-pressed={theme === 'day'}
          >
            {theme === 'evening' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            {theme === 'evening' ? 'Day light' : 'Evening'}
          </button>
        </div>
      </div>
    </header>

    <div className="dsk-workspace">
      <section className="dsk-rail" aria-labelledby="needs-title">
        <div className="dsk-rail-head">
          <h2 id="needs-title">Needs you<span className="dsk-dot" aria-hidden="true">.</span></h2>
          <span className="dsk-waiting">{waiting} waiting</span>
        </div>
        <div className="dsk-lanes" role="group" aria-label="Filter decisions by type">
          {lanes.map((lane) => <Link
            key={lane.id}
            href={lane.href}
            prefetch={false}
            className="dsk-chip"
            aria-current={lane.active ? 'true' : undefined}
            onClick={(event) => follow(event, lane.onSelect)}
          >{lane.label}</Link>)}
        </div>
        {items.length > 0
          ? <ol className="dsk-rail-list">
            {items.map((item) => <li key={item.id}>
              <Link
                href={item.href}
                prefetch={false}
                className="dsk-rail-item"
                data-current={item.current || undefined}
                data-done={item.done || undefined}
                aria-current={item.current ? 'true' : undefined}
                onClick={(event) => follow(event, item.onSelect)}
              >
                <span className="dsk-rail-kind">{item.kindLabel}</span>
                <span className="dsk-rail-name">{item.title}</span>
                <span className="dsk-rail-meta">{item.meta}</span>
                {item.count !== undefined && <span className="dsk-rail-count" aria-hidden="true">{item.count}</span>}
              </Link>
            </li>)}
          </ol>
          : <p className="dsk-rail-empty">{railEmpty}</p>}
        {railFoot}
        <p className="dsk-keys"><kbd>←</kbd><kbd>→</kbd> move between decisions</p>
      </section>

      <div className="dsk-main">
        <div className="dsk-progress">
          {movable && prevHref
            ? <Link
              className="dsk-arrow"
              href={prevHref}
              prefetch={false}
              aria-label="Previous decision"
              onClick={(event) => {
                if (!isPlainClick(event)) return;
                pendingFocus.current = true;
                if (onMove) { event.preventDefault(); onMove(-1); }
              }}
            ><ChevronLeft size={18} aria-hidden="true" /></Link>
            : <button type="button" className="dsk-arrow" aria-label="Previous decision" disabled><ChevronLeft size={18} aria-hidden="true" /></button>}
          <div className="dsk-progress-mid">
            <p className="dsk-progress-text">{progressText}</p>
            {items.length > 0 && <span className="dsk-dots" aria-hidden="true">
              {items.map((item) => <i
                key={item.id}
                data-done={item.done || undefined}
                data-current={item.current && !item.done ? true : undefined}
              />)}
            </span>}
          </div>
          {movable && nextHref
            ? <Link
              className="dsk-arrow"
              href={nextHref}
              prefetch={false}
              aria-label="Next decision"
              onClick={(event) => {
                if (!isPlainClick(event)) return;
                pendingFocus.current = true;
                if (onMove) { event.preventDefault(); onMove(1); }
              }}
            ><ChevronRight size={18} aria-hidden="true" /></Link>
            : <button type="button" className="dsk-arrow" aria-label="Next decision" disabled><ChevronRight size={18} aria-hidden="true" /></button>}
        </div>
        {sheet}
      </div>
    </div>

    <div className="dsk-look">
      <p><strong>While you decide:</strong> {studioSummary}</p>
      <button
        type="button"
        className="dsk-textbtn"
        aria-expanded={studioOpen}
        aria-controls="today-floor"
        onClick={() => setStudioOpen((open) => !open)}
      >
        {studioOpen ? 'Hide the studio' : 'Look at the studio'}
        <ChevronDown size={15} aria-hidden="true" data-open={studioOpen || undefined} />
      </button>
    </div>

    <div id="today-floor" hidden={!studioOpen}>{studio}</div>
  </div>;
}
