'use client';

import { useActionState, useId, useState } from 'react';
import { sendHandoff, type HandoffFormState } from './actions';
import {
  handoffCarries, handoffPayloadLimit, handoffReasonMax, handoffReasonState
} from '../../lib/handoffs';
import { team, type Agent } from '../../lib/studio';

const initial: HandoffFormState = {};

function payloadCheck(raw: string): { ok: boolean; message: string } {
  const text = raw.trim();
  if (!text) return { ok: true, message: 'No shared data will be sent. Send only the facts the next agent needs.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, message: 'Shared data must be valid JSON, or leave the field empty.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: 'Shared data must be a JSON object with named fields.' };
  }
  const bytes = new TextEncoder().encode(JSON.stringify(parsed)).length;
  if (bytes > handoffPayloadLimit) {
    return { ok: false, message: 'Shared data is too large. Send only the facts the next agent needs.' };
  }
  return { ok: true, message: `Carries: ${handoffCarries(parsed)}` };
}

export function HandoffForm({ task, owner, defaultPayload }: {
  task: { id: string; title: string; agent: Agent };
  owner: boolean;
  defaultPayload: string;
}) {
  const [state, action, pending] = useActionState(sendHandoff, initial);
  const [recipient, setRecipient] = useState(task.agent === 'michael' ? '' : 'michael');
  const [subject, setSubject] = useState(`Handoff: ${task.title}`.slice(0, 160));
  const [message, setMessage] = useState('');
  const [payload, setPayload] = useState(defaultPayload);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const payloadId = useId();

  const people = Object.entries(team).filter(([id]) =>
    id !== task.agent && (owner || id !== 'oscar'));
  const needsReason = recipient !== '' && recipient !== 'michael' && task.agent !== 'michael';
  const sender = team[task.agent].name;
  const reasonCheck = handoffReasonState(reason, needsReason);
  const payloadResult = payloadCheck(payload);
  const hub = team.michael.name;
  const routeHint = recipient === ''
    ? `${hub} is the default route. Choose any agent to continue.`
    : task.agent === 'michael'
      ? `From ${hub}: direct routing is allowed without an exception reason.`
      : needsReason
        ? `Direct to ${team[recipient as Agent]?.name ?? recipient}: record why this skips ${hub}. The reason is stored with the handoff.`
        : `Default route through ${hub}: no exception reason is needed.`;
  const canSubmit = reasonCheck.ok && payloadResult.ok;

  return <form action={action} className="stack handoff-form">
    <input type="hidden" name="source" value={task.id} />
    <p className="handoff-field-hint">Send from {sender}. Robin Banks is the default route. A direct handoff needs a recorded exception reason of 8 to 400 characters.</p>
    <div className="form-grid">
      <label>To<select name="to" value={recipient} onChange={(event) => setRecipient(event.target.value)} required>
        <option value="" disabled>Choose an agent</option>
        {people.map(([id, person]) => <option key={id} value={id}>{person.name} · {person.role}</option>)}
      </select></label>
      <label>Subject<input name="subject" required maxLength={160} value={subject}
        onChange={(event) => setSubject(event.target.value)} /></label>
    </div>
    <p className="handoff-field-hint" aria-live="polite">{routeHint}</p>
    <label>Message<textarea name="message" required maxLength={8000} rows={4} value={message}
      onChange={(event) => setMessage(event.target.value)}
      placeholder="What the next agent must do, and what they need to know." /></label>
    <label>Shared data (JSON)<textarea name="payload" rows={6} spellCheck={false} value={payload}
      onChange={(event) => setPayload(event.target.value)} aria-invalid={!payloadResult.ok}
      aria-describedby={payloadId} placeholder='{"task_id":"…","summary":"…"}' />
      <small className="muted">Only the facts the next agent needs. Secrets and raw documents stay out.</small>
    </label>
    <p id={payloadId} className={payloadResult.ok ? 'handoff-field-hint' : 'handoff-field-error'}>
      {payloadResult.message}
    </p>
    <label>
      <span className="handoff-reason-row">
        <span>Exception reason{needsReason ? ' (required)' : ' (optional)'}</span>
        <span className="handoff-reason-count" data-over={reasonCheck.length > handoffReasonMax}>
          {reasonCheck.length} / {handoffReasonMax}
        </span>
      </span>
      <input name="reason" value={reason} onChange={(event) => setReason(event.target.value)}
        required={needsReason} aria-invalid={!reasonCheck.ok} aria-describedby={reasonId}
        placeholder={needsReason ? 'Why this must go directly to this agent' : 'Only needed for a direct handoff'} />
      <small id={reasonId} className={reasonCheck.ok ? 'handoff-field-hint' : 'handoff-field-error'}>
        {reasonCheck.message}
      </small>
    </label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <button className="button" disabled={pending || !canSubmit}>{pending ? 'Sending handoff…' : 'Send handoff'}</button>
  </form>;
}
