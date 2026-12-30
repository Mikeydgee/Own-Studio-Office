'use client';

import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { DeskLanding, type DeskItem, type DeskLane, type DeskTheme } from './DeskLanding';

export interface TodayLaneOption {
  id: string;
  label: string;
}

export interface TodaySheetMeta {
  label: string;
  value: string;
}

export interface TodayEntry {
  id: string;
  kind: string;
  lane: string;
  kindLabel: string;
  title: string;
  meta: string;
  count?: number;
  titleMeta: TodaySheetMeta[];
  content: ReactNode;
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** Same URL shape the server used for deep links and shared decisions. */
function deskHref({ item, lane }: { item?: string | null; lane?: string }) {
  const search = new URLSearchParams();
  if (item) search.set('item', item);
  if (lane && lane !== 'all') search.set('lane', lane);
  const query = search.toString();
  return `/${query ? `?${query}` : ''}#today-sheet`;
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * The live Quiet Desk. Every decision in the rail arrives with its sheet
 * already loaded, so the arrow buttons, the rail, the arrow keys and the lane
 * chips switch in place and the new sheet slides in from the side it came from.
 */
export function TodayDesk({
  theme,
  dateLine,
  greeting,
  lede,
  headLinks,
  stats,
  lanes: laneOptions,
  entries,
  initialLane,
  initialItem,
  waiting,
  clearDetail,
  railFoot,
  studioSummary,
  studio
}: {
  theme: DeskTheme;
  dateLine: string;
  greeting: string;
  lede: string;
  headLinks: ReactNode;
  stats: { label: string; value: string }[];
  lanes: TodayLaneOption[];
  entries: TodayEntry[];
  initialLane: string;
  initialItem: string | null;
  waiting: number;
  clearDetail: string;
  railFoot?: ReactNode;
  studioSummary: string;
  studio: ReactNode;
}) {
  const [lane, setLane] = useState(initialLane);
  const [requestedItem, setRequestedItem] = useState<string | null>(initialItem);
  const [slide, setSlide] = useState<-1 | 1 | null>(null);

  const laneEntries = useMemo(
    () => lane === 'all' ? entries : entries.filter((entry) => entry.lane === lane),
    [entries, lane]
  );
  const selectedEntry = laneEntries.find((entry) => entry.id === requestedItem) ?? laneEntries[0] ?? null;
  const selectedId = selectedEntry?.id ?? null;
  const selectedIndex = selectedEntry ? laneEntries.findIndex((entry) => entry.id === selectedEntry.id) : -1;
  const laneLabel = laneOptions.find((entry) => entry.id === lane)?.label ?? 'All';
  const waitingInLane = lane === 'all' ? waiting : laneEntries.reduce((sum, entry) => sum + (entry.count ?? 1), 0);
  const previousEntry = laneEntries.length > 1 && selectedIndex >= 0
    ? laneEntries[(selectedIndex - 1 + laneEntries.length) % laneEntries.length] : null;
  const nextEntry = laneEntries.length > 1 && selectedIndex >= 0
    ? laneEntries[(selectedIndex + 1) % laneEntries.length] : null;

  function pushUrl(item: string | null, nextLane = lane) {
    window.history.pushState(null, '', deskHref({ item, lane: nextLane }));
  }

  function choose(entryId: string, direction?: -1 | 1) {
    const nextIndex = laneEntries.findIndex((entry) => entry.id === entryId);
    if (nextIndex < 0 || selectedId === entryId) return;
    const nextDirection = direction ?? (selectedIndex >= 0 && nextIndex < selectedIndex ? -1 : 1);
    setRequestedItem(entryId);
    setSlide(nextDirection);
    pushUrl(entryId);
  }

  function move(direction: -1 | 1) {
    if (!selectedEntry || laneEntries.length < 2) return;
    const next = laneEntries[(selectedIndex + direction + laneEntries.length) % laneEntries.length];
    choose(next.id, direction);
  }

  function changeLane(nextLane: string) {
    if (nextLane === lane) return;
    const nextLaneEntries = nextLane === 'all' ? entries : entries.filter((entry) => entry.lane === nextLane);
    // Keep the open decision when it belongs to the new lane, as the server links did.
    const kept = selectedEntry && (nextLane === 'all' || selectedEntry.lane === nextLane) ? selectedEntry : null;
    const nextSelected = kept ?? nextLaneEntries[0] ?? null;
    setLane(nextLane);
    setRequestedItem(nextSelected?.id ?? null);
    setSlide(null);
    pushUrl(kept?.id ?? null, nextLane);
  }

  // Back and Forward move through the decisions the same way the arrows do.
  const entryData = useRef({ entries, laneOptions });
  entryData.current = { entries, laneOptions };
  useEffect(() => {
    function onPop() {
      const params = new URLSearchParams(window.location.search);
      const rawLane = params.get('lane');
      const nextLane = entryData.current.laneOptions.some((entry) => entry.id === rawLane) ? rawLane! : 'all';
      const rawItem = params.get('item');
      const list = nextLane === 'all' ? entryData.current.entries : entryData.current.entries.filter((entry) => entry.lane === nextLane);
      setLane(nextLane);
      setRequestedItem(rawItem && list.some((entry) => entry.id === rawItem) ? rawItem : list[0]?.id ?? null);
      setSlide(null);
    }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const items: DeskItem[] = laneEntries.map((entry) => ({
    id: entry.id,
    href: deskHref({ item: entry.id, lane }),
    kind: entry.kind,
    kindLabel: entry.kindLabel,
    title: entry.title,
    meta: entry.meta,
    current: entry.id === selectedId,
    count: entry.count,
    onSelect: () => choose(entry.id)
  }));

  const lanes: DeskLane[] = laneOptions.map((entry) => {
    const kept = selectedEntry && (entry.id === 'all' || selectedEntry.lane === entry.id) ? selectedEntry : null;
    return {
      id: entry.id,
      label: entry.label,
      href: deskHref({ item: kept?.id ?? null, lane: entry.id }),
      active: lane === entry.id,
      onSelect: () => changeLane(entry.id)
    };
  });

  const progressText = selectedEntry
    ? `Decision ${selectedIndex + 1} of ${laneEntries.length} · ${waitingInLane} waiting`
    : lane === 'all' ? 'All clear · 0 waiting' : `${laneLabel} · 0 waiting`;

  const sheet = selectedEntry
    ? <article key={selectedEntry.id} className="dsk-sheet" id="today-sheet" tabIndex={-1} aria-label="Selected decision"
      data-slide={slide === 1 ? 'next' : slide === -1 ? 'prev' : undefined}>
      <dl className="dsk-titleblock">
        {selectedEntry.titleMeta.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
        <div><dt>Sheet</dt><dd>{pad2(selectedIndex + 1)} / {pad2(laneEntries.length)}</dd></div>
      </dl>
      {selectedEntry.content}
    </article>
    : <article key={`clear-${lane}`} className="dsk-sheet dsk-sheet--clear" id="today-sheet" tabIndex={-1} aria-label="Selected decision">
      <span className="dsk-clear-mark" aria-hidden="true"><Check size={24} strokeWidth={1.8} /></span>
      <p className="dsk-kicker">{lane === 'all' ? 'All clear' : `${laneLabel} · Nothing waiting`}</p>
      <h2>{lane === 'all'
        ? <>You’re clear<span className="dsk-dot" aria-hidden="true">.</span></>
        : <>Nothing in this lane<span className="dsk-dot" aria-hidden="true">.</span></>}</h2>
      <p className="dsk-detail">{lane === 'all'
        ? clearDetail
        : `No ${laneLabel.toLowerCase()} decisions are waiting for you right now.`}</p>
      <div className="dsk-action-row">
        <Link className="dsk-btn dsk-btn--ghost" href="/work">See what is moving <ArrowRight size={16} aria-hidden="true" /></Link>
        {lane !== 'all' && <Link className="dsk-btn dsk-btn--ghost" href={deskHref({})}
          onClick={(event) => {
            if (!plainClick(event)) return;
            event.preventDefault();
            changeLane('all');
          }}>Show all decisions</Link>}
      </div>
    </article>;

  return <DeskLanding
    theme={theme}
    dateLine={dateLine}
    greeting={greeting}
    lede={lede}
    headLinks={headLinks}
    stats={stats}
    lanes={lanes}
    waiting={waiting}
    items={items}
    railEmpty={lane === 'all' ? 'Nothing is waiting for you.' : `No ${laneLabel.toLowerCase()} decisions are waiting.`}
    railFoot={railFoot}
    progressText={progressText}
    prevHref={previousEntry ? deskHref({ item: previousEntry.id, lane }) : null}
    nextHref={nextEntry ? deskHref({ item: nextEntry.id, lane }) : null}
    onMove={move}
    sheet={sheet}
    studioSummary={studioSummary}
    studio={studio}
  />;
}
