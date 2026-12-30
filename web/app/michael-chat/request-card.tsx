'use client';

import Link from 'next/link';
import { Check, Clock, Send } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChatMessage } from '../../lib/chat';
import { robinRequestLongValueLimit, robinRequestValueLimit } from '../../lib/robin-requests';
import { team } from '../../lib/studio';
import { previewRobinProjectRequest, setRobinChatRequestLater, submitRobinChatRequest } from './actions';

type Request = NonNullable<ChatMessage['request']>;
type Pending = 'submit' | 'later' | 'reopen' | 'preview' | null;
type ProjectPreview = { title: string; projectType: string; clientName: string; clientCompany: string;
  location: string; description: string; factCount: number };

/** A box starts with the value John already confirmed for the same fact. */
function initialValues(request: Request): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of request.fields) {
    const known = request.known.find((fact) => fact.label.toLowerCase() === field.label.toLowerCase());
    if (known) values[field.key] = known.value;
  }
  return values;
}

/**
 * One request card under a Robin Banks reply: a task routed to an agent, a
 * task question, or a short intake form. Each missing detail is a row with
 * the label on the left and a text box on the right. Save and submit sends
 * the answers back, and the card then resolves with a link to the record.
 */
export function RobinRequestCard({ replyId, request }: { replyId: string; request: Request }) {
  const heading = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const busy = useRef(false);
  const restoreToStatus = useRef(false);
  const [state, setState] = useState(request.state);
  const [resolution, setResolution] = useState(request.resolution);
  const [taskId, setTaskId] = useState(request.taskId);
  const [clientId, setClientId] = useState(request.clientId);
  const [projectId, setProjectId] = useState(request.projectId);
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(request));
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState<ProjectPreview | null>(null);

  useEffect(() => {
    setState(request.state);
    setResolution(request.resolution);
    setTaskId(request.taskId);
    setClientId(request.clientId);
    setProjectId(request.projectId);
    if (request.state === 'submitted' || request.state === 'done') setConfirming(false);
  }, [request.state, request.resolution, request.taskId, request.clientId, request.projectId]);

  const closed = state === 'submitted' || state === 'done';
  const later = state === 'later';

  useEffect(() => {
    if (!pending && restoreToStatus.current && statusRef.current) {
      restoreToStatus.current = false;
      statusRef.current.focus();
    }
  }, [pending, state]);

  const submit = async () => {
    if (busy.current) return;
    busy.current = true;
    setPending('submit');
    setError(null);
    try {
      const typed: Record<string, string> = {};
      for (const field of request.fields) typed[field.key] = values[field.key] ?? '';
      const result = await submitRobinChatRequest(replyId, typed);
      if (!result.ok) { setError(result.error); return; }
      restoreToStatus.current = true;
      setState(result.state);
      setResolution(result.resolution);
      setTaskId(result.taskId);
      setClientId(result.clientId);
      setProjectId(result.projectId);
      setConfirming(false);
    } catch {
      setError('The request did not send. Try again.');
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  // The next-step card shows the facts and details first. Nothing is saved
  // until the owner presses Confirm and create project.
  const startConfirm = async () => {
    if (busy.current) return;
    busy.current = true;
    setPending('preview');
    setError(null);
    try {
      const result = await previewRobinProjectRequest(replyId);
      if (!result.ok) { setError(result.error); return; }
      setPreview(result.preview);
      setConfirming(true);
    } catch {
      setError('The project details could not be checked. Try again.');
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  const setLater = async (next: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setPending(next ? 'later' : 'reopen');
    setError(null);
    try {
      const result = await setRobinChatRequestLater(replyId, next);
      if (!result.ok) { setError(result.error); return; }
      setState(result.state);
      setResolution(result.resolution);
    } catch {
      setError('The card could not be updated. Try again.');
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  if (request.kind === 'next') {
    return <section className="chat-action chat-request" aria-labelledby={heading} aria-busy={pending !== null}>
      <div className="chat-action-head">
        <span className="chat-action-eyebrow">Next step</span>
        <h3 id={heading} className="chat-action-title">{request.title}</h3>
      </div>
      {closed
        ? <p className="chat-action-result chat-request-result" role="status" ref={statusRef} tabIndex={-1}>
            <Check size={14} aria-hidden /> <span>{resolution || (projectId ? 'Project record created. Open the project to continue.' : 'This next step is closed.')}</span>
          </p>
        : confirming && preview
          ? <div className="chat-request-confirm">
              <p className="chat-action-meta">Check these details. They come from the facts John confirmed on the task. Nothing is saved until you confirm.</p>
              <dl className="chat-request-summary" aria-label="Project details to create">
                <div><dt>Project</dt><dd>{preview.title}</dd></div>
                <div><dt>Project type</dt><dd>{preview.projectType}</dd></div>
                {preview.clientName && <div><dt>Client</dt><dd>{preview.clientName}</dd></div>}
                {preview.clientCompany && <div><dt>Client company</dt><dd>{preview.clientCompany}</dd></div>}
                {preview.location && <div><dt>Location</dt><dd>{preview.location}</dd></div>}
                {preview.description && <div><dt>About the project</dt><dd>{preview.description}</dd></div>}
              </dl>
              <p className="chat-action-meta">
                {preview.factCount === 1 ? 'From 1 confirmed fact on the task.' : `From ${preview.factCount} confirmed facts on the task.`}
              </p>
              <div className="chat-action-buttons">
                <button type="button" className="button" onClick={() => void submit()} aria-disabled={pending !== null}>
                  <Check size={14} aria-hidden /> {pending === 'submit' ? 'Creating…' : 'Confirm and create project'}
                </button>
                <button type="button" className="button secondary" onClick={() => { setConfirming(false); setError(null); }} disabled={pending !== null}>
                  Cancel
                </button>
              </div>
              {taskId && <Link className="text-link chat-action-link" href={`/projects/new?task=${taskId}`} prefetch={false}>Edit details first</Link>}
            </div>
          : <div className="chat-action-buttons">
              <button type="button" className="button" onClick={() => void startConfirm()} aria-disabled={pending !== null}>
                {pending === 'preview' ? 'Checking…' : 'Create project record'}
              </button>
            </div>}
      {error && <div className="chat-action-buttons">
        <p className="chat-action-error" role="alert">{error}</p>
      </div>}
      <div className="chat-action-foot">
        {projectId && <Link className="text-link chat-action-link" href={`/projects/${projectId}`} prefetch={false}>Open project</Link>}
        {taskId && <Link className="text-link chat-action-link" href={`/?task=${taskId}#review`} prefetch={false}>Open task</Link>}
        {!closed && !confirming && taskId && <Link className="text-link chat-action-link" href={`/projects/new?task=${taskId}`} prefetch={false}>Edit details first</Link>}
      </div>
    </section>;
  }

  if (later) {
    return <section className="chat-action chat-action-tucked" aria-label={`Saved for later: ${request.title}`}>
      <p className="chat-action-tucked-text"><Clock size={13} aria-hidden /> <span>Saved for later: {request.title}</span></p>
      <button type="button" className="button secondary chat-action-reopen" onClick={() => void setLater(false)} aria-disabled={pending !== null}>
        {pending === 'reopen' ? 'Opening…' : 'Show again'}
      </button>
      {error && <p className="chat-action-error" role="alert">{error}</p>}
    </section>;
  }

  const role = request.agent ? team[request.agent]?.role : null;
  const eyebrow = request.kind === 'intake'
    ? 'New client or project'
    : request.kind === 'question'
      ? `From ${request.agentName ?? 'the studio'}${role ? ` · ${role}` : ''}`
      : `For ${request.agentName ?? 'the studio'}${role ? ` · ${role}` : ''}`;
  const setValue = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));

  return <section className="chat-action chat-request" aria-labelledby={heading} aria-busy={pending !== null}>
    <div className="chat-action-head">
      <span className="chat-action-eyebrow">{eyebrow}</span>
      <h3 id={heading} className="chat-action-title">{request.title}</h3>
    </div>
    {request.kind === 'question' && request.question && <p className="chat-request-question">{request.question}</p>}
    {request.kind !== 'question' && request.detail && !closed &&
      <p className="chat-action-meta chat-request-detail">{request.detail}</p>}

    {closed
      ? <p className="chat-action-result chat-request-result" role="status" ref={statusRef} tabIndex={-1}>
          <Check size={14} aria-hidden /> <span>{resolution || 'Sent.'}</span>
        </p>
      : <form className="chat-request-form" onSubmit={(event) => { event.preventDefault(); void submit(); }} aria-busy={pending !== null}>
          {request.fields.length > 0 && <ul className="chat-request-fields" aria-label="Details for this request">
            {request.fields.map((field) => {
              const id = `${heading}-${field.key}`;
              return <li key={field.key} className="chat-request-row">
                <label htmlFor={id} className="chat-request-field-label">
                  <span>{field.label}</span>
                  <small>{field.required ? 'Required' : 'Optional'}</small>
                </label>
                {field.multiline
                  ? <textarea id={id} value={values[field.key] ?? ''} rows={2} maxLength={robinRequestLongValueLimit}
                      placeholder={field.placeholder ?? undefined} disabled={pending !== null}
                      aria-required={field.required || undefined}
                      onChange={(event) => setValue(field.key, event.target.value)} />
                  : <input id={id} type="text" value={values[field.key] ?? ''} maxLength={robinRequestValueLimit}
                      placeholder={field.placeholder ?? undefined} disabled={pending !== null}
                      aria-required={field.required || undefined}
                      onChange={(event) => setValue(field.key, event.target.value)} />}
              </li>;
            })}
          </ul>}
          {request.kind === 'question' && request.known.length > 0 && <details className="chat-request-known">
            <summary>Already known</summary>
            <ul aria-label="Facts already confirmed">
              {request.known.map((fact, index) => <li key={index}>
                <span>{fact.label}</span>
                <strong>{fact.value}</strong>
              </li>)}
            </ul>
            <p className="chat-action-meta">Change a box above to correct a fact.</p>
          </details>}
          <div className="chat-action-buttons">
            <button type="submit" className="button" aria-disabled={pending !== null}>
              <Send size={13} aria-hidden /> {pending === 'submit' ? 'Saving…' : 'Save and submit'}
            </button>
          </div>
        </form>}

    {error && <div className="chat-action-buttons">
      <p className="chat-action-error" role="alert">{error}</p>
    </div>}

    <div className="chat-action-foot">
      {taskId && <Link className="text-link chat-action-link" href={`/?task=${taskId}#review`} prefetch={false}>Open task</Link>}
      {clientId && <Link className="text-link chat-action-link" href={`/customers/client/${clientId}`} prefetch={false}>Open client</Link>}
      {projectId && <Link className="text-link chat-action-link" href={`/projects/${projectId}`} prefetch={false}>Open project</Link>}
      {!closed && <button type="button" className="button chat-action-later-button" onClick={() => void setLater(true)} aria-disabled={pending !== null}>
        {pending === 'later' ? 'Saving…' : 'I’ll do this later'}
      </button>}
    </div>
  </section>;
}
