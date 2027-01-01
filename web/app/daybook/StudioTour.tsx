'use client';

import {
  useCallback, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent
} from 'react';
import { ArrowRight, X } from 'lucide-react';
import { markTourSeen } from '../tour-actions';
import { tourSteps, type TourStepKey } from './tour-steps';

const COMPACT_QUERY = '(max-width: 980px)';
const TOUR_COOKIE = 'own_desk_tour_seen';

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
}

interface TourView {
  spot: CSSProperties | null;
  card: CSSProperties;
  centered: boolean;
  compact: boolean;
}

function shownBox(node: HTMLElement | null): Box | null {
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0
    ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height, bottom: rect.bottom, right: rect.right }
    : null;
}

/** The visible navigation target for a step. Phones keep Money and Studio in the More button. */
function targetBox(key: TourStepKey): Box | null {
  if (key === 'welcome') return null;
  for (const node of Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${key}"]`))) {
    const box = shownBox(node);
    if (box) return box;
  }
  if (key === 'money' || key === 'studio') return shownBox(document.querySelector<HTMLElement>('[data-tour="more"]'));
  return null;
}

/** Place the spotlight on the target and the card next to it, or centre the card on a welcome step. */
function layoutFor(key: TourStepKey): TourView {
  if (typeof window === 'undefined') return { spot: null, card: {}, centered: true, compact: false };
  const compact = window.matchMedia(COMPACT_QUERY).matches;
  const raw = targetBox(key);
  if (!raw) return { spot: null, card: {}, centered: true, compact };

  const pad = 5;
  const spot = { top: raw.top - pad, left: raw.left - pad, width: raw.width + pad * 2, height: raw.height + pad * 2 };
  const nav = document.querySelector<HTMLElement>('.db-bottom-nav');
  const navBox = compact ? nav?.getBoundingClientRect() ?? null : null;
  const inBottomNav = Boolean(navBox && raw.top >= navBox.top - 1);

  if (compact && navBox && inBottomNav) {
    const card: CSSProperties = {
      left: 12, right: 12, width: 'auto',
      bottom: Math.round(window.innerHeight - navBox.top + 12),
      maxHeight: Math.max(180, Math.round(navBox.top - 24))
    };
    return { spot, card, centered: false, compact };
  }
  if (compact) {
    const width = window.innerWidth - 24;
    const below = raw.bottom + 14;
    const card: CSSProperties = below + 220 <= window.innerHeight
      ? { left: 12, top: below, width, maxHeight: window.innerHeight - below - 16 }
      : { left: 12, top: Math.max(12, raw.top - 234), width, maxHeight: Math.max(180, raw.top - 24) };
    return { spot, card, centered: false, compact };
  }

  const width = Math.min(380, window.innerWidth - 24);
  const left = Math.max(12, Math.min(window.innerWidth - width - 12, raw.left + raw.width / 2 - width / 2));
  const top = raw.bottom + 14;
  return {
    spot,
    card: { top, left, width, maxHeight: Math.max(200, window.innerHeight - top - 16) },
    centered: false,
    compact
  };
}

/** First-login guided tour. Mount it to open it on the welcome step. */
export function StudioTour({ owner, onClose }: { owner: boolean; onClose: () => void }) {
  const steps = useMemo(() => tourSteps(owner), [owner]);
  const [index, setIndex] = useState(0);
  // The tour mounts in the browser on its welcome step, so the card is placed before focus moves to it.
  const [view, setView] = useState<TourView | null>(() => layoutFor(steps[0].key));
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const step = steps[index];
  const last = index === steps.length - 1;

  const refresh = useCallback(() => setView(layoutFor(step.key)), [step.key]);

  const finish = useCallback(() => {
    // Stop a prefetched page from opening the tour again before the server save lands.
    document.cookie = `${TOUR_COOKIE}=1; path=/; samesite=lax`;
    try {
      void markTourSeen().catch(() => undefined);
    } catch {
      // The tour stays closed for this visit even when the save cannot start.
    }
    closeRef.current();
  }, []);

  // Lock page scroll, focus the dialog and remember where focus was before the tour.
  useLayoutEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
    };
  }, []);

  // Keep the spotlight on the current target when the step or the viewport changes.
  useLayoutEffect(() => {
    refresh();
    window.addEventListener('resize', refresh);
    window.addEventListener('scroll', refresh, true);
    return () => {
      window.removeEventListener('resize', refresh);
      window.removeEventListener('scroll', refresh, true);
    };
  }, [refresh]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      finish();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'))
      .filter((node) => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      });
    if (!focusable.length) return;
    const first = focusable[0];
    const end = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (active === dialogRef.current) {
      event.preventDefault();
      (event.shiftKey ? end : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      end.focus();
    } else if (!event.shiftKey && active === end) {
      event.preventDefault();
      first.focus();
    }
  }

  const spot = view?.spot ?? null;
  const centered = !view || view.centered;
  const showNote = Boolean(view?.compact && step.mobileNote);

  return (
    <div className="db-tour" data-spot={spot ? 'true' : 'false'}>
      <div className="db-tour-blocker" aria-hidden="true" />
      {spot && <div className="db-tour-spot" aria-hidden="true" style={spot} />}
      <div
        ref={dialogRef}
        className={`db-tour-card${centered ? ' is-centered' : ''}`}
        style={view ? view.card : { visibility: 'hidden' }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-tour-title"
        aria-describedby="studio-tour-body"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <button type="button" className="db-tour-close" aria-label="Close tour" onClick={finish}>
          <X size={17} aria-hidden="true" />
        </button>
        <div className="db-tour-live" aria-live="polite" aria-atomic="true">
          <p className="db-tour-count">Step {index + 1} of {steps.length}</p>
          <h2 id="studio-tour-title" className="db-tour-title">{step.title}</h2>
          <div id="studio-tour-body" className="db-tour-body">
            {step.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            {showNote && <p className="db-tour-note">{step.mobileNote}</p>}
          </div>
        </div>
        <div className="db-tour-actions">
          <button type="button" className="db-link db-tour-skip" onClick={finish}>Skip tour</button>
          <div className="db-tour-buttons">
            {index > 0 && (
              <button key="back" type="button" className="db-btn db-btn--ghost" onClick={() => setIndex((value) => value - 1)}>
                Back
              </button>
            )}
            <button
              key="next"
              type="button"
              className="db-btn db-btn--primary"
              onClick={last ? finish : () => setIndex((value) => value + 1)}
            >
              {last ? 'Finish' : index === 0 ? 'Start the tour' : 'Next'}
              {!last && <ArrowRight size={15} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
