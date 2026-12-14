'use client';

import { ArrowUp, FileArchive, FileText, Image as ImageIcon, Paperclip, RotateCcw, Video, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  chatBodyLimit, chatFileCount, chatFileLimit, isChatMedia, type ChatAttachment, type ChatMessage
} from '../../lib/chat';
import { team, type Agent } from '../../lib/studio';
import { createTaskFromChat, prepareChatUpload, retryChatReply, sendChatMessage } from './actions';
import './chat.css';

const accepted = 'image/*,video/*,.zip,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.json';
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit'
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

function Bubble({ message, onRetry, retrying, onCreateTask, creatingTask, task }: {
  message: ChatMessage; onRetry: (id: string) => void; retrying: boolean;
  onCreateTask: (id: string, agent: Agent) => void; creatingTask: boolean; task?: string;
}) {
  const mine = message.author === 'owner';
  const [picking, setPicking] = useState(false);
  const [agent, setAgent] = useState<Agent>('michael');
  return <li className="chat-message" data-author={mine ? 'owner' : 'michael'} data-state={message.state}>
    {!mine && <MichaelPortrait size={26} />}
    <div className="chat-bubble">
      {message.state === 'thinking'
        ? <p className="chat-typing" aria-label="Michael is thinking"><span /><span /><span /></p>
        : message.state === 'failed'
          ? <div className="chat-failed">
            <p>Michael did not reply.</p>
            <button type="button" className="quiet chat-retry" onClick={() => onRetry(message.id)} disabled={retrying}>
              <RotateCcw size={13} aria-hidden /> {retrying ? 'Trying…' : 'Try again'}
            </button>
          </div>
          : <p className="chat-text">{message.body}</p>}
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
        <time dateTime={message.created_at}>{timeFormat.format(new Date(message.created_at))}</time>
        {mine && message.state === 'sent' && (task
          ? <a className="text-link chat-task" href={`/?task=${task}`}>Open task</a>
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
    </div>
  </li>;
}

export function MichaelChat({ initial }: { initial: ChatMessage[] }) {
  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState('');
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const [sending, setSending] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [creatingTask, setCreatingTask] = useState<string | null>(null);
  const [taskLinks, setTaskLinks] = useState<Record<string, string>>({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const chatRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const pendingReply = messages.some((message) => message.state === 'thinking');

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/michael-chat', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json() as { messages?: ChatMessage[] };
        if (!alive || !Array.isArray(data.messages)) return;
        const last = data.messages.filter((message) => message.author === 'michael').at(-1);
        const before = messagesRef.current.filter((message) => message.author === 'michael').at(-1);
        if (!open && last && last.id !== before?.id && !window.matchMedia('(min-width: 1181px)').matches) {
          setUnread(true);
        }
        setMessages(data.messages);
      } catch {
        // Keep the messages already on screen. The next poll tries again.
      }
    };
    void load();
    const timer = window.setInterval(load, pendingReply ? 2500 : 12000);
    return () => { alive = false; window.clearInterval(timer); };
    // `pendingReply` and `open` decide the poll speed and the unread dot.
  }, [pendingReply, open]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [messages.length, phase, open]);

  useEffect(() => {
    if (!open) return;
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
      document.body.style.overflow = previous;
      window.setTimeout(() => launcherRef.current?.focus(), 0);
    };
  }, [open]);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)].slice(0, chatFileCount);
    const bad = next.find((file) => !isChatMedia(file.type) || file.size > chatFileLimit);
    if (bad) {
      setNotice(`${bad.name} is not an allowed file, or is over 25 MB.`);
      return;
    }
    setNotice(next.length < files.length + list.length ? `Add up to ${chatFileCount} files to one message.` : null);
    setFiles(next);
  };

  const send = async () => {
    if (sending) return;
    const body = text.trim();
    if (!body && !files.length) return;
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
      form.set('attachments', JSON.stringify(attachments));
      const result = await sendChatMessage(form);
      if (!result.ok) { setNotice(result.error); return; }
      setMessages((current) => [...current, ...result.messages]);
      setText('');
      setFiles([]);
      if (fileRef.current) fileRef.current.value = '';
    } catch {
      setNotice('The message did not send. Try again.');
    } finally {
      setPhase('');
      setSending(false);
    }
  };

  const createTask = async (id: string, agent: Agent) => {
    setCreatingTask(id);
    setNotice(null);
    try {
      const result = await createTaskFromChat(id, agent);
      if (!result.ok) { setNotice(result.error); return; }
      setTaskLinks((current) => ({ ...current, [id]: result.task }));
    } catch {
      setNotice('The task did not start. Try again.');
    } finally {
      setCreatingTask(null);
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

  return <>
    <button ref={launcherRef} className="michael-launcher" type="button" onClick={openChat}
      data-open={open} tabIndex={open ? -1 : 0} aria-hidden={open ? true : undefined}
      aria-label="Chat with Michael" aria-expanded={open} aria-controls="michael-chat">
      <MichaelPortrait size={46} />
      {unread && !open && <span className="michael-launcher-dot" aria-label="New reply from Michael" />}
    </button>
    {open && <button className="michael-scrim" type="button" onClick={() => setOpen(false)} aria-label="Close the chat" />}
    <section ref={chatRef} id="michael-chat" className="michael-chat" data-open={open}
      role={open ? 'dialog' : 'region'} aria-modal={open ? true : undefined}
      aria-label="Chat with Michael">
      <header className="michael-chat-head">
        <MichaelPortrait size={38} />
        <div>
          <strong>Michael</strong>
          <small>Studio Coordinator</small>
        </div>
        <span className="michael-chat-live" aria-hidden="true" />
        <button className="quiet michael-close" type="button" onClick={() => setOpen(false)} aria-label="Close the chat">
          <X size={18} />
        </button>
      </header>

      <div className="michael-chat-log" ref={listRef} role="log" aria-live="polite" aria-label="Messages with Michael">
        {messages.length === 0
          ? <div className="michael-chat-empty">
            <MichaelPortrait size={54} />
            <h2>Start with Michael<span className="period">.</span></h2>
            <p>He can see the queue, questions, projects and what the studio is doing. Ask what needs you today.</p>
          </div>
          : <ol className="michael-chat-list">
            {messages.map((message) => <Bubble key={message.id} message={message}
              onRetry={retry} retrying={retrying === message.id}
              onCreateTask={createTask} creatingTask={creatingTask === message.id}
              task={taskLinks[message.id]} />)}
          </ol>}
      </div>

      <div className="michael-chat-compose">
        {notice && <p className="michael-chat-notice" role="alert">{notice}</p>}
        {files.some((file) => file.type.startsWith('image/') || file.type.startsWith('video/')) &&
          <p className="michael-chat-unreadable">Michael can see the file name, but he cannot see inside a photo or a video. Say what matters in your message.</p>}
        {files.some((file) => file.type === 'application/pdf') &&
          <p className="michael-chat-unreadable">Michael reads the text in a PDF. A scanned page has no text, so he may ask you to type the few lines that matter.</p>}
        {files.length > 0 && <ul className="michael-chat-picked">
          {files.map((file) => <li key={`${file.name}-${file.size}-${file.lastModified}`}>
            <FileIcon type={file.type} />
            <span>{file.name}</span>
            <small>{bytesLabel(file.size)}</small>
            <button className="quiet" type="button" aria-label={`Remove ${file.name}`}
              onClick={() => setFiles((current) => current.filter((item) => item !== file))}><X size={13} /></button>
          </li>)}
        </ul>}
        <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
          <textarea ref={inputRef} value={text} onChange={(event) => setText(event.target.value)} rows={1}
            maxLength={chatBodyLimit} placeholder="Ask Michael anything…" aria-label="Message Michael"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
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
            <span className="michael-chat-hint">{phase || 'Enter to send · Shift + Enter for a new line'}</span>
            <button className="button michael-send" type="submit" disabled={sending || (!text.trim() && !files.length)}
              aria-label="Send message"><ArrowUp size={17} /></button>
          </div>
        </form>
      </div>
    </section>
  </>;
}
