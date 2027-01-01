'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Search, Sparkles } from 'lucide-react';
import {
  DAYBOOK_CLIENTS, DAYBOOK_EXTRA_WORK, DAYBOOK_NEEDS, DAYBOOK_PROJECTS,
  type View
} from './data';
import { DAYBOOK_PRIMARY, DAYBOOK_TABS, normalizeRoute, type DaybookRoute } from './routes';

interface SearchEntry {
  id: string;
  label: string;
  hint: string;
  group: string;
  route: DaybookRoute;
}

const VIEW_LABEL: Record<View, string> = {
  today: 'Today',
  work: 'Work',
  projects: 'Projects',
  clients: 'Clients',
  money: 'Money',
  studio: 'Studio',
  brief: 'Weekly brief',
  approvals: 'Approvals'
};

const VIEW_HINT: Record<View, string> = {
  today: 'Needs you, in the studio, next and this week',
  work: 'Queue, office, handoffs and capacity',
  projects: 'Every job, from first sketch to handover',
  clients: 'Timelines, enquiries, questions, follow-ups and bookings',
  money: 'Finance, procurement and growth',
  studio: 'own.site, team, templates and settings',
  brief: 'What moved this week and what is next',
  approvals: 'Templates, documents and messages to sign off'
};

const STARTERS = [
  'What needs me today?',
  'How is the Garden Room Residence going?',
  'What is happening this week?'
];

const SEARCH_ENTRIES: SearchEntry[] = (() => {
  const entries: SearchEntry[] = [];
  for (const item of DAYBOOK_PRIMARY) {
    entries.push({
      id: `view-${item.view}`,
      label: item.label,
      hint: VIEW_HINT[item.view],
      group: 'Go to',
      route: normalizeRoute({ view: item.view })
    });
  }
  for (const view of ['work', 'projects', 'clients', 'money', 'studio'] as View[]) {
    for (const tab of DAYBOOK_TABS[view]) {
      entries.push({
        id: `tab-${view}-${tab.id}`,
        label: `${VIEW_LABEL[view]} · ${tab.label}`,
        hint: `Page section · ${VIEW_LABEL[view]}`,
        group: 'Go to',
        route: normalizeRoute({ view, tab: tab.id })
      });
    }
  }
  entries.push(
    { id: 'view-brief', label: 'Weekly brief', hint: VIEW_HINT.brief, group: 'Go to', route: normalizeRoute({ view: 'brief', tab: '', item: null }) },
    { id: 'view-approvals', label: 'Approvals', hint: VIEW_HINT.approvals, group: 'Go to', route: normalizeRoute({ view: 'approvals', tab: '', item: null }) }
  );
  for (const need of DAYBOOK_NEEDS) {
    entries.push({
      id: `need-${need.id}`,
      label: need.title,
      hint: `${need.kindLabel} · ${need.context}`,
      group: 'Work',
      route: normalizeRoute({ view: 'work', tab: 'queue', item: need.id })
    });
  }
  for (const work of DAYBOOK_EXTRA_WORK) {
    entries.push({
      id: `extra-${work.id}`,
      label: work.title,
      hint: `${work.kindLabel} · ${work.context}`,
      group: 'Work',
      route: normalizeRoute({ view: 'work', tab: 'queue', item: work.id })
    });
  }
  for (const project of DAYBOOK_PROJECTS) {
    entries.push({
      id: `project-${project.id}`,
      label: project.title,
      hint: `Project · ${project.clientName} · ${project.stageLabel}`,
      group: 'Projects',
      route: normalizeRoute({ view: 'projects', tab: 'all', item: project.id })
    });
  }
  for (const client of DAYBOOK_CLIENTS) {
    entries.push({
      id: `client-${client.id}`,
      label: client.name,
      hint: `Client · ${client.type} · ${client.location}`,
      group: 'Clients',
      route: normalizeRoute({ view: 'clients', tab: 'clients', item: client.id })
    });
  }
  return entries;
})();

function isQuestionLike(query: string) {
  const text = query.trim().toLowerCase();
  const words = text.split(/\s+/).filter(Boolean);
  return /\?/.test(text)
    || /^(what|who|how|when|where|why|which|can|could|should|do|does|did|is|are|show|find|help|draft|summar|tell)\b/.test(text)
    || words.length >= 3;
}

function robinAnswer(query: string, openNeedIds: string[]) {
  const text = query.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(text);
  const work = (item: string) => normalizeRoute({ view: 'work', tab: 'queue', item });
  const openCount = openNeedIds.length;

  if (has(/bedroom|brief|decision|needs me|need me|today|first|priority|start/)) {
    if (openCount === 0) {
      return {
        text: 'You are clear. Nothing is waiting for your decision today. Holly is comparing lighting and joinery samples for the Garden Room Residence, and Justin is preparing Friday’s money review.',
        actions: [
          { label: 'See what is moving', route: normalizeRoute({ view: 'work', tab: 'queue', item: 'work-sourcing' }) },
          { label: 'Open Garden Room Residence', route: normalizeRoute({ view: 'projects', tab: 'all', item: 'project-garden' }) }
        ]
      };
    }
    return {
      text: 'Start with the bedroom brief. Ella needs the ceiling height confirmed before the consultation can be booked, and the reply to Alex is ready to check. After that, Priya Shah is waiting for an answer about her garden room.',
      actions: [
        { label: 'Open the bedroom brief', route: work('need-brief') },
        { label: 'Answer Priya Shah', route: work('need-question') },
        { label: 'Open Needs you', route: normalizeRoute({ view: 'today' }) }
      ]
    };
  }
  if (has(/sam|shop|follow|proposal/)) {
    return {
      text: 'Sam Sample’s shop refit proposal has been open for seven days. A short follow-up is drafted and ready to approve, and Thursday afternoon is free for a call.',
      actions: [
        { label: 'Open the follow-up', route: work('need-followup') },
        { label: 'Open Sam’s timeline', route: normalizeRoute({ view: 'clients', tab: 'clients', item: 'client-sam' }) }
      ]
    };
  }
  if (has(/priya|question|garden room.*quote|quote.*garden/)) {
    return {
      text: 'Priya Shah asked if the garden room can be quoted with the living room. The answer is drafted: yes, both can go in one quote, and one site visit can cover both rooms.',
      actions: [
        { label: 'Answer Priya Shah', route: work('need-question') },
        { label: 'Open customer questions', route: normalizeRoute({ view: 'clients', tab: 'questions', item: 'question-garden' }) }
      ]
    };
  }
  if (has(/kitchen|snug|procurement|order|supplier/)) {
    return {
      text: 'Kitchen & Snug is in procurement at 76%. The joinery drawings are approved and two of four supplier orders are placed. Next is the snug bench upholstery and the tap delivery date.',
      actions: [
        { label: 'Open Kitchen & Snug', route: normalizeRoute({ view: 'projects', tab: 'all', item: 'project-kitchen' }) },
        { label: 'Open Procurement', route: normalizeRoute({ view: 'money', tab: 'procurement' }) }
      ]
    };
  }
  if (has(/garden|project|studio/)) {
    return {
      text: 'Garden Room Residence is in detailed design at 58%. Holly is comparing lighting and joinery samples, and the bedroom brief is waiting for one measurement.',
      actions: [
        { label: 'Open Garden Room Residence', route: normalizeRoute({ view: 'projects', tab: 'all', item: 'project-garden' }) },
        { label: 'Open the bedroom brief', route: work('need-brief') }
      ]
    };
  }
  if (has(/week|money|cash|finance|brief|revenue|invoice/)) {
    return {
      text: 'This week: five jobs finished, seven emails sent, and £68,500 of possible work is open. Two campaigns are live. The focus for next week is replying to every new enquiry within one working day.',
      actions: [
        { label: 'Open the weekly brief', route: normalizeRoute({ view: 'brief', tab: '', item: null }) },
        { label: 'Open Money', route: normalizeRoute({ view: 'money', tab: 'finance' }) }
      ]
    };
  }
  if (has(/template|handover|email/)) {
    return {
      text: 'The handover email template, version 3, is waiting for your approval. It adds a clear “what happens next” section and a two-week check-in promise.',
      actions: [
        { label: 'Review the template', route: work('need-template') },
        { label: 'Open Templates', route: normalizeRoute({ view: 'studio', tab: 'templates' }) }
      ]
    };
  }
  if (has(/website|own\.site|own site|commercial|page/)) {
    return {
      text: 'Kent suggested a commercial spaces page for own.site. It would have two case studies, a clear process and a consultation link. Nothing goes live without your review.',
      actions: [
        { label: 'Review the website idea', route: work('need-idea') },
        { label: 'Open own.site', route: normalizeRoute({ view: 'studio', tab: 'own-site' }) }
      ]
    };
  }
  return {
    text: openCount > 0
      ? `I am not sure which item you mean yet. You can search by client, project or task above, or ask “What needs me today?”. Right now ${openCount} ${openCount === 1 ? 'item is' : 'items are'} waiting for your decision.`
      : 'I am not sure which item you mean yet. You can search by client, project or task above, or ask “What is happening this week?”.',
    actions: [
      { label: 'Open Needs you', route: normalizeRoute({ view: 'today' }) },
      { label: 'Open Work', route: normalizeRoute({ view: 'work' }) }
    ]
  };
}

export function SearchPalette({ resolved, onClose, onOpen }: {
  resolved: Record<string, unknown>;
  onClose: () => void;
  onOpen: (route: DaybookRoute) => void;
}) {
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);

  const trimmed = query.trim();
  const questionLike = trimmed ? isQuestionLike(trimmed) : false;
  const openNeedIds = useMemo(() => DAYBOOK_NEEDS.filter((need) => !resolved[need.id]).map((need) => need.id), [resolved]);

  const direct = useMemo(() => {
    const q = trimmed.toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return SEARCH_ENTRIES
      .map((entry) => {
        const label = entry.label.toLowerCase();
        const haystack = `${label} ${entry.hint.toLowerCase()}`;
        if (!tokens.every((token) => haystack.includes(token))) return null;
        let score = 0;
        if (label === q) score += 20;
        if (label.startsWith(q)) score += 10;
        if (label.includes(q)) score += 6;
        if (entry.group === 'Go to') score += 3;
        if (entry.hint.toLowerCase().includes(q)) score += 2;
        return { entry, score };
      })
      .filter((item): item is { entry: SearchEntry; score: number } => Boolean(item))
      .sort((a, b) => b.score - a.score || a.entry.label.localeCompare(b.entry.label))
      .slice(0, 6)
      .map((item) => item.entry);
  }, [trimmed]);

  const answer = useMemo(() => {
    if (!trimmed) return null;
    if (!questionLike && direct.length > 0) return null;
    return robinAnswer(trimmed, openNeedIds);
  }, [trimmed, questionLike, direct.length, openNeedIds]);

  const primaryRoute = direct.length > 0 && !questionLike
    ? direct[0].route
    : answer?.actions[0]?.route ?? direct[0]?.route;

  const run = (route: DaybookRoute) => onOpen(route);

  return <div className="db-palette-backdrop" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="db-palette" role="dialog" aria-modal="true" aria-label="Search or ask Robin" ref={dialogRef}>
      <div className="db-palette-input">
        <Search size={20} aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && primaryRoute) {
              event.preventDefault();
              run(primaryRoute);
            }
          }}
          placeholder="Search or ask Robin"
          aria-label="Search or ask Robin"
          autoComplete="off"
          maxLength={120}
        />
        <button type="button" className="db-palette-esc" onClick={onClose} aria-label="Close search">Esc</button>
      </div>

      <div className="db-palette-body">
        {!trimmed && <>
          <section className="db-palette-start" aria-label="Ask Robin">
            <p className="db-palette-label"><Sparkles size={13} aria-hidden="true" /> Ask Robin</p>
            <div className="db-palette-starters">
              {STARTERS.map((starter) => <button key={starter} type="button" onClick={() => {
                setQuery(starter);
                inputRef.current?.focus();
              }}>{starter}<ArrowRight size={14} aria-hidden="true" /></button>)}
            </div>
          </section>
          <section aria-label="Jump to a page">
            <p className="db-palette-label">Jump to</p>
            <div className="db-palette-jump">
              {DAYBOOK_PRIMARY.map((item) => <button key={item.view} type="button" onClick={() => run(normalizeRoute({ view: item.view }))}>
                <span>
                  <strong>{item.label}</strong>
                  <small>{VIEW_HINT[item.view]}</small>
                </span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>)}
            </div>
            <div className="db-palette-more">
              <button type="button" onClick={() => run(normalizeRoute({ view: 'brief', tab: '', item: null }))}>Weekly brief</button>
              <button type="button" onClick={() => run(normalizeRoute({ view: 'approvals', tab: '', item: null }))}>Approvals</button>
            </div>
          </section>
        </>}

        {trimmed && <>
          {answer && <section className="db-ask-card" aria-label="Answer from Robin">
            <div className="db-ask-head">
              <Sparkles size={14} aria-hidden="true" />
              <span>Ask Robin</span>
            </div>
            <p>{answer.text}</p>
            <div className="db-ask-actions">
              {answer.actions.map((action, index) => <button
                key={action.label}
                type="button"
                className={index === 0 ? 'db-btn db-btn--primary' : 'db-btn db-btn--ghost'}
                onClick={() => run(action.route)}
              >{action.label} <ArrowRight size={14} aria-hidden="true" /></button>)}
            </div>
          </section>}

          {direct.length > 0 && <section aria-label="Search results">
            <p className="db-palette-label">{answer ? 'Related in the studio' : 'Results'}</p>
            <div className="db-palette-results">
              {direct.map((entry, index) => <button
                key={entry.id}
                type="button"
                className="db-palette-result"
                data-first={!answer && index === 0 ? 'true' : undefined}
                onClick={() => run(entry.route)}
              >
                <span className="db-palette-result-main">
                  <strong>{entry.label}</strong>
                  <small>{entry.hint}</small>
                </span>
                <span className="db-palette-result-group">{entry.group}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>)}
            </div>
          </section>}

          {!answer && direct.length === 0 && <p className="db-palette-empty">No matches yet. Try a client, a project, or a question like “What needs me today?”</p>}
        </>}
      </div>

      <footer className="db-palette-foot">
        <span><kbd>Enter</kbd> open first result</span>
        <span><kbd>Esc</kbd> close</span>
      </footer>
    </section>
  </div>;
}
