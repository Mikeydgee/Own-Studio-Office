'use client';

import Link from 'next/link';
import { Radio } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FeedItem, StudioFeed as StudioFeedData } from '../lib/studio-feed';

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
  const latest = useRef(feedKey(initial.items));

  useEffect(() => {
    let alive = true;
    let flash: number | undefined;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/studio-feed', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json() as { feed?: StudioFeedData };
        if (!alive || !data.feed || !Array.isArray(data.feed.items)) return;
        const next = feedKey(data.feed.items);
        if (next !== latest.current) {
          latest.current = next;
          setFresh(true);
          window.clearTimeout(flash);
          flash = window.setTimeout(() => setFresh(false), 4000);
        }
        setFeed(data.feed);
      } catch {
        // Keep the last feed on screen. The next poll tries again.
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

  const chips = [
    feed.blockers.review > 0 && {
      key: 'review', tone: 'action', href: '/?filter=review#work-queue',
      label: `${feed.blockers.review} waiting for your review`
    },
    feed.blockers.questions > 0 && {
      key: 'questions', tone: 'action', href: '/handoffs',
      label: `${feed.blockers.questions} question${feed.blockers.questions === 1 ? '' : 's'} on Michael`
    },
    feed.blockers.queue > 0 && {
      key: 'queue', tone: 'progress', href: '/?filter=queue#work-queue',
      label: `${feed.blockers.queue} with the agents`
    },
    feed.blockers.failed > 0 && {
      key: 'failed', tone: 'alert', href: '/?filter=queue#work-queue',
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
        : <span className="feed-blocker" data-tone="done">Nothing is blocked.</span>}
    </div>
    {unavailable && <p className="studio-feed-warn muted" role="status">Some activity could not be loaded. The next update will try again.</p>}
    <p className="sr-only" role="status">{fresh ? 'New activity in the agent feed.' : ''}</p>
    {feed.items.length
      ? <ol className="feed-list" aria-live="polite">
        {feed.items.map((item) => <li className="feed-item" key={item.id} data-tone={item.tone} data-kind={item.kind}>
          <div className="feed-item-top">
            <span className="feed-who">{item.who}</span>
            <time className="feed-time" dateTime={item.at}>{when(item.at)}</time>
          </div>
          <div className="feed-item-main">
            <strong className="feed-title">{item.title}</strong>
            <span className="feed-state" data-tone={item.tone}>{item.state}</span>
          </div>
          {item.text && <p className="feed-text">{item.text}</p>}
          {item.href && <Link className="feed-link" href={item.href}>Open</Link>}
        </li>)}
      </ol>
      : <p className="empty">No agent activity yet. Work appears here as the agents start.</p>}
  </section>;
}
