import { modifyTask } from './studio-actions';
import { team, type Mail, type Task } from '../lib/studio';

/** Title, brief, owner and review date. Kept apart from state changes. */
export function TaskPlanningActions({ task, owner, mail, waiting }: {
  task: Task; owner: boolean; mail?: Mail; waiting: boolean;
}) {
  if (task.project_id || task.status === 'running' || mail?.status === 'queued' || mail?.status === 'sending') return null;
  return <details className="mail">
    <summary>{task.status === 'done' ? 'Reopen task' : waiting ? 'Edit or reschedule' : 'Edit, reassign or reschedule'}</summary>
    {task.status === 'done' ? <form className="stack" action={modifyTask}>
      <input type="hidden" name="task" value={task.id} />
      <label>Reason<input name="reason" required maxLength={400} /></label>
      <button className="button secondary" name="operation" value="reopen">Reopen task</button>
    </form> : <div className="stack">
      <form className="stack" action={modifyTask}>
        <input type="hidden" name="task" value={task.id} />
        <label>Title<input name="title" required maxLength={160} defaultValue={task.title} /></label>
        <label>Brief<textarea name="detail" required maxLength={8000} defaultValue={task.detail} rows={4} /></label>
        <button className="button secondary" name="operation" value="edit">Save task details</button>
      </form>
      {!waiting && <form className="stack" action={modifyTask}>
        <input type="hidden" name="task" value={task.id} />
        <label>Assign to<select name="agent" defaultValue={task.agent}>{Object.entries(team).filter(([id]) => owner || id !== 'oscar')
          .map(([id, person]) => <option key={id} value={id}>{person.name} · {person.role}</option>)}</select></label>
        <button className="button secondary" name="operation" value="assign">Reassign task</button>
      </form>}
      <form className="stack" action={modifyTask}>
        <input type="hidden" name="task" value={task.id} />
        <label>Review by<input name="due" type="date" defaultValue={task.due_at?.slice(0, 10)} /></label>
        <button className="button secondary" name="operation" value="reschedule">Set review date</button>
      </form>
    </div>}
  </details>;
}
