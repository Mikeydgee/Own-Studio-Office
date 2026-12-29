'use client';

import { useActionState } from 'react';
import { Plus } from 'lucide-react';
import { lanes, type Agent, type Lane } from '../../lib/studio';
import { createOfficeTask, type OfficeTaskState } from './actions';

export function NewTaskForm({ agent, name, role, onCancel }: {
  agent: Agent; name: string; role: string; onCancel: () => void;
}) {
  const [state, action, pending] = useActionState(createOfficeTask, {} as OfficeTaskState);
  const entered = state.values ?? { title: '', detail: '', lane: '', due: '' };
  const lane: Lane = lanes.includes(entered.lane as Lane) ? entered.lane as Lane : 'Studio';

  return <section className="office-new-task" aria-labelledby="office-new-task-title">
    <div className="office-dialog-section-head">
      <h3 id="office-new-task-title">New task for {name}</h3>
    </div>
    <p className="office-dialog-note">{name} is {role}. The task goes to Today and appears on this desk straight away.</p>
    <form key={state.values ? JSON.stringify(state.values) : 'initial'} action={action} className="stack">
      <input type="hidden" name="agent" value={agent} />
      <label>Title<input name="title" required maxLength={160} autoFocus defaultValue={entered.title ?? ''}
        placeholder="Review the new brief for the garden room" /></label>
      <div className="form-grid">
        <label>Service<select name="lane" defaultValue={lane}>
          {lanes.map((item) => <option key={item}>{item}</option>)}
        </select></label>
        <label>Review by<input name="due" type="date" defaultValue={entered.due ?? ''} /></label>
      </div>
      <label>Brief<textarea name="detail" required maxLength={8000} rows={4} defaultValue={entered.detail ?? ''}
        placeholder="Add the brief, measurements or decisions for this role." /></label>
      {state.error && <p className="notice" role="alert">{state.error}</p>}
      <div className="office-new-task-actions">
        <button className="button" disabled={pending}><Plus size={15} aria-hidden /> {pending ? 'Adding…' : `Add task for ${name}`}</button>
        <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>
      </div>
    </form>
  </section>;
}
