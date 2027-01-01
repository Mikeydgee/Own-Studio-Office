'use client';

import Link from 'next/link';
import { Radio } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { feedBlockerPresentation, type FeedItem, type StudioFeed as StudioFeedData } from '../lib/studio-feed';
import { completeFeedTask, dismissFeedItem, reportFeedIssue, type FeedActionResult } from './feed-actions';

const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' });
const dayKey = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });

function when(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  return dayKey.format(date) === dayKey.format(now)
    ? timeFormat.format(date)
    : `${dayFormat.format(date)} · ${timeFormat.format(date)}`;
}

function feedKey(items: FeedItem[]) {
  return items.map((item) => item.id).join('|');
}

/** The owner's live wire of agent work. It polls, so new activity appears alone. */
export function StudioFeed({ initial, unavailable }: { initial: StudioFeedData; unavailable?: boolean }) {
  const [feed, setFeed] = useState(initial);
  const [fresh, setFresh] = useState(false);
  const [feedUnavailable, setFeedUnavailable] = useState(Boolean(unavailable));
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [issueFor, setIssueFor] = useState<FeedItem | null>(null);
  const [issueText, setIssueText] = useState('');
  const latest = useRef(feedKey(initial.items));
  const issueDialog = useRef<HTMLDialogElement>(null);
  const issueTextarea = useRef<HTMLTextAreaElement>(null);
  const issueReturnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let alive = true;
    let flash: number | undefined;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/studio-feed', { cache: 'no-store' });
        if (!response.ok) { if (alive) setFeedUnavailable(true); return; }
        const data = await response.json() as { feed?: StudioFeedData; unavailable?: boolean };
        if (!alive) return;
        if (!data.feed || !Array.isArray(data.feed.items)) { setFeedUnavailable(true); return; }
        setFeedUnavailable(data.unavailable === true);
        const next = feedKey(data.feed.items);
        if (next !== latest.current) {
          latest.current = next;
          setFresh(true);
          window.clearTimeout(flash);
          flash = window.setTimeout(() => setFresh(false), 4000);
        }
        setFeed(data.feed);
      } catch {
        // Keep the last feed on screen without treating it as a fresh complete check.
        if (alive) setFeedUnavailable(true);
      }
    };
    const timer = window.setInterval(load, 5000);
    const wake = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', wake);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(flash);
      document.removeEventListener('visibilitychange', wake);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Native <dialog>: modal focus trap, Escape close and focus return to Issue.
  useEffect(() => {
    const node = issueDialog.current;
    if (!node) return;
    if (issueFor) {
      issueReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!node.open) node.showModal();
      issueTextarea.current?.focus();
      return;
    }
    if (node.open) node.close();
    const target = issueReturnFocus.current;
    issueReturnFocus.current = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }, [issueFor]);

  const run = async (item: FeedItem, action: () => Promise<FeedActionResult>) => {
    setBusy(item.id);
    setNotice(null);
    try {
      const result = await action();
      if (!result.ok) { setNotice(result.error); return; }
      setFeed((current) => ({ ...current, items: current.items.filter((row) => row.id !== item.id) }));
      setNotice(result.message);
    } catch {
      setNotice('The action did not finish. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const sendIssue = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!issueFor) return;
    const item = issueFor;
    setBusy(item.id);
    setNotice(null);
    try {
      const result = await reportFeedIssue({
        itemId: item.id, title: item.title, state: item.state, text: item.text, issue: issueText
      });
      if (!result.ok) { setNotice(result.error); return; }
      setFeed((current) => ({ ...current, items: current.items.filter((row) => row.id !== item.id) }));
      setNotice(result.message);
      setIssueFor(null);
      setIssueText('');
    } catch {
      setNotice('The issue did not send. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const blockerDisplay = feedBlockerPresentation(feedUnavailable);
  const chips = [
    feed.blockers.review > 0 && {
      key: 'review', tone: 'action', href: '/?filter=review#work-queue',
      label: `${feed.blockers.review} waiting for your review`
    },
    feed.blockers.questions > 0 && {
      key: 'questions', tone: 'action', href: '/handoffs',
      label: `${feed.blockers.questions} question${feed.blockers.questions === 1 ? '' : 's'} on Robin Banks`
    },
    feed.blockers.queue > 0 && {
      key: 'queue', tone: 'progress', href: '/?filter=queue#work-queue',
      label: `${feed.blockers.queue} with the agents`
    },
    feed.blockers.failed > 0 && {
      key: 'failed', tone: 'alert', href: blockerDisplay.failedHref,
      label: `${feed.blockers.failed} need${feed.blockers.failed === 1 ? 's' : ''} a check`
    },
    feed.blockers.mail > 0 && {
      key: 'mail', tone: 'alert', href: null,
      label: `${feed.blockers.mail} email${feed.blockers.mail === 1 ? '' : 's'} need${feed.blockers.mail === 1 ? 's' : ''} attention`
    }
  ].filter(Boolean) as { key: string; tone: string; href: string | null; label: string }[];

  return <section className="panel studio-feed" aria-labelledby="studio-feed-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Internal comms</p><h2 id="studio-feed-title">Live agent feed</h2></div>
      <span className="studio-feed-live" data-fresh={fresh ? 'true' : undefined}>
        <Radio size={14} aria-hidden /> {fresh ? 'New activity' : 'Live'}
      </span>
    </div>
    <p className="studio-feed-note">What each agent is doing, what they passed on, and what is holding work up. This updates by itself.</p>
    <div className="studio-feed-blockers" aria-label="What is holding work up">
      {chips.length
        ? chips.map((chip) => chip.href
          ? <Link key={chip.key} className="feed-blocker" data-tone={chip.tone} href={chip.href}>{chip.label}</Link>
          : <span key={chip.key} className="feed-blocker" data-tone={chip.tone}>{chip.label}</span>)
        : <span className="feed-blocker">{blockerDisplay.emptyText}</span>}
    </div>
    {feedUnavailable && <p className="studio-feed-warn muted" role="status">Some activity could not be loaded. The next update will try again.</p>}
    <p className="sr-only" role="status">{fresh ? 'New activity in the agent feed.' : ''}</p>
    {notice && <p className="feed-notice" role="status">{notice}</p>}
    {feed.items.length
      ? <ol className="feed-list" aria-live="polite">
        {feed.items.map((item) => <li className="feed-item" key={item.id} data-tone={item.tone} data-kind={item.kind}>
          <div className="feed-item-top">
            <span className="feed-who">
              {item.agent && <span className="feed-pulse" data-pulse={item.pulse ?? 'idle'} aria-hidden="true" />}
              {item.who}
            </span>
            <time className="feed-time" dateTime={item.at}>{when(item.at)}</time>
          </div>
          <div className="feed-item-main">
            <strong className="feed-title">{item.title}</strong>
            <span className="feed-state" data-tone={item.tone}>{item.state}</span>
          </div>
          {item.text && <p className="feed-text">{item.text}</p>}
          {item.href && <Link className="feed-link" href={item.href}>Open</Link>}
          <div className="feed-actions">
            <button type="button" className="feed-action" disabled={busy === item.id}
              onClick={() => void run(item, () => dismissFeedItem(item.id))}>Dismiss</button>
            {item.task_id && item.task_status === 'review' && <button type="button" className="feed-action"
              disabled={busy === item.id}
              onClick={() => void run(item, () => completeFeedTask(item.task_id!))}>Complete</button>}
            <button type="button" className="feed-action" data-kind="issue" disabled={busy === item.id}
              onClick={() => { setIssueFor(item); setIssueText(''); }}>Issue</button>
          </div>
        </li>)}
      </ol>
      : <p className="empty">No agent activity yet. Work appears here as the agents start.</p>}
    <dialog ref={issueDialog} className="feed-modal" aria-labelledby="feed-issue-title"
      onCancel={(event) => { event.preventDefault(); setIssueFor(null); }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) setIssueFor(null); }}>
      {issueFor && <div className="feed-modal-card">
        <p className="eyebrow">Report an issue</p>
        <h3 id="feed-issue-title">{issueFor.title}</h3>
        <p className="feed-modal-state">{issueFor.state}</p>
        <form className="stack" onSubmit={sendIssue}>
          <label>What is the issue?
            <textarea ref={issueTextarea} value={issueText} onChange={(event) => setIssueText(event.target.value)}
              rows={4} maxLength={2000} required
              placeholder="Say what is wrong or what Robin Banks should check." />
          </label>
          <div className="feed-modal-actions">
            <button type="button" className="quiet" onClick={() => setIssueFor(null)}>Cancel</button>
            <button className="button" disabled={busy === issueFor.id || issueText.trim().length < 8}>Send to Robin Banks</button>
          </div>
        </form>
      </div>}
    </dialog>
  </section>;
}
