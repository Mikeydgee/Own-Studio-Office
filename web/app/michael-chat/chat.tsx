'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ArrowUp, Bell, Check, Copy, FileArchive, FileText, Image as ImageIcon, Paperclip, RotateCcw, Search, Undo2, Video, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  chatBodyLimit, chatFileCount, chatFileLimit, chatSearchTerm, isChatMedia, type ChatAttachment, type ChatMessage
} from '../../lib/chat';
import { team, type Agent } from '../../lib/studio';
import { chatFollowUpLabels, type ChatFollowUp } from '../../lib/chat-followups';
import { buildChatSuggestions, type ChatSuggestion } from '../../lib/chat-suggestions';
import {
  createTaskFromChat, loadChatContextPicker, loadChatMessage, markChatRead, prepareChatUpload, retryChatReply, searchChatMessages, sendChatMessage, undoChatReply
} from './actions';
import { RobinIntakeCard } from './intake-card';
import { RobinClientEmailCard } from './client-email-card';
import { RobinActionCard } from './action-card';
import { RobinRequestCard } from './request-card';
import './chat.css';

const accepted = 'image/*,video/*,.zip,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.json';
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit'
});
// A found message can be from an older day, so a search result shows the date.
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric'
});

function bytesLabel(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function fileHref(file: ChatAttachment, inline = false) {
  const type = encodeURIComponent(file.type);
  return `/api/chat-file?path=${encodeURIComponent(file.path)}&name=${encodeURIComponent(file.name)}&type=${type}${inline ? '&inline=1' : ''}`;
}

export function MichaelPortrait({ size = 40 }: { size?: number }) {
  return <svg className="michael-portrait" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
    <circle cx="32" cy="32" r="32" fill="#e8ddd0" />
    <path d="M32 43c-9 0-15 7-17 21h34c-2-14-8-21-17-21Z" fill="#382b25" />
    <path d="M27 38h10v8c0 3-2 5-5 5s-5-2-5-5v-8Z" fill="#c99d78" />
    <path d="M15 64c2-13 8-20 17-20s15 7 17 20" fill="#f4f1ea" />
    <path d="M24 58l8 6 8-6 3 6H21l3-6Z" fill="#9c5e30" />
    <ellipse cx="32" cy="27" rx="13.5" ry="15" fill="#d9b493" />
    <path d="M18 26c0-11 6-17 14-17s14 6 14 17c-2-6-7-9-14-9s-12 3-14 9Z" fill="#2b211c" />
    <path d="M18.5 24c-1 5-1 9 0 13-3-1-4-5-4-8s1-6 4-7Z" fill="#2b211c" />
    <path d="M45.5 24c1 5 1 9 0 13 3-1 4-5 4-8s-1-6-4-7Z" fill="#2b211c" />
    <circle cx="27" cy="28" r="1.45" fill="#27241f" />
    <circle cx="37" cy="28" r="1.45" fill="#27241f" />
    <path d="M28 35c2.6 2 5.4 2 8 0" fill="none" stroke="#8d4f2c" strokeWidth="1.4" strokeLinecap="round" />
  </svg>;
}

function FileIcon({ type }: { type: string }) {
  if (type.startsWith('image/')) return <ImageIcon size={15} aria-hidden />;
  if (type.startsWith('video/')) return <Video size={15} aria-hidden />;
  if (type.includes('zip')) return <FileArchive size={15} aria-hidden />;
  return <FileText size={15} aria-hidden />;
}

function Bubble({ message, onRetry, retrying, onCreateTask, creatingTask, onReply, task, taskError, dated = false, onUndo, undoing = false }: {
  message: ChatMessage; onRetry: (id: string) => void; retrying: boolean;
  onCreateTask: (id: string, agent: Agent) => void; creatingTask: boolean;
  onReply: (text: string) => Promise<{ ok: boolean; error?: string }>;
  task?: { id: string; agent: Agent }; taskError?: string; dated?: boolean;
  onUndo?: () => void; undoing?: boolean;
}) {
  const mine = message.author === 'owner';
  const followUpKind = message.followUpKind;
  const [picking, setPicking] = useState(false);
  const [agent, setAgent] = useState<Agent>('michael');
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);
  useEffect(() => () => { if (copyTimer.current !== null) window.clearTimeout(copyTimer.current); }, []);
  const copyMessage = async () => {
    if (!message.body.trim()) return;
    try {
      await navigator.clipboard.writeText(message.body);
      setCopied(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => { copyTimer.current = null; setCopied(false); }, 1600);
    } catch {
      setCopied(false);
    }
  };
  return <li className="chat-message" data-author={mine ? 'owner' : 'michael'} data-state={message.state}>
    {!mine && <MichaelPortrait size={26} />}
    <div className="chat-bubble" data-action={message.action || message.request ? 'true' : undefined} data-follow-up={followUpKind}>
      {!mine && followUpKind && message.state === 'sent' &&
        <span className="chat-followup-kind"><Bell size={11} aria-hidden /> {chatFollowUpLabels[followUpKind]}</span>}
      {message.needs_input && message.state === 'sent' && !followUpKind &&
        <span className="chat-needs-input"><Bell size={11} aria-hidden /> Needs your input</span>}
      {message.state === 'thinking'
        ? <p className="chat-typing" aria-label="Robin Banks is thinking"><span /><span /><span /></p>
        : message.state === 'failed'
          ? <div className="chat-failed">
            <p>I could not get to that just now. Press Try again and I will pick it up.</p>
            <button type="button" className="quiet chat-retry" onClick={() => onRetry(message.id)} disabled={retrying}>
              <RotateCcw size={13} aria-hidden /> {retrying ? 'Trying…' : 'Try again'}
            </button>
          </div>
          : <p className="chat-text">{message.body}</p>}
      {!mine && message.state === 'sent' && message.intake && !message.clientEmailChange &&
        <RobinIntakeCard key={message.id} replyId={message.id} intake={message.intake} />}
      {!mine && message.state === 'sent' && message.clientEmailChange && !message.intake &&
        <RobinClientEmailCard key={message.id} replyId={message.id} change={message.clientEmailChange} />}
      {!mine && message.state === 'sent' && message.action &&
        <RobinActionCard key={message.id} replyId={message.id} action={message.action} onReply={onReply} />}
      {!mine && message.state === 'sent' && message.request &&
        <RobinRequestCard key={message.id} replyId={message.id} request={message.request} />}
      {message.attachments.length > 0 && <ul className="chat-files">
        {message.attachments.map((file) => <li key={file.path}>
          {file.type.startsWith('image/')
            ? <a className="chat-image" href={fileHref(file, true)} target="_blank" rel="noreferrer">
              {/* The signed URL is private and short lived, so a plain image is right here. */}
              <img src={fileHref(file, true)} alt={file.name} loading="lazy" />
            </a>
            : <a className="chat-file" href={fileHref(file)}>
              <FileIcon type={file.type} />
              <span>{file.name}</span>
              <small>{bytesLabel(file.bytes)}</small>
            </a>}
        </li>)}
      </ul>}
      {message.state !== 'thinking' && <div className="chat-message-foot">
        {message.projectId && message.state === 'sent' &&
          <a className="chat-task" href={`/projects/${message.projectId}`}>Open project</a>}
        {!mine && message.task_id && message.state === 'sent' &&
          <Link className="chat-task" href={`/?task=${message.task_id}#review`}>Open task</Link>}
        {message.state === 'sent' && message.body.trim() &&
          <button className="quiet chat-copy" type="button" onClick={() => void copyMessage()}
            aria-label={copied ? 'Message copied' : 'Copy message'} title={copied ? 'Copied' : 'Copy message'}>
            {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>}
        {onUndo && <button className="quiet chat-undo" type="button" onClick={onUndo} disabled={undoing}
          aria-label="Undo the last reply from Robin Banks and ask again" title="Undo Robin’s last reply and ask again">
          <Undo2 size={12} aria-hidden /> <span>{undoing ? 'Undoing…' : 'Undo'}</span>
        </button>}
        <time dateTime={message.created_at}>{dated
          ? `${dateFormat.format(new Date(message.created_at))} · ${timeFormat.format(new Date(message.created_at))}`
          : timeFormat.format(new Date(message.created_at))}</time>
        {mine && message.state === 'sent' && (task
          ? <span className="chat-task-done">
            <Check size={12} aria-hidden /> Task for {team[task.agent].name}
            <Link className="text-link chat-task" href={`/?task=${task.id}#review`}>Open</Link>
          </span>
          : picking
            ? <form className="chat-task-form" onSubmit={(event) => {
              event.preventDefault();
              setPicking(false);
              onCreateTask(message.id, agent);
            }}>
              <select value={agent} onChange={(event) => setAgent(event.target.value as Agent)}
                aria-label="Assign this task to" disabled={creatingTask}>
                {Object.entries(team).map(([key, member]) =>
                  <option key={key} value={key}>{member.name}</option>)}
              </select>
              <button className="quiet" type="submit" disabled={creatingTask}>
                {creatingTask ? 'Creating…' : 'Create'}
              </button>
              <button className="quiet" type="button" onClick={() => setPicking(false)} disabled={creatingTask}>
                Cancel
              </button>
            </form>
            : <button className="quiet chat-task" type="button" onClick={() => setPicking(true)}
              disabled={creatingTask}>{creatingTask ? 'Creating…' : 'Create task'}</button>)}
      </div>}
      {taskError && <p className="chat-task-error" role="alert">{taskError}</p>}
    </div>
  </li>;
}

function FollowUpCard({ item }: { item: ChatFollowUp }) {
  return <li className="chat-followup">
    <MichaelPortrait size={26} />
    <div className="chat-followup-card" data-follow-up={item.kind}>
      <span className="chat-followup-kind"><Bell size={11} aria-hidden /> {chatFollowUpLabels[item.kind]}</span>
      <p className="chat-followup-question">{item.question}</p>
      {item.context && <p className="chat-followup-context">{item.context}</p>}
      <Link className="chat-followup-link" href={item.href}>{item.linkLabel} <ArrowRight size={13} aria-hidden /></Link>
    </div>
  </li>;
}

// A tab can go back from a source record without putting private draft text on disk.
let draftMemory: { scope: string; text: string; files: File[]; scroll: number | null } | null = null;

function replyVersion(reply?: ChatMessage | null) {
  return reply ? `${reply.id}:${reply.state}:${Boolean(reply.intake)}:${Boolean(reply.clientEmailChange)}:${Boolean(reply.action)}:${Boolean(reply.request)}` : '';
}

function latestReply(messages: ChatMessage[]) {
  return messages.findLast((message) => message.author === 'michael' && message.state !== 'thinking');
}

export function MichaelChat({ initial, initialNeedsInput = 0, initialUnavailable = false, initialFollowUps = [], presentation, draftScope, messageId, initialDraft, sample = false, contextPicker }: {
  initial: ChatMessage[]; initialNeedsInput?: number; initialUnavailable?: boolean; initialFollowUps?: ChatFollowUp[];
  presentation?: 'inline';
  draftScope?: string; messageId?: string; initialDraft?: string; sample?: boolean;
  contextPicker?: import('../../lib/studio-work-context-server').WorkContextPicker;
}) {
  const inline = presentation === 'inline';
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  const [followUps, setFollowUps] = useState<ChatFollowUp[]>(initialFollowUps);
  // PERF-13: the server renders no chat reads. Show a short loading state until
  // the first client read finishes.
  const [loaded, setLoaded] = useState(sample || initial.length > 0 || initialUnavailable);
  const [pickedContext, setPickedContext] = useState(contextPicker);
  const activeContext = contextPicker ?? pickedContext;
  const [text, setText] = useState(initialDraft?.trim() ?? '');
  // A question handed over from "Search or ask Robin" seeds the inline draft once.
  const initialDraftRef = useRef(initialDraft?.trim() ?? '');
  const [files, setFiles] = useState<File[]>([]);
  // Undefined means use the saved scope and allow an explicit Desk link to switch it.
  // A chosen empty option means the owner explicitly selected General.
  const [contextChoice, setContextChoice] = useState<{ project: string; room: string } | undefined>();
  const [acceptedContext, setAcceptedContext] = useState({
    project: activeContext?.current?.projectId ?? '', room: activeContext?.current?.roomId ?? ''
  });
  const currentProject = contextChoice?.project ?? acceptedContext.project;
  const currentRoom = contextChoice?.room ?? acceptedContext.room;
  const scopeRooms = activeContext?.choices.find((item) => item.id === currentProject)?.rooms ?? [];
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState('');
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const [attention, setAttention] = useState(initialNeedsInput);
  const [sending, setSending] = useState(false);
  const [unavailable, setUnavailable] = useState(initialUnavailable);
  const [newReply, setNewReply] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [creatingTask, setCreatingTask] = useState<string | null>(null);
  const [taskLinks, setTaskLinks] = useState<Record<string, { id: string; agent: Agent }>>({});
  const [taskErrors, setTaskErrors] = useState<Record<string, string>>({});
  const [expandedSuggestion, setExpandedSuggestion] = useState<ChatSuggestion | null>(null);
  const [hiddenSuggestions, setHiddenSuggestions] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [pinned, setPinned] = useState<ChatMessage | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ChatMessage[] | null>(null);
  const [searchState, setSearchState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [searchError, setSearchError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const chatRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);
  const nearLatest = useRef(true);
  const restoreScroll = useRef<number | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const suggestionTimer = useRef<number | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const pendingReply = messages.some((message) => message.state === 'thinking');
  const latestReplyVersion = replyVersion(latestReply(messages));
  const pinnedId = pinned?.id;
  const pinnedReplyVersion = replyVersion(pinned);
  const pinnedAction = pinned?.state === 'sent' && Boolean(pinned.intake || pinned.clientEmailChange || pinned.action || pinned.request);
  const followUpKey = followUps.map((item) => item.id).join('|');
  const suggestions = buildChatSuggestions({ messages, followUps, projectSelected: Boolean(currentProject) });
  const suggestionKey = `${latestReplyVersion}|${followUpKey}`;
  const lastMessage = messages[messages.length - 1];
  const undoId = !sample && lastMessage?.author === 'michael' && lastMessage.state === 'sent'
    && !lastMessage.task_id && !lastMessage.intake && !lastMessage.clientEmailChange
    && !lastMessage.action && !lastMessage.request ? lastMessage.id : null;
  const showSuggestions = loaded && !pendingReply && !sending && suggestions.length > 0 && hiddenSuggestions !== suggestionKey;

  useEffect(() => {
    if (sample || contextPicker) return;
    let alive = true;
    void loadChatContextPicker().then((result) => {
      if (alive && result.ok && result.picker) setPickedContext(result.picker);
    }).catch(() => {});
    return () => { alive = false; };
  }, [sample, contextPicker]);

  useEffect(() => () => {
    if (suggestionTimer.current !== null) window.clearTimeout(suggestionTimer.current);
  }, []);

  useEffect(() => {
    if (!inline || !draftScope) return;
    if (draftMemory?.scope !== draftScope) draftMemory = { scope: draftScope, text: '', files: [], scroll: null };
    const seed = initialDraftRef.current;
    initialDraftRef.current = '';
    if (seed && draftMemory.scope === draftScope) draftMemory = { scope: draftScope, text: seed, files: [], scroll: null };
    setText(draftMemory.text);
    setFiles(draftMemory.files);
    restoreScroll.current = draftMemory.scroll;
  }, [draftScope, inline]);

  function updateDraft(nextText: string, nextFiles: File[]) {
    setText(nextText);
    setFiles(nextFiles);
    if (inline && draftMemory && draftMemory.scope === draftScope) {
      draftMemory.text = nextText;
      draftMemory.files = nextFiles;
    }
  }

  function scrollToLatest() {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    nearLatest.current = true;
    setNewReply(false);
  }

  useEffect(() => {
    if (sample) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/michael-chat', { cache: 'no-store' });
        if (!response.ok) { if (alive) { setLoaded(true); if (inline) setUnavailable(true); } return; }
        const data = await response.json() as {
          messages?: ChatMessage[]; needsInput?: number; followUps?: ChatFollowUp[]; unreadFollowUps?: number;
        };
        if (alive) setLoaded(true);
        if (!alive || !Array.isArray(data.messages)) return;
        const recent = data.messages;
        const last = latestReply(recent);
        const before = latestReply(messagesRef.current);
        const newVersion = Boolean(last) && replyVersion(last) !== replyVersion(before);
        setUnavailable(false);
        if (!nearLatest.current && newVersion) setNewReply(true);
        if (!inline && !open && newVersion && !window.matchMedia('(min-width: 1181px)').matches) {
          setUnread(true);
        }
        setMessages(recent);
        // Refresh the exact pinned reply as its save card arrives, without replacing it with a different message.
        setPinned((current) => current ? recent.find((message) => message.id === current.id) ?? current : current);
        const needsInput = typeof data.needsInput === 'number' ? data.needsInput : 0;
        const unreadFollowUps = typeof data.unreadFollowUps === 'number' ? data.unreadFollowUps : 0;
        if (Array.isArray(data.followUps)) setFollowUps(data.followUps);
        setAttention(needsInput + unreadFollowUps);
      } catch {
        // Keep the messages already on screen. The next poll tries again.
        if (alive) { setLoaded(true); if (inline) setUnavailable(true); }
      }
    };
    void load();
    const timer = window.setInterval(load, pendingReply ? 2500 : 12000);
    return () => { alive = false; window.clearInterval(timer); };
    // `pendingReply` and `open` decide the poll speed and the unread dot.
  }, [pendingReply, open, sample, inline]);

  // Important messages and live follow-ups clear their wait when the owner can
  // see the chat. The desktop rail is always visible, so it clears there too.
  useEffect(() => {
    if (sample || attention <= 0) return;
    if (!inline && !open && !window.matchMedia('(min-width: 1181px)').matches) return;
    setAttention(0);
    void markChatRead(followUps.map((item) => item.id)).catch(() => {});
  }, [attention, open, sample, inline]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // A search or linked message keeps its own place; regular chat only follows the end if the owner was there.
    if (searchOpen || pinnedId) return;
    if (restoreScroll.current !== null && inline) {
      list.scrollTop = restoreScroll.current;
      restoreScroll.current = null;
      nearLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    } else if (nearLatest.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages.length, latestReplyVersion, phase, open, searchOpen, pinnedId, inline, followUpKey]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !pinnedId || searchOpen) return;
    // An explicitly opened action shows its controls as soon as it is ready.
    list.scrollTop = pinnedAction ? list.scrollHeight : 0;
  }, [pinnedId, pinnedReplyVersion, pinnedAction, open, searchOpen]);

  // A record or task links here with the message id. The chat opens on that message,
  // even when it is older than the 60 messages already on screen.
  useEffect(() => {
    if (sample) return;
    const id = inline ? messageId : new URLSearchParams(window.location.search).get('chat');
    if (inline) setPinned(null);
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return;
    setSearchOpen(false);
    if (!inline && !window.matchMedia('(min-width: 1181px)').matches) setOpen(true);
    const known = messagesRef.current.find((message) => message.id === id);
    if (known) { setPinned(known); return; }
    let alive = true;
    void (async () => {
      try {
        const found = await loadChatMessage(id);
        if (!alive) return;
        if (found.ok) setPinned(found.message);
        else setNotice('That message could not be found.');
      } catch {
        if (alive) setNotice('That message could not be found.');
      }
    })();
    return () => { alive = false; };
  }, [inline, messageId, sample]);

  // The search reads the whole chat, not only the 60 messages on screen, so an
  // older message can still be found. Typing waits a moment before it queries.
  useEffect(() => {
    const term = chatSearchTerm(query);
    if (!searchOpen || !term) {
      setResults(null);
      setSearchState('idle');
      setSearchError(null);
      return;
    }
    if (sample) {
      setResults(initial.filter((message) => message.body.toLowerCase().includes(term.toLowerCase())));
      setSearchState('idle');
      setSearchError(null);
      return;
    }
    let alive = true;
    setSearchState('busy');
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const found = await searchChatMessages(term);
          if (!alive) return;
          if (!found.ok) {
            setResults([]);
            setSearchState('error');
            setSearchError(found.error);
            return;
          }
          setResults(found.messages);
          setSearchState('idle');
          setSearchError(null);
        } catch {
          if (!alive) return;
          setResults([]);
          setSearchState('error');
          setSearchError('The chat could not be searched. Try again.');
        }
      })();
    }, 220);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [query, searchOpen, sample, initial]);

  useEffect(() => {
    if (!open || inline) return;
    // On wide screens chat is a permanent rail, not a modal.
    const overlay = window.matchMedia('(max-width: 1180px)');
    const leaveOverlay = () => { if (!overlay.matches) setOpen(false); };
    overlay.addEventListener('change', leaveOverlay);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !chatRef.current) return;
      const focusable = Array.from(chatRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), textarea, input, a[href]'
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
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
      overlay.removeEventListener('change', leaveOverlay);
      document.body.style.overflow = previous;
      if (overlay.matches) window.setTimeout(() => launcherRef.current?.focus(), 0);
    };
  }, [open, inline]);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)].slice(0, chatFileCount);
    const bad = next.find((file) => !isChatMedia(file.type) || file.size > chatFileLimit);
    if (bad) {
      setNotice(`${bad.name} is not an allowed file, or is over 25 MB.`);
      return;
    }
    setNotice(next.length < files.length + list.length ? `Add up to ${chatFileCount} files to one message.` : null);
    updateDraft(text, next);
  };

  const term = chatSearchTerm(query);

  const clearSearch = () => {
    setQuery('');
    setResults(null);
    setSearchState('idle');
    setSearchError(null);
  };

  const toggleSearch = () => {
    if (searchOpen) {
      setSearchOpen(false);
      clearSearch();
      return;
    }
    setPinned(null);
    setSearchOpen(true);
  };

  const cancelSuggestion = () => {
    if (suggestionTimer.current !== null) {
      window.clearTimeout(suggestionTimer.current);
      suggestionTimer.current = null;
    }
    setExpandedSuggestion(null);
  };

  const send = async (override?: { text: string }) => {
    if (sending) return;
    if (suggestionTimer.current !== null) {
      window.clearTimeout(suggestionTimer.current);
      suggestionTimer.current = null;
      setExpandedSuggestion(null);
    }
    const body = (override?.text ?? text).trim();
    if (!body && !files.length) return;
    if (sample) { setNotice('Sample workspace. Nothing was sent.'); return; }
    setNotice(null);
    setSending(true);
    try {
      const attachments: ChatAttachment[] = [];
      for (const [index, file] of files.entries()) {
        setPhase(files.length > 1 ? `Uploading ${index + 1} of ${files.length}…` : 'Uploading…');
        const ticket = await prepareChatUpload(file.name, file.type, file.size);
        if ('error' in ticket) { setNotice(ticket.error); return; }
        const upload = await fetch(ticket.signedUrl, {
          method: 'PUT', headers: { 'content-type': file.type }, body: file
        });
        if (!upload.ok) {
          setNotice(`${ticket.name} did not upload. Try again.`);
          return;
        }
        attachments.push({ name: ticket.name, type: file.type, bytes: file.size, path: ticket.path });
      }
      setPhase('Sending…');
      const form = new FormData();
      form.set('message', body);
      if (activeContext && contextChoice) {
        form.set('studioProjectId', contextChoice.project);
        form.set('studioRoomId', contextChoice.room);
      }
      form.set('attachments', JSON.stringify(attachments));
      const result = await sendChatMessage(form);
      if (!result.ok) { setNotice(result.error); return; }
      setMessages((current) => [...current, ...result.messages]);
      const sentMessage = result.messages.find((message) => message.author === 'owner');
      setAcceptedContext({ project: sentMessage?.projectId ?? '', room: sentMessage?.roomId ?? '' });
      setContextChoice(undefined);
      if (inline && !pinned) scrollToLatest();
      updateDraft('', []);
      if (inline) inputRef.current?.focus({ preventScroll: true });
      setSearchOpen(false);
      clearSearch();
      if (fileRef.current) fileRef.current.value = '';
    } catch {
      setNotice('The message did not send. Try again.');
    } finally {
      setPhase('');
      setSending(false);
    }
  };

  const takeSuggestion = (suggestion: ChatSuggestion) => {
    if (sending || pendingReply) return;
    updateDraft(suggestion.prompt, files);
    setExpandedSuggestion(suggestion);
    inputRef.current?.focus();
    if (suggestionTimer.current !== null) window.clearTimeout(suggestionTimer.current);
    suggestionTimer.current = window.setTimeout(() => {
      suggestionTimer.current = null;
      setExpandedSuggestion(null);
      void send({ text: suggestion.prompt });
    }, 800);
  };

  const undo = async (id: string) => {
    if (undoing) return;
    cancelSuggestion();
    setUndoing(id);
    setNotice(null);
    try {
      const result = await undoChatReply(id);
      if (!result.ok) { setNotice(result.error); return; }
      setMessages((current) => current.map((message) => {
        if (message.id !== id) return message;
        const next: ChatMessage = { ...message, state: 'thinking', body: '', needs_input: false };
        delete next.followUpKind;
        delete next.suggestions;
        delete next.intake;
        delete next.clientEmailChange;
        return next;
      }));
    } catch {
      setNotice('The reply could not be undone. Try again.');
    } finally {
      setUndoing(null);
    }
  };

  const createTask = async (id: string, agent: Agent) => {
    setCreatingTask(id);
    setNotice(null);
    setTaskErrors((current) => { const next = { ...current }; delete next[id]; return next; });
    try {
      const result = await createTaskFromChat(id, agent);
      if (!result.ok) {
        setTaskErrors((current) => ({ ...current, [id]: result.error }));
        return;
      }
      setTaskLinks((current) => ({ ...current, [id]: { id: result.task, agent } }));
    } catch {
      setTaskErrors((current) => ({ ...current, [id]: 'The task did not start. Try again.' }));
    } finally {
      setCreatingTask(null);
    }
  };

  // A card button sends a normal owner message through the same server action as
  // the composer, without touching whatever the owner has typed there.
  const quickReply = async (body: string): Promise<{ ok: boolean; error?: string }> => {
    const clean = body.trim();
    if (!clean) return { ok: false, error: 'Write what you would like Robin Banks to do.' };
    if (sample) { setNotice('Sample workspace. Nothing was sent.'); return { ok: false, error: 'Sample workspace. Nothing was sent.' }; }
    setNotice(null);
    try {
      const form = new FormData();
      form.set('message', clean);
      if (contextPicker && contextChoice) {
        form.set('studioProjectId', contextChoice.project);
        form.set('studioRoomId', contextChoice.room);
      }
      form.set('attachments', '[]');
      const result = await sendChatMessage(form);
      if (!result.ok) return { ok: false, error: result.error };
      setMessages((current) => [...current, ...result.messages]);
      const sentMessage = result.messages.find((message) => message.author === 'owner');
      setAcceptedContext({ project: sentMessage?.projectId ?? '', room: sentMessage?.roomId ?? '' });
      setContextChoice(undefined);
      if (pinned || searchOpen) {
        setPinned(null);
        setSearchOpen(false);
        clearSearch();
      }
      scrollToLatest();
      return { ok: true };
    } catch {
      return { ok: false, error: 'The message did not send. Try again.' };
    }
  };

  const retry = async (id: string) => {
    setRetrying(id);
    setNotice(null);
    try {
      const result = await retryChatReply(id);
      if (!result.ok) { setNotice(result.error); return; }
      setMessages((current) => current.map((message) =>
        message.id === id ? { ...message, state: 'thinking' as const } : message));
    } catch {
      setNotice('The retry did not start. Try again.');
    } finally {
      setRetrying(null);
    }
  };

  const openChat = () => {
    setOpen(true);
    setUnread(false);
  };

  // On a phone the inline chat fills the window. Closing it returns to the page it opened from.
  const closeInlineChat = () => {
    if (window.history.length > 1) router.back();
    else router.replace('/');
  };

  return <>
    {!inline && <button ref={launcherRef} className="michael-launcher" type="button" onClick={openChat}
      data-open={open} data-attention={attention > 0 ? 'true' : undefined} tabIndex={open ? -1 : 0}
      aria-hidden={open ? true : undefined}
      aria-label={attention > 0
        ? `Chat with Robin Banks. ${attention} important ${attention === 1 ? 'item is' : 'items are'} waiting for your attention.`
        : 'Chat with Robin Banks'}
      aria-expanded={open} aria-controls="michael-chat">
      <MichaelPortrait size={46} />
      {attention > 0 && !open
        ? <span className="michael-launcher-alert" aria-hidden="true">
          <Bell size={12} />{attention > 1 ? <b>{attention}</b> : null}
        </span>
        : unread && !open && <span className="michael-launcher-dot" aria-label="New reply from Robin Banks" />}
    </button>}
    {!inline && open && <button className="michael-scrim" type="button" onClick={() => setOpen(false)} aria-label="Close the chat" />}
    <section ref={chatRef} id="michael-chat" className="michael-chat" data-open={open}
      data-presentation={inline ? 'inline' : undefined}
      role={!inline && open ? 'dialog' : 'region'} aria-modal={!inline && open ? true : undefined}
      aria-label="Chat with Robin Banks">
      <header className="michael-chat-head">
        <MichaelPortrait size={38} />
        <div>
          <strong>Robin Banks</strong>
          <small>Studio Coordinator</small>
        </div>
        <span className="michael-chat-live" aria-hidden="true" />
        <button ref={searchButtonRef} className="quiet michael-search-toggle" type="button" onClick={toggleSearch}
          aria-label={searchOpen ? 'Close the search' : inline ? 'Search conversation' : 'Search the chat'} aria-expanded={searchOpen}
          aria-controls="michael-chat-search">
          <Search size={16} aria-hidden="true" />
        </button>
        {inline
          ? <button className="quiet michael-inline-close" type="button" onClick={closeInlineChat} aria-label="Close the chat">
            <X size={18} aria-hidden="true" />
          </button>
          : <button className="quiet michael-close" type="button" onClick={() => setOpen(false)} aria-label="Close the chat">
            <X size={18} />
          </button>}
      </header>

      {searchOpen && <div id="michael-chat-search" className="michael-chat-search" role="search">
        <Search size={14} aria-hidden="true" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          placeholder="Find an older message…" aria-label="Find an older message" maxLength={80}
          autoComplete="off" autoFocus
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              if (inline) {
                setSearchOpen(false);
                searchButtonRef.current?.focus();
              }
              clearSearch();
            }
          }} />
        {query && <button className="quiet michael-chat-clear" type="button" onClick={clearSearch}>
          Clear
        </button>}
      </div>}

      {inline && unavailable && <p className="michael-chat-connection" role="status">Conversation could not be refreshed. The Desk will try again.</p>}
      {newReply && !searchOpen && !pinned &&
        <button className="quiet michael-chat-latest" type="button" onClick={scrollToLatest}>Jump to new replies</button>}
      <div className="michael-chat-log" ref={listRef} role="log" aria-live={!inline || (!searchOpen && !pinned) ? 'polite' : 'off'}
        tabIndex={inline ? 0 : undefined}
        onScroll={(event) => {
          if (pinned || searchOpen) return;
          const list = event.currentTarget;
          nearLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
          if (nearLatest.current) setNewReply(false);
          if (inline && draftMemory && draftMemory.scope === draftScope) draftMemory.scroll = nearLatest.current ? null : list.scrollTop;
        }}
        aria-label={results ? 'Chat search results' : pinned ? 'Linked chat message' : 'Messages with Robin Banks'}>
        {pinned && !results
          ? <div className="michael-chat-found">
            <div className="michael-chat-pinned">
              <p>You opened this message.</p>
              <button className="quiet" type="button" onClick={() => {
                scrollToLatest();
                restoreScroll.current = null;
                setPinned(null);
              }}>
                Show the newest messages
              </button>
            </div>
            <ol className="michael-chat-list">
              <Bubble message={pinned} dated onRetry={retry} retrying={retrying === pinned.id}
                onCreateTask={createTask} creatingTask={creatingTask === pinned.id} onReply={quickReply}
                task={taskLinks[pinned.id]} taskError={taskErrors[pinned.id]} />
            </ol>
          </div>
          : results
          ? <div className="michael-chat-found">
            {searchState === 'busy' && <p className="michael-chat-search-note" role="status">Searching…</p>}
            {searchState === 'error' && <p className="michael-chat-search-note" role="alert">{searchError}</p>}
            {searchState === 'idle' && results.length === 0 &&
              <div className="michael-chat-noresult" role="status">
                <p>No messages match “{term}”.</p>
                <button className="quiet" type="button" onClick={clearSearch}>Clear the search</button>
              </div>}
            {results.length > 0 && <ol className="michael-chat-list">
              {results.map((message) => <Bubble key={message.id} message={message} dated
                onRetry={retry} retrying={retrying === message.id}
                onCreateTask={createTask} creatingTask={creatingTask === message.id} onReply={quickReply}
                task={taskLinks[message.id]} taskError={taskErrors[message.id]} />)}
            </ol>}
          </div>
          : messages.length === 0 && !loaded
            ? <div className="michael-chat-empty"><p className="muted">Loading conversation…</p></div>
          : messages.length === 0
            ? <div className="michael-chat-empty">
              <MichaelPortrait size={54} />
              <h2>Start with Robin Banks<span className="period" aria-hidden="true" /></h2>
              {(!inline || !unavailable) && <p>Ask about the work queue, a project or what needs your decision.</p>}
            </div>
            : <ol className="michael-chat-list">
              {messages.map((message) => <Bubble key={message.id} message={message}
                onRetry={retry} retrying={retrying === message.id}
                onCreateTask={createTask} creatingTask={creatingTask === message.id} onReply={quickReply}
                task={taskLinks[message.id]} taskError={taskErrors[message.id]}
                onUndo={undoId === message.id ? () => void undo(message.id) : undefined}
                undoing={undoing === message.id} />)}
            </ol>}
        {loaded && !searchOpen && !results && !pinned && followUps.length > 0 &&
          <ul className="chat-followup-list" aria-label="Questions from Robin Banks that need you">
            {followUps.map((item) => <FollowUpCard key={item.id} item={item} />)}
          </ul>}
      </div>

      <div className="michael-chat-compose">
        {notice && <p className="michael-chat-notice" role="alert">{notice}</p>}
        {files.some((file) => file.type.startsWith('image/') || file.type.startsWith('video/')) &&
          <p className="michael-chat-unreadable">Robin Banks can see the file name, but he cannot see inside a photo or a video. Say what matters in your message.</p>}
        {files.some((file) => file.type === 'application/pdf') &&
          <p className="michael-chat-unreadable">Robin Banks reads the text in a PDF. A scanned page has no text, so he may ask you to type the few lines that matter.</p>}
        {files.length > 0 && <ul className="michael-chat-picked">
          {files.map((file) => <li key={`${file.name}-${file.size}-${file.lastModified}`}>
            <FileIcon type={file.type} />
            <span>{file.name}</span>
            <small>{bytesLabel(file.size)}</small>
            <button className="quiet" type="button" aria-label={`Remove ${file.name}`}
              onClick={() => updateDraft(text, files.filter((item) => item !== file))}><X size={13} /></button>
          </li>)}
        </ul>}
        {!searchOpen && !pinned && expandedSuggestion &&
          <p className="chat-suggestion-sending" role="status">Sending “{expandedSuggestion.label}”…</p>}
        {!searchOpen && !pinned && !expandedSuggestion && showSuggestions &&
          <div className="chat-suggestions-row">
            <div className="chat-suggestions" role="group" aria-label="Suggestions for what to ask next">
              {suggestions.map((suggestion) => <button key={`${suggestion.label}\n${suggestion.prompt}`} type="button"
                className="chat-suggestion" title={suggestion.prompt} onClick={() => takeSuggestion(suggestion)}>
                {suggestion.label}
              </button>)}
            </div>
            <button className="quiet chat-suggestions-hide" type="button"
              onClick={() => setHiddenSuggestions(suggestionKey)} aria-label="Hide suggestions" title="Hide suggestions">
              <X size={14} aria-hidden />
            </button>
          </div>}
        <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
          {activeContext && <div className="michael-work-context">
            <label>Project <select value={currentProject} onChange={(event) => setContextChoice({ project: event.target.value, room: '' })}>
              <option value="">General workspace</option>
              {!activeContext.choices.some((item) => item.id === currentProject) && currentProject &&
                <option value={currentProject}>Current project</option>}
              {activeContext.choices.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select></label>
            {currentProject && <label>Room <select value={currentRoom}
              onChange={(event) => setContextChoice({ project: currentProject, room: event.target.value })}>
              <option value="">Whole project</option>
              {scopeRooms.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>}
          </div>}
          <textarea ref={inputRef} value={text} rows={1}
            onChange={(event) => { if (expandedSuggestion) cancelSuggestion(); updateDraft(event.target.value, files); }}
            readOnly={inline && sending}
            maxLength={chatBodyLimit} placeholder="Ask Robin Banks anything…" aria-label="Message Robin Banks"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229
                && (!inline || event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void send();
              }
            }} />
          <div className="michael-chat-tools">
            <button className="quiet michael-attach" type="button" onClick={() => fileRef.current?.click()}
              aria-label="Attach files" title="Attach images, video, zip or documents">
              <Paperclip size={17} />
            </button>
            <input ref={fileRef} type="file" accept={accepted} multiple hidden
              onChange={(event) => { addFiles(event.target.files); event.target.value = ''; }} />
            <span className="michael-chat-hint">{phase || (inline ? 'Ctrl / ⌘ + Enter to send' : 'Enter to send · Shift + Enter for a new line')}</span>
            <button className="button michael-send" type="submit" disabled={sending || (!text.trim() && !files.length)}
              aria-label="Send message"><ArrowUp size={17} aria-hidden />{inline && <span>Send</span>}</button>
          </div>
        </form>
      </div>
    </section>
  </>;
}
