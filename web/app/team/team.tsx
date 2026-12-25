'use client';

import { SectionTabs } from '../daybook/SectionTabs';

import Link from 'next/link';
import { Radio, Search, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { taskStatusLabel, team, type Agent } from '../../lib/studio';
import {
  actorName, actorRole, filterTeamMessages, messageNeedsJohn, teamDay, teamFactLines, teamKindLabel, teamKinds,
  unreadTeamCount, type TeamData, type TeamMessage
} from '../../lib/team';
import { markTeamRead, sendTeamMessage } from './actions';
import './team.css';

const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' });
const fullFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
});
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });

function when(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return dayKey.format(date) === dayKey.format(new Date())
    ? timeFormat.format(date)
    : `${dayFormat.format(date)} · ${timeFormat.format(date)}`;
}

function exact(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : fullFormat.format(date);
}

const agents = Object.keys(team) as Agent[];
const followedKey = 'studio-team-followed';

export function TeamView({ initial, unavailable, owner = false }: { initial: TeamData; unavailable?: boolean; owner?: boolean }) {
  const [data, setData] = useState(initial);
  const [agent, setAgent] = useState('all');
  const [kind, setKind] = useState('all');
  const [project, setProject] = useState('all');
  const [threadId, setThreadId] = useState('');
  const [needsJohn, setNeedsJohn] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [followedOnly, setFollowedOnly] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [followed, setFollowed] = useState<string[]>([]);
  const [body, setBody] = useState('');
  const [sendTo, setSendTo] = useState('all');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const latest = useRef(data.messages[data.messages.length - 1]?.id ?? '');
  const listRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(followedKey) ?? '[]');
      if (Array.isArray(saved)) setFollowed(saved.filter((id) => typeof id === 'string'));
    } catch {
      // Following is a convenience. The room still works without it.
    }
  }, []);

  // Poll while the page is open and visible, so new agent work appears alone.
  useEffect(() => {
    let alive = true;
    let flash: number | undefined;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/team/messages', { cache: 'no-store' });
        if (!response.ok) return;
        const payload = await response.json() as { data?: TeamData };
        if (!alive || !payload.data || !Array.isArray(payload.data.messages)) return;
        const next = payload.data.messages[payload.data.messages.length - 1]?.id ?? '';
        if (next && next !== latest.current) {
          latest.current = next;
          setFresh(true);
          window.clearTimeout(flash);
          flash = window.setTimeout(() => setFresh(false), 4000);
        }
        setData(payload.data);
      } catch {
        // Keep the last list on screen. The next poll tries again.
      }
    };
    const timer = window.setInterval(load, 3000);
    const wake = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', wake);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(flash);
      document.removeEventListener('visibilitychange', wake);
    };
  }, []);

  const unread = unreadTeamCount(data.messages, data.readAt);

  // Seeing the room clears its wait after a short pause.
  useEffect(() => {
    if (unread <= 0 || document.visibilityState !== 'visible') return;
    const timer = window.setTimeout(() => {
      void markTeamRead().then((result) => {
        if (result.ok) setData((current) => ({ ...current, readAt: result.readAt }));
      }).catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [unread]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const toggleFollow = (id: string) => {
    setFollowed((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
      try { window.localStorage.setItem(followedKey, JSON.stringify(next)); } catch { /* optional */ }
      return next;
    });
  };

  const projects = useMemo(() => {
    const names = new Set<string>();
    for (const thread of data.threads) for (const name of thread.projects) names.add(name);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [data.threads]);

  const thread = data.threads.find((item) => item.id === threadId) ?? null;

  const visible = useMemo(() => {
    const base = filterTeamMessages(data.messages, {
      agent, kind, threadId: threadId || undefined, needsJohn, search, from, to, unreadOnly,
      readAt: data.readAt, followed: followedOnly ? followed : undefined
    }, data.tasks, data.waiting);
    return project === 'all' ? base : base.filter((message) =>
      message.task_id && data.tasks[message.task_id]?.project === project);
  }, [data, agent, kind, project, threadId, needsJohn, unreadOnly, followedOnly, followed, search, from, to]);

  // A thread reads from its first step to its latest. The room follows the newest.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [visible.length, threadId]);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await sendTeamMessage({ body, to: sendTo, threadId: threadId || null });
      if (!result.ok) { setError(result.error); return; }
      setData(result.data);
      setBody('');
      setNotice(sendTo === 'all'
        ? `${actorName('michael')} picks this up for the team.`
        : `Order sent to ${actorName(sendTo)}. The work appears here as it runs.`);
    } catch {
      setError('The message did not send. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const clearFilters = () => {
    setAgent('all'); setKind('all'); setProject('all'); setThreadId('');
    setNeedsJohn(false); setUnreadOnly(false); setFollowedOnly(false);
    setFrom(''); setTo(''); setSearch('');
  };

  const messageRow = (message: TeamMessage) => {
    const task = message.task_id ? data.tasks[message.task_id] : null;
    const facts = teamFactLines(message.facts);
    const needs = messageNeedsJohn(message, data.tasks, data.waiting);
    return <li className="team-message" key={message.id} data-kind={message.kind} data-owner={message.from_actor === 'owner' ? 'true' : undefined}>
      <div className="team-message-head">
        <strong>{actorName(message.from_actor)}</strong>
        {actorRole(message.from_actor) && <span className="team-role">{actorRole(message.from_actor)}</span>}
        {message.to_actor && <>
          <span className="team-arrow" aria-hidden="true">→</span>
          <span>{message.to_actor === 'all' ? 'All agents' : actorName(message.to_actor)}</span>
        </>}
        <span className="team-kind" data-kind={message.kind}>{teamKindLabel[message.kind]}</span>
        {needs && <span className="team-needs">Needs you</span>}
        <time className="team-time" dateTime={message.created_at} title={exact(message.created_at)}>{when(message.created_at)}</time>
      </div>
      {message.subject && (!task || task.title !== message.subject) && <p className="team-subject">{message.subject}</p>}
      <p className="team-body">{message.body}</p>
      {facts.length > 0 && <ul className="team-facts">
        {facts.map((line) => <li key={line}>{line}</li>)}
      </ul>}
      {task && <div className="team-message-foot">
        <Link className="team-task-link" href={`/?task=${task.id}#review`}>
          {task.title} · {taskStatusLabel[task.status as keyof typeof taskStatusLabel] ?? task.status}
        </Link>
        {task.project && <span className="team-project">{task.project}</span>}
      </div>}
    </li>;
  };

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Agent room</p>
        <h1>Team<span className="period" aria-hidden="true" /></h1>
        <p>Every agent message, order and decision in one place. This updates by itself.</p>
      </div>
      <span className="studio-feed-live team-live" data-fresh={fresh ? 'true' : undefined}>
        <Radio size={14} aria-hidden /> {fresh ? 'New activity' : 'Live'}
      </span>
    </header>
    <SectionTabs section="studio" active="team" owner={owner} />
    {unavailable && <p className="notice" role="alert">Some team activity could not be loaded. The next update will try again.</p>}

    <section className="panel team-composer" aria-labelledby="team-composer-title">
      <div className="panel-heading">
        <div><p className="eyebrow">From John</p><h2 id="team-composer-title">Give an order</h2></div>
      </div>
      <form className="team-compose-form" onSubmit={send}>
        <div className="team-compose-row">
          <label className="team-to">Send to
            <select value={sendTo} onChange={(event) => setSendTo(event.target.value)} disabled={busy}>
              <option value="all">All agents ({actorName('michael')} routes)</option>
              {agents.map((key) => <option key={key} value={key}>{team[key].name} — {team[key].role}</option>)}
            </select>
          </label>
          {thread && <p className="team-reply-note">Replies in thread: <strong>{thread.title}</strong></p>}
        </div>
        <label className="team-body-label">Message
          <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={3} maxLength={4000}
            placeholder="Tell the team what to do, what to check, or what to fix." disabled={busy} />
        </label>
        <div className="team-compose-actions">
          <button className="button" type="submit" disabled={busy || !body.trim()}>
            <Send size={14} aria-hidden /> {busy ? 'Sending…' : 'Send order'}
          </button>
          {notice && <p className="team-notice" role="status">{notice}</p>}
          {error && <p className="team-error" role="alert">{error}</p>}
        </div>
      </form>
    </section>

    <div className="team-layout">
      <aside className="panel team-threads" aria-labelledby="team-threads-title">
        <div className="team-threads-head">
          <h2 id="team-threads-title">Task threads</h2>
          <button type="button" className="quiet team-all-threads" data-active={threadId === '' ? 'true' : undefined}
            onClick={() => setThreadId('')}>All activity</button>
        </div>
        <p className="team-threads-note">One thread per task chain. Open a thread to trace each step and decision.</p>
        {data.threads.length === 0 && <p className="empty">No threads yet.</p>}
        <ul className="team-thread-list">
          {data.threads.map((item) => <li key={item.id} className="team-thread" data-active={item.id === threadId ? 'true' : undefined}>
            <button type="button" className="team-thread-main" onClick={() => setThreadId(item.id)} aria-pressed={item.id === threadId}>
              <strong>{item.title}</strong>
              <span className="team-thread-meta">
                {item.count} {item.count === 1 ? 'message' : 'messages'} · {when(item.lastAt)}
                {item.taskStatus && ` · ${taskStatusLabel[item.taskStatus as keyof typeof taskStatusLabel] ?? item.taskStatus}`}
              </span>
              {item.needsJohn && <span className="team-needs">Needs you</span>}
            </button>
            <button type="button" className="team-star" aria-label={followed.includes(item.id) ? `Stop following ${item.title}` : `Follow ${item.title}`}
              aria-pressed={followed.includes(item.id)} onClick={() => toggleFollow(item.id)}>
              {followed.includes(item.id) ? '★' : '☆'}
            </button>
          </li>)}
        </ul>
      </aside>

      <section className="panel team-room" aria-labelledby="team-room-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">{thread ? 'Task thread' : 'Live room'}</p>
            <h2 id="team-room-title">{thread ? thread.title : 'All agent chatter'}</h2>
          </div>
          {threadId && <button type="button" className="quiet team-clear-thread" onClick={() => setThreadId('')}>Back to the room</button>}
        </div>
        <div className="team-filters" role="search" aria-label="Filter team messages">
          <label>Agent
            <select value={agent} onChange={(event) => setAgent(event.target.value)}>
              <option value="all">Anyone</option>
              <option value="owner">John</option>
              {agents.map((key) => <option key={key} value={key}>{team[key].name}</option>)}
            </select>
          </label>
          <label>Kind
            <select value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="all">All kinds</option>
              {teamKinds.map((item) => <option key={item} value={item}>{teamKindLabel[item]}</option>)}
            </select>
          </label>
          {projects.length > 0 && <label>Project or client
            <select value={project} onChange={(event) => setProject(event.target.value)}>
              <option value="all">All projects</option>
              {projects.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>}
          <label>From
            <input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label>To
            <input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
          </label>
          <label className="team-search">Search
            <span className="team-search-box"><Search size={14} aria-hidden />
              <input type="search" value={search} maxLength={80} placeholder="Find a word, task or agent"
                onChange={(event) => setSearch(event.target.value)} />
            </span>
          </label>
          <div className="team-toggles">
            <label className="checkbox"><input type="checkbox" checked={needsJohn} onChange={(event) => setNeedsJohn(event.target.checked)} /> Needs you</label>
            <label className="checkbox"><input type="checkbox" checked={unreadOnly} onChange={(event) => setUnreadOnly(event.target.checked)} /> Unread only{unread > 0 ? ` (${unread})` : ''}</label>
            <label className="checkbox"><input type="checkbox" checked={followedOnly} onChange={(event) => setFollowedOnly(event.target.checked)} /> Following only</label>
            <button type="button" className="quiet team-clear-filters" onClick={clearFilters}>Clear filters</button>
          </div>
        </div>
        {visible.length === 0
          ? <p className="empty">{data.messages.length === 0
            ? 'No team messages yet. Give an order above, or wait for the agents to start work.'
            : 'No messages match these filters.'}</p>
          : <ol className="team-messages" ref={listRef} aria-live="polite">
            {visible.map(messageRow)}
          </ol>}
        <p className="team-room-note">Showing {visible.length} of {data.messages.length} recent messages. Messages stay in the thread after the task closes.</p>
      </section>
    </div>
  </>;
}
