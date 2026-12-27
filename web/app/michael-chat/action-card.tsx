'use client';

import Link from 'next/link';
import { Check, Clock, Pencil, Send } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChatMessage } from '../../lib/chat';
import { approveRobinChatAction, saveRobinChatActionEdit, setRobinChatActionLater } from './actions';

type Action = NonNullable<ChatMessage['action']>;
type Pending = 'approve' | 'done' | 'later' | 'reopen' | 'choice' | null;

/**
 * One decision card under a Robin Banks reply: the written draft or document
 * in a window, the decision buttons, the agent's options, and a red later button.
 */
export function RobinActionCard({ replyId, action, onReply }: {
  replyId: string; action: Action; onReply: (text: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const heading = useId();
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const customRef = useRef<HTMLTextAreaElement | null>(null);
  const busy = useRef(false);
  const record = action.document ?? action.task;
  const isDocument = Boolean(action.document);
  const source = action.document?.body ?? action.task?.draft ?? '';
  const sourceRef = useRef(source);
  const [state, setState] = useState(action.state);
  const [resolution, setResolution] = useState<string | null>(action.resolution);
  const [preview, setPreview] = useState(source);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(source);
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sentChoice, setSentChoice] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [custom, setCustom] = useState('');

  useEffect(() => {
    setState(action.state);
    setResolution(action.resolution);
  }, [action.state, action.resolution]);

  useEffect(() => {
    // Only a fresh value from the server (for example after a reload or a poll
    // that followed an edit) replaces the window text. Saving here keeps the
    // new words on screen until the server read catches up.
    if (sourceRef.current === source) return;
    sourceRef.current = source;
    setPreview(source);
    if (!editing) setEditText(source);
  }, [source, editing]);

  useEffect(() => { if (editing) editorRef.current?.focus(); }, [editing]);
  useEffect(() => { if (asking) customRef.current?.focus(); }, [asking]);

  const closed = state === 'approved' || state === 'done';
  const later = state === 'later';
  const title = record?.title ?? 'Choose an option';
  const eyebrow = action.document
    ? `${action.document.kind} · Revision ${action.document.revision}`
    : action.task ? `Draft from ${action.task.agent}` : 'Your decision';
  const approveLabel = action.task?.approve === 'close' ? 'Mark complete' : action.task?.approve === 'email' ? 'Approve and send' : 'Approve';
  const canApprove = Boolean(action.document) || action.task?.approve === 'email' || action.task?.approve === 'close';
  const canEdit = Boolean(record && (action.document ? action.document.canEdit : action.task?.canEdit));
  const note = action.document?.note ?? action.task?.note ?? null;
  const takeHref = action.document
    ? (closed ? `/knowledge#knowledge-${action.document.id}` : '/knowledge')
    : action.task ? `/?task=${action.task.id}#review` : null;

  const run = async (kind: Exclude<Pending, 'choice' | null>, work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    setError(null);
    setNotice(null);
    try { await work(); } finally { busy.current = false; setPending(null); }
  };

  const approve = () => run('approve', async () => {
    try {
      const result = await approveRobinChatAction(replyId);
      if (!result.ok) { setError(result.error); return; }
      setState(result.state);
      setResolution(result.resolution);
      setEditing(false);
    } catch {
      setError('The decision could not be completed. Try again, or open the task.');
    }
  });

  const startEdit = () => { setEditText(preview); setError(null); setNotice(null); setEditing(true); };
  const cancelEdit = () => { setEditing(false); setEditText(preview); setError(null); };

  const done = () => run('done', async () => {
    try {
      const result = await saveRobinChatActionEdit(replyId, editText);
      if (!result.ok) { setError(result.error); return; }
      setPreview(result.text);
      setEditText(result.text);
      setEditing(false);
      setNotice(isDocument ? 'Document saved. Check the words, then approve.' : 'Draft saved. Check the words, then approve.');
    } catch {
      setError('The draft could not be saved. Try again.');
    }
  });

  const setLater = (next: boolean) => run(next ? 'later' : 'reopen', async () => {
    try {
      const result = await setRobinChatActionLater(replyId, next);
      if (!result.ok) { setError(result.error); return; }
      setState(result.state);
      setResolution(result.resolution);
    } catch {
      setError('The card could not be updated. Try again.');
    }
  });

  const choose = async (label: string, fromBox = false) => {
    if (busy.current || !label) return;
    busy.current = true;
    setPending('choice');
    setError(null);
    setNotice(null);
    try {
      const result = await onReply(label);
      if (!result.ok) { setError(result.error || 'The message did not send. Try again.'); return; }
      setSentChoice(label);
      if (fromBox) { setAsking(false); setCustom(''); }
    } catch {
      setError('The message did not send. Try again.');
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  if (later) {
    return <section className="chat-action chat-action-tucked" aria-label={record ? `Saved for later: ${title}` : 'Options saved for later'}>
      <p className="chat-action-tucked-text"><Clock size={13} aria-hidden /> <span>{record ? `Saved for later: ${title}` : 'Options saved for later'}</span></p>
      <button type="button" className="button secondary chat-action-reopen" onClick={() => void setLater(false)} aria-disabled={pending !== null}>
        {pending === 'reopen' ? 'Opening…' : 'Show again'}
      </button>
      {error && <p className="chat-action-error" role="alert">{error}</p>}
    </section>;
  }

  return <section className="chat-action" aria-labelledby={heading} aria-busy={pending !== null}>
    <div className="chat-action-head">
      <span className="chat-action-eyebrow">{eyebrow}</span>
      <h3 id={heading} className="chat-action-title">{title}</h3>
    </div>
    {action.task?.to && <p className="chat-action-meta chat-action-email">
      <span><strong>To:</strong> {action.task.to}</span>
      {action.task.subject && <span><strong>Subject:</strong> {action.task.subject}</span>}
    </p>}
    {record && <div className="chat-action-window">
      <div className="chat-action-window-bar">
        <span>{isDocument ? 'Document text' : 'Draft for review'}</span>
        <span>{editing ? 'Editing' : closed ? 'Closed' : 'Preview'}</span>
      </div>
      {editing
        ? <textarea ref={editorRef} className="chat-action-editor" value={editText}
            aria-label={isDocument ? 'Edit the document text' : 'Edit the draft text'}
            rows={10} maxLength={isDocument ? 20000 : 10000} disabled={pending !== null}
            onChange={(event) => setEditText(event.target.value)} />
        : <pre className="chat-action-text" tabIndex={0} aria-label={isDocument ? 'Document text' : 'Draft text'}>{preview}</pre>}
    </div>}
    {!editing && action.document?.changeNote && !closed &&
      <p className="chat-action-meta">Change note: {action.document.changeNote}</p>}
    {closed && <p className="chat-action-result" role="status"><Check size={14} aria-hidden /> {resolution || 'Done.'}</p>}
    {!closed && note && <p className="chat-action-meta">{note}</p>}

    {!closed && editing && <div className="chat-action-buttons">
      <button type="button" className="button" onClick={() => void done()} aria-disabled={pending !== null}>
        <Check size={14} aria-hidden /> {pending === 'done' ? 'Saving…' : 'Done'}
      </button>
      <button type="button" className="button secondary" onClick={cancelEdit} disabled={pending !== null}>
        Cancel edit
      </button>
    </div>}

    {!closed && !editing && record && <div className="chat-action-buttons">
      {canApprove && <button type="button" className="button" onClick={() => void approve()} aria-disabled={pending !== null}>
        <Check size={14} aria-hidden /> {pending === 'approve' ? 'Approving…' : approveLabel}
      </button>}
      {canEdit && <button type="button" className="button secondary" onClick={startEdit} disabled={pending !== null}>
        <Pencil size={14} aria-hidden /> Edit draft
      </button>}
    </div>}

    {!closed && !editing && action.choices.length > 0 && <div className="chat-action-options">
      {record && <p className="chat-action-meta">Or choose an option</p>}
      {action.choices.map((choice) => <button key={choice} type="button" className="button secondary chat-action-option"
        disabled={pending !== null || sentChoice !== null} onClick={() => void choose(choice)}>
        {choice}
      </button>)}
      {sentChoice && <p className="chat-action-status" role="status">Sent: {sentChoice}. Robin Banks will reply.</p>}
      {asking
        ? <form className="chat-action-more" onSubmit={(event) => { event.preventDefault(); void choose(custom.trim(), true); }}>
            <label htmlFor={`${heading}-else`}>Tell Robin Banks what to do instead</label>
            <textarea id={`${heading}-else`} ref={customRef} value={custom} rows={3} maxLength={500}
              placeholder="For example: Make the tone warmer, or ask me again tomorrow"
              disabled={pending !== null} onChange={(event) => setCustom(event.target.value)} />
            <div className="chat-action-buttons">
              <button type="submit" className="button" disabled={pending !== null || !custom.trim()}>
                <Send size={13} aria-hidden /> {pending === 'choice' ? 'Sending…' : 'Send'}
              </button>
              <button type="button" className="button secondary" disabled={pending !== null}
                onClick={() => { setAsking(false); setCustom(''); }}>
                Close
              </button>
            </div>
          </form>
        : <button type="button" className="button secondary chat-action-option chat-action-else"
            onClick={() => { setAsking(true); setError(null); setNotice(null); }}
            disabled={pending !== null || sentChoice !== null}>
            Do something else
          </button>}
    </div>}

    {pending === 'choice' && <p className="chat-action-status" role="status">Sending…</p>}
    {notice && <p className="chat-action-status" role="status">{notice}</p>}
    {error && <div className="chat-action-buttons">
      <p className="chat-action-error" role="alert">{error}</p>
    </div>}

    <div className="chat-action-foot">
      {takeHref && <Link className="text-link chat-action-link" href={takeHref} prefetch={false}>Take me there</Link>}
      {!closed && <button type="button" className="button chat-action-later-button" onClick={() => void setLater(true)} aria-disabled={pending !== null}>
        {pending === 'later' ? 'Saving…' : record ? 'I’ll do this later' : 'Cancel'}
      </button>}
    </div>
  </section>;
}
