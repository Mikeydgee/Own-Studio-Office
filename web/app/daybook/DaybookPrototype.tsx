'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import {
  ArrowUpRight, BriefcaseBusiness, CalendarDays, ListTodo, Menu, Search, Users, X, type LucideIcon
} from 'lucide-react';
import {
  DAYBOOK_EXTRA_WORK, DAYBOOK_NEEDS, type NeedLink, type NeedOutcome, type Resolution, type View
} from './data';
import {
  DAYBOOK_PRIMARY, daybookHref, defaultItemFor, defaultTabFor, normalizeRoute, parseDaybookSearch, type DaybookRoute
} from './routes';
import { TodayView } from './TodayView';
import { WorkView } from './WorkView';
import { ProjectsView } from './ProjectsView';
import { ClientsView } from './ClientsView';
import { SearchPalette } from './SearchPalette';
import { ApprovalsView, BriefView, MoneyView, StudioView } from './MoreViews';
import { isPlainClick } from './ui';

const INITIAL_DRAFTS: Record<string, string> = Object.fromEntries(DAYBOOK_NEEDS.map((need) => [need.id, need.draft]));

const BOTTOM_ITEMS: { view: View; label: string; icon: LucideIcon }[] = [
  { view: 'today', label: 'Today', icon: CalendarDays },
  { view: 'work', label: 'Work', icon: ListTodo },
  { view: 'projects', label: 'Projects', icon: BriefcaseBusiness },
  { view: 'clients', label: 'Clients', icon: Users }
];

const MORE_LINKS: { view: View; label: string; detail: string }[] = [
  { view: 'money', label: 'Money', detail: 'Finance, procurement and growth' },
  { view: 'studio', label: 'Studio', detail: 'own.site, team, templates and settings' },
  { view: 'brief', label: 'Weekly brief', detail: 'What moved this week and what is next' },
  { view: 'approvals', label: 'Approvals', detail: 'Templates and messages to sign off' }
];

export function DaybookPrototype({ initialRoute }: { initialRoute: DaybookRoute }) {
  const [route, setRoute] = useState<DaybookRoute>(() => normalizeRoute(initialRoute));
  const [deskTheme, setDeskTheme] = useState<'evening' | 'day'>('evening');
  const [resolved, setResolved] = useState<Record<string, Resolution>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>(INITIAL_DRAFTS);
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undoId?: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);

  const openNeed = (state: Record<string, Resolution> = resolved) => DAYBOOK_NEEDS.find((need) => !state[need.id]);
  const workQueueEntry = (state: Record<string, Resolution> = resolved) => openNeed(state)?.id
    ?? DAYBOOK_EXTRA_WORK.find((work) => work.status !== 'done')?.id
    ?? DAYBOOK_EXTRA_WORK[DAYBOOK_EXTRA_WORK.length - 1]?.id
    ?? null;

  function navigate(patch: Partial<DaybookRoute>, mode: 'push' | 'replace' = 'push') {
    const base: Partial<DaybookRoute> = { ...route, ...patch };
    if (patch.view !== undefined && patch.view !== route.view) {
      base.tab = patch.tab ?? defaultTabFor(patch.view);
      base.item = patch.item !== undefined ? patch.item : defaultItemFor(patch.view, base.tab);
    } else if (patch.tab !== undefined && patch.tab !== route.tab) {
      base.item = patch.item !== undefined ? patch.item : defaultItemFor(route.view, patch.tab);
    }
    const next = normalizeRoute(base);
    setRoute(next);
    setMoreOpen(false);
    if (mode === 'replace') window.history.replaceState(null, '', daybookHref(next));
    else window.history.pushState(null, '', daybookHref(next));
    if (next.view !== route.view || next.tab !== route.tab) window.scrollTo(0, 0);
  }

  function goToView(view: View) {
    const tab = defaultTabFor(view);
    let item: string | null = null;
    if (view === 'today') item = openNeed()?.id ?? 'need-brief';
    if (view === 'work') item = workQueueEntry();
    if (view === 'projects') item = 'project-garden';
    if (view === 'clients') item = 'client-alex';
    navigate({ view, tab, item }, 'push');
  }

  const closeSearch = useCallback(() => setSearchOpen(false), []);

  useEffect(() => {
    const onPop = () => setRoute(parseDaybookSearch(window.location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((current) => !current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // The More sheet closes when the viewport leaves the phone layout.
  useEffect(() => {
    if (!moreOpen) return;
    const phone = window.matchMedia('(max-width: 980px)');
    const leavePhone = () => { if (!phone.matches) setMoreOpen(false); };
    phone.addEventListener('change', leavePhone);
    return () => phone.removeEventListener('change', leavePhone);
  }, [moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMoreOpen(false);
        window.setTimeout(() => moreRef.current?.focus(), 0);
        return;
      }
      if (event.key !== 'Tab' || !sheetRef.current) return;
      const focusable = Array.from(sheetRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'))
        .filter((element) => element.offsetParent !== null);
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
    sheetRef.current?.querySelector<HTMLElement>('button, a[href]')?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  function handleDraft(id: string, value: string) {
    setDrafts((current) => ({ ...current, [id]: value }));
  }

  function handleResolve(id: string, outcome: NeedOutcome, note?: string) {
    const need = DAYBOOK_NEEDS.find((entry) => entry.id === id);
    if (!need) return;
    setResolved((current) => ({ ...current, [id]: { outcome, note } }));
    setToast({
      text: outcome === 'approved' ? need.approveDone : need.changesDone,
      undoId: id
    });
  }

  function handleUndo(id: string) {
    setResolved((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setToast(null);
  }

  function handleReset() {
    setResolved({});
    setDrafts(INITIAL_DRAFTS);
    setMoreOpen(false);
    setSearchOpen(false);
    setToast({ text: 'Sample workspace reset. Every example decision is back.' });
    navigate({ view: 'today', tab: '', item: 'need-brief' }, 'replace');
  }

  function handleTab(tab: string) {
    let item: string | null;
    if (route.view === 'work' && tab === 'queue') item = workQueueEntry();
    else if (route.view === 'clients' && tab === 'clients') item = route.item?.startsWith('client-') ? route.item : 'client-alex';
    else if (route.view === 'clients' && tab === 'questions') item = route.item?.startsWith('question-') ? route.item : 'question-garden';
    else if (route.view === 'projects') item = route.item?.startsWith('project-') ? route.item : 'project-garden';
    else item = null;
    navigate({ tab, item }, 'push');
  }

  function handleNavClick(event: MouseEvent<HTMLAnchorElement>, view: View) {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    goToView(view);
  }

  function handleHomeClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    goToView('today');
  }

  function handleOpenWorkItem(id: string) {
    navigate({ view: 'work', tab: 'queue', item: id }, 'push');
  }

  const navHref = (view: View) => daybookHref(normalizeRoute({ view, tab: defaultTabFor(view) }));
  const topActive = (view: View) => {
    if (view === 'today') return ['today', 'brief', 'approvals'].includes(route.view);
    return route.view === view;
  };
  const bottomActive = (view: View) => view === 'today'
    ? ['today', 'brief', 'approvals'].includes(route.view)
    : route.view === view;

  return <div className="daybook" data-desk-theme={route.view === 'today' ? deskTheme : undefined}>
    <a className="db-skip" href="#db-main">Skip to workspace</a>

    <header className="db-top">
      <div className="db-top-inner">
        <a className="db-brand" href="/preview" aria-label="Own. Studio Desk Prototype home" onClick={handleHomeClick}>
          <img src={route.view === 'today' && deskTheme === 'day' ? '/own-light.png' : '/own-dark.png'}
            alt="Own. Interior Design" width={1200} height={406} />
          <span className="db-brand-name">Studio Desk</span>{' '}
          <span className="db-proto">Prototype</span>
        </a>
        <nav className="db-nav" aria-label="Primary">
          {DAYBOOK_PRIMARY.map((item) => <a
            key={item.view}
            href={navHref(item.view)}
            aria-current={topActive(item.view) ? 'page' : undefined}
            onClick={(event) => handleNavClick(event, item.view)}
          >{item.label}</a>)}
        </nav>
        <div className="db-top-tools">
          <button type="button" className="db-search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search or ask Robin K" aria-haspopup="dialog">
            <Search size={15} aria-hidden="true" />
            <span>Search or ask Robin</span>
            <kbd aria-hidden="true">⌘K</kbd>
          </button>
          <button type="button" className="db-top-search-icon" onClick={() => setSearchOpen(true)} aria-label="Search or ask Robin" aria-haspopup="dialog">
            <Search size={19} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>

    <main id="db-main" className="db-main" tabIndex={-1}>
      {route.view === 'today' && <TodayView
        resolved={resolved}
        drafts={drafts}
        selectedId={route.item}
        onSelect={(id) => navigate({ view: 'today', tab: '', item: id }, 'replace')}
        onDraft={handleDraft}
        onResolve={handleResolve}
        onUndo={handleUndo}
        onOpenWork={(id) => handleOpenWorkItem(id)}
        onNavigate={(patch) => navigate(patch, 'push')}
        theme={deskTheme}
        onTheme={setDeskTheme}
      />}

      {route.view === 'work' && <WorkView
        tab={route.tab}
        item={route.item}
        resolved={resolved}
        drafts={drafts}
        onTab={handleTab}
        onSelect={(id) => navigate({ view: 'work', tab: 'queue', item: id }, 'replace')}
        onDraft={handleDraft}
        onResolve={handleResolve}
        onUndo={handleUndo}
        onOpenLink={(link) => navigate(normalizeRoute(link as Partial<DaybookRoute>), 'push')}
        onOpenWorkItem={handleOpenWorkItem}
      />}

      {route.view === 'projects' && <ProjectsView
        tab={route.tab}
        item={route.item}
        onTab={handleTab}
        onSelect={(id) => navigate({ view: 'projects', item: id }, 'replace')}
        onNavigate={(patch) => navigate(patch, 'push')}
      />}

      {route.view === 'clients' && <ClientsView
        tab={route.tab}
        item={route.item}
        resolved={resolved}
        drafts={drafts}
        onTab={handleTab}
        onSelect={(id) => navigate({ view: 'clients', item: id }, 'replace')}
        onDraft={handleDraft}
        onResolve={handleResolve}
        onUndo={handleUndo}
        onNavigate={(patch) => navigate(patch, 'push')}
      />}

      {route.view === 'money' && <MoneyView
        tab={route.tab}
        onTab={handleTab}
        onNavigate={(patch) => navigate(patch, 'push')}
      />}

      {route.view === 'studio' && <StudioView
        tab={route.tab}
        onTab={handleTab}
        onNavigate={(patch) => navigate(patch, 'push')}
      />}

      {route.view === 'brief' && <BriefView
        resolved={resolved}
        onNavigate={(patch) => navigate(patch, 'push')}
      />}

      {route.view === 'approvals' && <ApprovalsView
        resolved={resolved}
        onNavigate={(patch) => navigate(patch, 'push')}
      />}
    </main>

    <footer className="db-footer">
      <p>Own. Interior Design <span aria-hidden="true">·</span> Studio Desk prototype</p>
      <p>Sample workspace. Nothing here is sent or saved. <button type="button" className="db-link" onClick={handleReset}>Reset sample</button></p>
    </footer>

    <nav className="db-bottom-nav" aria-label="Primary">
      {BOTTOM_ITEMS.map((item) => {
        const Icon = item.icon;
        return <a
          key={item.view}
          href={navHref(item.view)}
          aria-current={bottomActive(item.view) ? 'page' : undefined}
          onClick={(event) => handleNavClick(event, item.view)}
        >
          <Icon size={19} strokeWidth={1.65} aria-hidden="true" />
          <span>{item.label}</span>
        </a>;
      })}
      <button
        ref={moreRef}
        type="button"
        className="db-bottom-more"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        aria-current={['money', 'studio'].includes(route.view) ? 'page' : undefined}
        onClick={() => setMoreOpen(true)}
      >
        <Menu size={19} strokeWidth={1.65} aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>

    {searchOpen && <SearchPalette
      resolved={resolved}
      onClose={closeSearch}
      onOpen={(next) => {
        setSearchOpen(false);
        navigate(normalizeRoute(next), 'push');
      }}
    />}

    {moreOpen && <div className="db-sheet-backdrop" onClick={() => setMoreOpen(false)}>
      <div
        className="db-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="More pages"
        ref={sheetRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="db-sheet-head">
          <strong>More</strong>
          <button type="button" className="db-icon-btn" onClick={() => { setMoreOpen(false); window.setTimeout(() => moreRef.current?.focus(), 0); }} aria-label="Close menu"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="db-sheet-body">
          {MORE_LINKS.map((link, index) => <button
            key={link.view}
            type="button"
            className="db-sheet-link"
            data-first={index === 0 ? 'true' : undefined}
            onClick={() => { setMoreOpen(false); goToView(link.view); }}
          >
            <span>
              <strong>{link.label}</strong>
              <small>{link.detail}</small>
            </span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>)}
        </div>
        <footer className="db-sheet-foot">
          <a href="https://www.own-id.co.uk/" target="_blank" rel="noreferrer">Studio website <ArrowUpRight size={14} aria-hidden="true" /></a>
          <button type="button" className="db-link" onClick={handleReset}>Reset sample</button>
        </footer>
      </div>
    </div>}

    {toast && <div className="db-toast" role="status">
      <span>{toast.text}</span>
      {toast.undoId && <button type="button" onClick={() => handleUndo(toast.undoId!)}>Undo</button>}
    </div>}
  </div>;
}
