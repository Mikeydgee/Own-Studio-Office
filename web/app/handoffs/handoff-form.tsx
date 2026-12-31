'use client';

import { useActionState, useState } from 'react';
import { sendHandoff, type HandoffFormState } from './actions';
import { team, type Agent } from '../../lib/studio';

const initial: HandoffFormState = {};

export function HandoffForm({ task, owner, defaultPayload }: {
  task: { id: string; title: string; agent: Agent };
  owner: boolean;
  defaultPayload: string;
}) {
  const [state, action, pending] = useActionState(sendHandoff, initial);
  const [recipient, setRecipient] = useState(task.agent === 'michael' ? '' : 'michael');
  const people = Object.entries(team).filter(([id]) =>
    id !== task.agent && (owner || id !== 'oscar'));
  const needsReason = recipient !== '' && recipient !== 'michael' && task.agent !== 'michael';
  const sender = team[task.agent].name;

  return <form action={action} className="stack handoff-form">
    <input type="hidden" name="source" value={task.id} />
    <p className="muted">Send from {sender}. Robin Banks is the default route. A direct handoff needs a one-line exception reason.</p>
    <div className="form-grid">
      <label>To<select name="to" value={recipient} onChange={(event) => setRecipient(event.target.value)} required>
        <option value="" disabled>Choose an agent</option>
        {people.map(([id, person]) => <option key={id} value={id}>{person.name} · {person.role}</option>)}
      </select></label>
      <label>Subject<input name="subject" required maxLength={160} defaultValue={`Handoff: ${task.title}`.slice(0, 160)} /></label>
    </div>
    <label>Message<textarea name="message" required maxLength={8000} rows={4}
      placeholder="What the next agent must do, and what they need to know." /></label>
    <label>Shared data (JSON)<textarea name="payload" rows={6} spellCheck={false}
      defaultValue={defaultPayload} placeholder='{"task_id":"…","summary":"…"}' />
      <small className="muted">Only the facts the next agent needs. Secrets and raw documents stay out.</small>
    </label>
    <label>Exception reason{needsReason ? ' (required)' : ' (optional)'}
      <input name="reason" maxLength={400} required={needsReason}
        placeholder={needsReason ? 'Why this must go directly to this agent' : 'Only needed for a direct handoff'} />
      <small className="muted">A direct handoff between two agents other than Robin Banks needs a specific reason. It is stored with the handoff.</small>
    </label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <button className="button secondary" disabled={pending}>{pending ? 'Sending handoff…' : 'Send handoff'}</button>
  </form>;
}
