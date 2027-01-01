import { changeTask, deleteFinishedTask } from './studio-actions';
import { forwardDecision } from './knowledge/actions';
import type { Mail, Task } from '../lib/studio';

/** Close, draft, document and delete. These change the task's state. */
export function TaskStateActions({ task, owner, model, mail, waiting }: {
  task: Task; owner: boolean; model: boolean; mail?: Mail; waiting: boolean;
}) {
  return <div className="task-state-actions">
    {!waiting && !task.project_id && (['queued', 'failed', 'review'].includes(task.status) && mail?.status !== 'queued' && mail?.status !== 'sending') && <form action={changeTask}>
      <input type="hidden" name="task" value={task.id} />
      <button className="button secondary" name="transition" value={task.status === 'review' ? 'close' : 'manual'}>
        {task.status === 'review' ? 'Mark complete' : 'Review manually'}
      </button>
      {model && task.status === 'review' && (task.source_email || task.source_ref) && !task.result && !mail &&
        <button className="button secondary" name="transition" value="draft">Ask for a draft</button>}
    </form>}
    {!waiting && task.status === 'review' && task.agent !== 'iris' && <form action={forwardDecision}>
      <input type="hidden" name="task" value={task.id} />
      <button className="button secondary">Send to documentation writer</button>
    </form>}
    {owner && task.status === 'done' && <details className="mail">
      <summary>Delete finished task</summary>
      <form className="stack" action={deleteFinishedTask}>
        <input type="hidden" name="task" value={task.id} />
        <label className="checkbox"><input type="checkbox" name="confirm" value="delete" required /> Permanently delete this task and its stored email content.</label>
        <button className="button secondary">Delete task</button>
      </form>
    </details>}
  </div>;
}
