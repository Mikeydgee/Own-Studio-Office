'use client';

import Link from 'next/link';
import { SectionTabs } from '../daybook/SectionTabs';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  ArrowUpRight, BookOpen, BriefcaseBusiness, CalendarDays, ClipboardList, DraftingCompass, GitBranch,
  Laptop, Megaphone, MessagesSquare, Plus, ReceiptText, X
} from 'lucide-react';
import {
  buildOfficeDesks, officeOverview, type OfficeDeskView, type OfficeItemView, type OfficeTask, type OfficeWork
} from '../../lib/office';
import { ukDate, type Agent } from '../../lib/studio';
import { StudioFloor } from './floor';
import { NewTaskForm } from './new-task-form';
import './office.css';

const desks = {
  michael: ClipboardList,
  pam: MessagesSquare,
  meredith: DraftingCompass,
  oscar: ReceiptText,
  nick: Laptop,
  iris: BookOpen,
  angela: Megaphone
};

const studioClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });

function dueLabel(dueAt: string) {
  const date = new Date(dueAt);
  return Number.isFinite(date.getTime()) ? ukDate.format(date) : null;
}

function workloadText(desk: OfficeDeskView) {
  if (desk.state === 'unavailable') return 'Work unavailable';
  if (desk.openTasks === 0) return 'No open tasks';
  return `${desk.openTasks} open ${desk.openTasks === 1 ? 'task' : 'tasks'}`;
}

function Timing({ item }: { item: OfficeItemView }) {
  return <>
    {item.timing?.active && <p className="office-timing">
      <strong>{item.timing.label}</strong><span>{item.timing.note}</span>
    </p>}
    {item.timingDetail && <p className="office-eta">{item.timingDetail}</p>}
  </>;
}

function OverviewTile({ title, tone, children }: { title: string; tone?: 'alert'; children: ReactNode }) {
  return <div className="office-overview-tile" data-tone={tone}>
    <p className="eyebrow">{title}</p>
    {children}
  </div>;
}

function DeskCard({ desk, todayHref, onOpen }: {
  desk: OfficeDeskView; todayHref: (id: string) => string; onOpen: (agent: Agent) => void;
}) {
  const Icon = desks[desk.agent];
  const current = desk.current;
  const due = current?.task.due_at ? dueLabel(current.task.due_at) : null;

  return <li className="office-desk" data-desk={desk.agent} data-status={desk.state}
    data-load={desk.overloaded ? 'overloaded' : desk.openTasks === 0 ? 'idle' : 'normal'}>
    <div className="office-desk-header">
      <div className="office-person"><h3>{desk.name}</h3><p>{desk.role}</p></div>
      <div className="office-desk-icon" aria-hidden="true"><Icon size={26} strokeWidth={1.35} /></div>
    </div>
    <div className="office-assignment">
      <div className="office-badges">
        <p className="office-status" data-status={desk.state}><span aria-hidden="true" />{desk.stateLabel}</p>
        {desk.overloaded && <span className="office-badge" data-tone="warn">Overloaded</span>}
        {desk.overdueCount > 0 && <span className="office-badge" data-tone="alert">
          Review overdue{desk.overdueCount > 1 ? ` · ${desk.overdueCount}` : ''}
        </span>}
        {desk.ownerOnly && <span className="office-badge" data-tone="owner">Owner only</span>}
      </div>
      {current && <Link className="office-task" href={todayHref(current.task.id)} prefetch={false}>
        <span>{current.task.title}</span><ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
      </Link>}
      <p className="office-status-line">{desk.statusLine}</p>
      {current && <Timing item={current} />}
      <p className="office-next"><span>Next step</span>{desk.nextStep}</p>
    </div>
    <div className="office-desk-footer">
      {current && <span>{current.task.lane}</span>}
      {current && due && <span className="office-due" data-overdue={current.overdue}>
        {current.overdue ? 'Review overdue' : 'Review due'} <time dateTime={current.task.due_at ?? undefined}>{due}</time>
      </span>}
      <span className="office-workload" data-load={desk.overloaded ? 'overloaded' : desk.openTasks === 0 ? 'idle' : 'normal'}>
        {workloadText(desk)}
      </span>
    </div>
    <button type="button" className="office-desk-open" id={`office-open-${desk.agent}`} aria-haspopup="dialog"
      onClick={() => onOpen(desk.agent)}>
      Open desk{desk.openTasks > 1 ? ` · ${desk.openTasks} open` : ''}
    </button>
  </li>;
}

export function OfficeView({ work, openTasks, owner, now, preview, unavailable, partial }: {
  work: OfficeWork[]; openTasks?: OfficeTask[] | null; owner: boolean; now: Date;
  preview?: boolean; unavailable?: boolean; partial?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<() => void>(() => {});
  const lastClosed = useRef<Agent | null>(null);
  const wasAdding = useRef(false);

  const deskList = useMemo(
    () => buildOfficeDesks({ work, openTasks, owner, now, unavailable }),
    [work, openTasks, owner, now, unavailable]
  );
  const overview = useMemo(() => officeOverview(deskList), [deskList]);
  const open = deskList.reduce((total, desk) => total + desk.openTasks, 0);
  const waiting = deskList.reduce(
    (total, desk) => total + desk.items.filter((item) => item.state === 'review').length,
    0
  );

  const deskParam = searchParams.get('desk');
  const openDesk = deskParam ? deskList.find((desk) => desk.agent === deskParam) ?? null : null;
  const openAgent = openDesk?.agent ?? null;
  const adding = Boolean(openDesk && !preview && searchParams.get('new') === '1');
  const created = Boolean(openDesk && !adding && searchParams.get('notice') === 'created');
  const root = preview ? '/preview' : '/';
  const todayHref = (id: string) => `${root}?task=${id}#review`;

  const go = (next: { desk?: Agent | null; adding?: boolean }, mode: 'push' | 'replace') => {
    const params = new URLSearchParams(searchParams.toString());
    if (next.desk === null) {
      params.delete('desk');
      params.delete('new');
    }
    if (next.desk) {
      if (params.get('desk') !== next.desk) params.delete('new');
      params.set('desk', next.desk);
    }
    if (next.adding) params.set('new', '1');
    params.delete('notice');
    const query = params.toString();
    router[mode](`${pathname}${query ? `?${query}` : ''}`, { scroll: false });
  };
  const openDeskPanel = (agent: Agent) => go({ desk: agent }, 'push');
  const close = () => go({ desk: null }, 'replace');
  closeRef.current = close;

  useEffect(() => {
    if (openAgent) {
      lastClosed.current = openAgent;
      return;
    }
    if (lastClosed.current) {
      const id = lastClosed.current;
      lastClosed.current = null;
      document.getElementById(`office-open-${id}`)?.focus();
    }
  }, [openAgent]);

  useEffect(() => {
    if (!openAgent) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = [...dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
      )].filter((element) => element.getClientRects().length > 0);
      if (!focusables.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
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
    };
  }, [openAgent]);

  useEffect(() => {
    if (wasAdding.current && !adding && openDesk && dialogRef.current) dialogRef.current.focus();
    wasAdding.current = adding;
  }, [adding, openDesk]);

  return <>
    <header className="page-heading office-heading">
      <div>
        <h1>Office<span className="period" aria-hidden="true" /></h1>
        <p>See who’s working on what across Own. Interior Design.</p>
      </div>
      <div className="office-heading-actions">
        {!unavailable && <p className="office-open" data-waiting={waiting > 0}>
          <span className="office-open-dot" aria-hidden="true" />
          {open ? `${open} open ${open === 1 ? 'task' : 'tasks'}` : 'The studio is clear'}
          {waiting > 0 && <strong>{waiting} ready for you</strong>}
        </p>}
        <nav className="office-quick-links" aria-label="Office shortcuts">
          <Link className="button secondary" href={root}><CalendarDays size={15} aria-hidden /> Today</Link>
          <Link className="button secondary" href={preview ? '/preview' : '/projects'}>
            <BriefcaseBusiness size={15} aria-hidden /> Projects
          </Link>
          {!preview && <Link className="button secondary" href="/handoffs"><GitBranch size={15} aria-hidden /> Handoffs</Link>}
        </nav>
      </div>
    </header>
    {!preview && <SectionTabs section="work" active="office" owner={owner} />}
    {unavailable && <p className="notice" role="alert">The Desk couldn’t load current work. Try refreshing the page.</p>}
    {!unavailable && partial && <p className="notice" role="status">
      Some Office details could not be loaded. Counts or time estimates may be incomplete. Refresh to try again.
    </p>}

    <section className="office-overview" aria-label="Studio at a glance">
      <OverviewTile title="Needs the owner now" tone={overview.needsOwner.length ? 'alert' : undefined}>
        {overview.needsOwner.length
          ? <ul className="office-overview-list">{overview.needsOwner.map((item) =>
            <li key={item.agent}><button type="button" className="office-chip-button" onClick={() => openDeskPanel(item.agent)}>
              <strong>{item.name}</strong><span>{item.reason}</span>
            </button></li>)}</ul>
          : <p>Nothing needs the owner.</p>}
      </OverviewTile>
      <OverviewTile title="Overdue reviews" tone={overview.overdueReviews.length ? 'alert' : undefined}>
        {overview.overdueReviews.length
          ? <ul className="office-overview-list">{overview.overdueReviews.map((item) =>
            <li key={item.agent}><button type="button" className="office-chip-button" onClick={() => openDeskPanel(item.agent)}>
              <strong>{item.name}</strong><span>{item.count} overdue</span>
            </button></li>)}</ul>
          : <p>None overdue.</p>}
      </OverviewTile>
      <OverviewTile title="Delayed drafts" tone={overview.delayedDrafts.length ? 'alert' : undefined}>
        {overview.delayedDrafts.length
          ? <ul className="office-overview-list">{overview.delayedDrafts.map((item) =>
            <li key={item.agent}><button type="button" className="office-chip-button" onClick={() => openDeskPanel(item.agent)}>
              <strong>{item.name}</strong><span>{item.count} delayed</span>
            </button></li>)}</ul>
          : <p>No delayed drafts.</p>}
      </OverviewTile>
      <OverviewTile title="Overloaded" tone={overview.overloaded.length ? 'alert' : undefined}>
        {overview.overloaded.length
          ? <ul className="office-overview-list">{overview.overloaded.map((item) =>
            <li key={item.agent}><button type="button" className="office-chip-button" onClick={() => openDeskPanel(item.agent)}>
              <strong>{item.name}</strong><span>{item.count} open</span>
            </button></li>)}</ul>
          : <p>No desk is overloaded.</p>}
      </OverviewTile>
      <OverviewTile title="Idle">
        {overview.idle.length
          ? <ul className="office-overview-list office-overview-inline">{overview.idle.map((item) =>
            <li key={item.agent}><button type="button" className="office-chip-button" onClick={() => openDeskPanel(item.agent)}>
              <strong>{item.name}</strong>
            </button></li>)}</ul>
          : <p>Every desk has open work.</p>}
      </OverviewTile>
    </section>

    <section className="office-floor" id="office-floor" aria-labelledby="office-floor-title">
      <header className="office-floor-header">
        <h2 id="office-floor-title">Studio floor</h2>
        {preview
          ? <small>Sample data</small>
          : !unavailable && <small>Updated <time dateTime={now.toISOString()}>{studioClock.format(now)}</time> UK time</small>}
      </header>
      <StudioFloor work={work} owner={owner} now={now} preview={preview} unavailable={unavailable} />
    </section>
    <section className="office-detail" aria-labelledby="office-detail-title">
      <header className="office-detail-head">
        <h2 id="office-detail-title">Desk details</h2>
        <p>Every open task, its owner and the review deadline.</p>
      </header>
      <ul className="office-plan" data-finance={owner}>
        {deskList.map((desk) =>
          <DeskCard key={desk.agent} desk={desk} todayHref={todayHref} onOpen={openDeskPanel} />)}
      </ul>
    </section>

    <p className="office-note">
      Open a desk to see its work, what each task waits on and the next step. Opening a task lands on the same task in Today.
    </p>
    <details className="office-legend">
      <summary>How states and time estimates work</summary>
      <dl>
        <div><dt>Queued</dt><dd>Waiting for the draft worker to pick up the task.</dd></div>
        <div><dt>Drafting</dt><dd>The agent is writing a draft. A time estimate is guidance, not a promise. It shows only when that role has at least three completed drafts from the last 30 days. With fewer, the desk says an estimate is not ready instead of guessing.</dd></div>
        <div><dt>Ready for review</dt><dd>Waiting for a studio decision. The review date turns overdue after that day in UK time.</dd></div>
        <div><dt>Needs attention</dt><dd>The draft failed and needs a person to check it by hand.</dd></div>
        <div><dt>Delayed</dt><dd>The draft passed the 4-minute claim window, so the worker will retry it.</dd></div>
        <div><dt>Idle</dt><dd>No open tasks for this role.</dd></div>
        <div><dt>Overloaded</dt><dd>A role has four or more open tasks.</dd></div>
      </dl>
    </details>

    {openDesk && <div className="office-modal">
      <div className="office-modal-backdrop" onClick={close} aria-hidden="true" />
      <section className="office-dialog" role="dialog" aria-modal="true" aria-labelledby="office-desk-dialog-title"
        tabIndex={-1} ref={dialogRef}>
        <header className="office-dialog-head">
          <div className="office-dialog-title">
            <p className="eyebrow">{openDesk.ownerOnly ? 'Finance desk · owner only' : 'Studio desk'}</p>
            <h2 id="office-desk-dialog-title">{openDesk.name}<span className="period">.</span></h2>
            <p>{openDesk.role}</p>
          </div>
          <div className="office-dialog-head-right">
            <p className="office-status" data-status={openDesk.state}><span aria-hidden="true" />{openDesk.stateLabel}</p>
            <button type="button" className="quiet office-dialog-close" onClick={close} aria-label={`Close ${openDesk.name}’s desk`}>
              <X size={18} aria-hidden />
            </button>
          </div>
        </header>

        {created && <p className="notice office-dialog-notice" role="status">
          Task added for {openDesk.name}. It now shows on this desk and on Today.
        </p>}

        <dl className="office-dialog-summary">
          <div><dt>Status</dt><dd>
            {openDesk.stateLabel}{openDesk.statusLine && openDesk.statusLine !== openDesk.stateLabel ? ` · ${openDesk.statusLine}` : ''}
          </dd></div>
          <div><dt>Next step</dt><dd>{openDesk.nextStep}</dd></div>
          <div><dt>Workload</dt><dd>{workloadText(openDesk)}{openDesk.overloaded ? ' · Overloaded' : ''}</dd></div>
          {openDesk.ownerOnly && <div><dt>Access</dt><dd>Finance work is visible only to the owner.</dd></div>}
        </dl>

        <section className="office-dialog-section" aria-labelledby="office-work-title">
          <div className="office-dialog-section-head">
            <h3 id="office-work-title">Open work · {openDesk.openTasks}</h3>
            {openDesk.overloaded && <span className="office-badge" data-tone="warn">Overloaded</span>}
          </div>
          {openDesk.items.length
            ? <ol className="office-work-list">{openDesk.items.map((item) => {
              const due = item.task.due_at ? dueLabel(item.task.due_at) : null;
              return <li className="office-work-item" data-status={item.state} key={item.task.id}>
                <div className="office-work-head">
                  <strong>{item.task.title}</strong>
                  <span className="office-badge">{item.stateLabel}</span>
                </div>
                <div className="office-work-meta">
                  <span>{item.task.lane}</span>
                  {due && <span data-overdue={item.overdue}>
                    {item.overdue ? 'Review overdue · was due' : 'Review due'} <time dateTime={item.task.due_at ?? undefined}>{due}</time>
                  </span>}
                  {!due && <span>No review date</span>}
                  {item.ownerOnly && <span>Owner only</span>}
                </div>
                <Timing item={item} />
                <dl className="office-work-facts">
                  <dt>Waits on</dt><dd>{item.wait}</dd>
                  <dt>Next step</dt><dd>{item.nextStep}</dd>
                </dl>
                {item.task.detail && <details>
                  <summary>Brief preview</summary>
                  <p>{item.task.detail}</p>
                </details>}
                <div className="office-work-links">
                  <Link className="text-link" href={todayHref(item.task.id)} prefetch={false}>
                    Open in Today <ArrowUpRight size={13} aria-hidden />
                  </Link>
                </div>
              </li>;
            })}</ol>
            : <p className="muted">
              {openDesk.state === 'idle'
                ? `${openDesk.name} has no open tasks.`
                : openDesk.state === 'unavailable'
                  ? 'Work could not be loaded. Refresh the page to try again.'
                  : 'No open tasks could be shown. Refresh the page to try again.'}
            </p>}
          {openDesk.openTasks > openDesk.items.length && openDesk.items.length > 0 && <p className="office-dialog-note">
            Showing {openDesk.items.length} of {openDesk.openTasks} open tasks. Refresh to try again.
          </p>}
        </section>

        {preview
          ? <p className="office-dialog-note">Sample workspace. Adding new tasks is turned off in preview.</p>
          : adding
            ? <NewTaskForm agent={openDesk.agent} name={openDesk.name} role={openDesk.role}
              onCancel={() => go({ desk: openDesk.agent }, 'replace')} />
            : <div className="office-dialog-actions">
              <button type="button" className="button" onClick={() => go({ desk: openDesk.agent, adding: true }, 'push')}>
                <Plus size={15} aria-hidden /> Add a task for {openDesk.name}
              </button>
              <button type="button" className="button secondary" onClick={close}>Close</button>
            </div>}
      </section>
    </div>}
  </>;
}
