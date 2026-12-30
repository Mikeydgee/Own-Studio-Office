'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, CornerDownLeft, Search, Sparkles } from 'lucide-react';
import { looksLikeQuestion, type DaybookLink } from './app-nav';

interface Action {
  id: string;
  label: string;
  hint: string;
  group: string;
  href: string;
}

const ASK_STARTERS = [
  'What needs me today?',
  'What changed this week?',
  'Draft a follow-up for a quiet proposal'
];

function searchHref(query: string) {
  return `/search?${new URLSearchParams({ q: query }).toString()}`;
}

function askHref(query: string) {
  return `/ask?${new URLSearchParams({ q: query }).toString()}`;
}

/**
 * "Search or ask Robin": jump to any permitted page or record, search the
 * studio records, or open the conversation with Robin Banks ready to send.
 */
export function AppSearch({ jumps, askRobin, onClose }: {
  jumps: DaybookLink[];
  askRobin: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = 'db-palette-list';
  const trimmed = query.trim();

  const actions = useMemo<Action[]>(() => {
    const term = trimmed.toLowerCase();
    const matches: Action[] = jumps
      .filter((jump) => !term || `${jump.label} ${jump.hint} ${jump.group}`.toLowerCase().includes(term))
      .slice(0, 24)
      .map((jump) => ({ id: `jump-${jump.href}-${jump.label}`, ...jump }));
    if (!trimmed) return matches;
    const searchAction: Action = {
      id: 'search', label: `Search records for “${trimmed}”`,
      hint: 'Work, projects, clients, documents, templates and more', group: 'Search records', href: searchHref(trimmed)
    };
    const askAction: Action | null = askRobin ? {
      id: 'ask', label: `Ask Robin about “${trimmed}”`,
      hint: 'Open the chat with your question ready to send', group: 'Ask Robin', href: askHref(trimmed)
    } : null;
    const extras = looksLikeQuestion(trimmed) ? [askAction, searchAction] : [searchAction, askAction];
    return [...matches, ...extras.filter((action): action is Action => action !== null)];
  }, [jumps, trimmed, askRobin]);

  useEffect(() => { setActiveIndex(0); }, [query]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    inputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), a[href]'
      )).filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  function open(action?: Action) {
    const target = action ?? actions[activeIndex] ?? actions[0];
    if (!target) return;
    onClose();
    router.push(target.href);
  }

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => Math.min(actions.length - 1, current + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => Math.max(0, current - 1));
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      open();
    }
  }

  const active = actions[activeIndex];
  const groups: string[] = [];
  for (const action of actions) if (!groups.includes(action.group)) groups.push(action.group);

  return <div className="db-palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="db-palette" role="dialog" aria-modal="true" aria-label="Search or ask Robin" ref={dialogRef}>
      <div className="db-palette-input">
        <Search size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          role="searchbox"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Search or ask Robin"
          aria-label="Search or ask Robin"
          aria-controls={listId}
          aria-activedescendant={active ? `db-action-${active.id}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={120}
        />
        <button type="button" className="db-palette-esc" onClick={onClose} aria-label="Close search">Esc</button>
      </div>

      <div className="db-palette-body" id={listId}>
        {!trimmed && askRobin && <div>
          <p className="db-palette-label"><Sparkles size={13} aria-hidden="true" /> Ask Robin</p>
          <div className="db-palette-starters">
            {ASK_STARTERS.map((starter) => <button key={starter} type="button" onClick={() => open({
              id: 'starter', label: starter, hint: '', group: 'Ask Robin', href: askHref(starter)
            })}>
              <Sparkles size={13} aria-hidden="true" /> {starter}
            </button>)}
          </div>
        </div>}

        {actions.length > 0 && <div>
          <p className="db-palette-label">{trimmed ? 'Results' : 'Jump to'}</p>
          <div className="db-palette-results" role="listbox" aria-label={trimmed ? 'Search results' : 'Pages'}>
            {actions.map((action, index) => <button
              key={action.id}
              id={`db-action-${action.id}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className="db-palette-result"
              data-first={index === activeIndex ? 'true' : undefined}
              data-kind={action.id === 'ask' || action.id === 'search' || action.id.startsWith('jump') ? undefined : 'ask'}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => open(action)}
            >
              <span className="db-palette-result-main">
                <strong>{action.label}</strong>
                <small>{action.hint}</small>
              </span>
              <span className="db-palette-result-group">{action.group}</span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>)}
          </div>
        </div>}

        {actions.length === 0 && <p className="db-palette-empty">No page matches “{trimmed}”. Press Enter to search the studio records.</p>}

        {trimmed && askRobin && actions.every((action) => action.id !== 'ask') && <div className="db-ask-card">
          <p className="db-ask-head"><Sparkles size={13} aria-hidden="true" /> Ask Robin</p>
          <p>“{trimmed}”</p>
          <div className="db-ask-actions">
            <button type="button" className="db-btn db-btn--primary" onClick={() => open({
              id: 'ask', label: '', hint: '', group: 'Ask Robin', href: askHref(trimmed)
            })}>Ask Robin <ArrowRight size={15} aria-hidden="true" /></button>
          </div>
        </div>}
      </div>

      <div className="db-palette-foot">
        <span><kbd><CornerDownLeft size={10} aria-hidden="true" /></kbd> open</span>
        <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
        <span><kbd>Esc</kbd> close</span>
        <span>{askRobin ? 'Robin searches the studio records for an answer.' : 'Staff can search work, projects and company records.'}</span>
      </div>
    </div>
  </div>;
}
