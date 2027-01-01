'use client';

import { useEffect, useRef, useState } from 'react';
import { DAYBOOK_NEEDS, type Need, type NeedOutcome, type Resolution } from '../../daybook/data';

export { DAYBOOK_NEEDS, DAYBOOK_PROJECTS, DAYBOOK_UPCOMING, DAYBOOK_WEEK } from '../../daybook/data';
export type { Need, NeedKind, NeedOutcome, Resolution } from '../../daybook/data';

export const TOTAL_NEEDS = DAYBOOK_NEEDS.length;

export const pad2 = (value: number) => String(value).padStart(2, '0');

export function rankOf(id: string) {
  return DAYBOOK_NEEDS.findIndex((need) => need.id === id) + 1;
}

export function outcomeLabel(need: Need, resolution: Resolution) {
  return resolution.outcome === 'approved'
    ? (need.approveTitle ?? 'Approved and queued')
    : (need.changesTitle ?? 'Changes requested');
}

export interface DeskToast {
  needId: string;
  message: string;
}

/** Shared sample-day state for the four mockups: select, edit draft, resolve, undo. */
export function useDesk() {
  const [resolved, setResolved] = useState<Record<string, Resolution>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState(DAYBOOK_NEEDS[0].id);
  const [toast, setToast] = useState<DeskToast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const openNeeds = DAYBOOK_NEEDS.filter((need) => !resolved[need.id]);
  const handledNeeds = DAYBOOK_NEEDS.filter((need) => Boolean(resolved[need.id]));
  const selected = DAYBOOK_NEEDS.find((need) => need.id === selectedId) ?? openNeeds[0] ?? handledNeeds[0] ?? DAYBOOK_NEEDS[0];
  const resolution = resolved[selected.id];
  const draft = drafts[selected.id] ?? selected.draft;

  function select(id: string) {
    setSelectedId(id);
  }

  function setDraft(value: string) {
    setDrafts((prev) => ({ ...prev, [selected.id]: value }));
  }

  function resolve(outcome: NeedOutcome, note?: string) {
    const need = selected;
    if (!need) return;
    setResolved((prev) => ({ ...prev, [need.id]: { outcome, note } }));
    setToast({ needId: need.id, message: outcome === 'approved' ? need.approveDone : need.changesDone });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 8000);
  }

  function undo(id?: string) {
    const target = id ?? selected.id;
    setResolved((prev) => {
      const next = { ...prev };
      delete next[target];
      return next;
    });
    if (timer.current) clearTimeout(timer.current);
    setToast(null);
    setSelectedId(target);
  }

  function dismissToast() {
    if (timer.current) clearTimeout(timer.current);
    setToast(null);
  }

  function reset() {
    if (timer.current) clearTimeout(timer.current);
    setResolved({});
    setDrafts({});
    setSelectedId(DAYBOOK_NEEDS[0].id);
    setToast(null);
  }

  function move(dir: 1 | -1) {
    const pool = DAYBOOK_NEEDS;
    const index = pool.findIndex((need) => need.id === selected.id);
    const nextIndex = index === -1 ? 0 : (index + dir + pool.length) % pool.length;
    setSelectedId(pool[nextIndex].id);
  }

  return {
    resolved, selected, resolution, draft, openNeeds, handledNeeds, toast,
    select, setDraft, resolve, undo, dismissToast, reset, move
  };
}

export type Desk = ReturnType<typeof useDesk>;

/**
 * Keyboard path shared by the mockups: arrows (or J/K) move the queue,
 * A approves, C asks for changes. Ignored while typing or while the brief
 * drawer is open.
 */
export function useHotkeys(handlers: Record<string, () => void>, enabled = true) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    function onKey(event: KeyboardEvent) {
      if (document.body.dataset.previewModal === 'true') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const handler = ref.current[event.key.toLowerCase()];
      if (!handler) return;
      event.preventDefault();
      handler();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
