import { byNext, waitsOnHuman, type HiveTask } from './hiveTasks';
import { askTitle } from './askHeadline';
import { isNextAt } from '@shared/cardGuards';
import { useNeedsYou } from '@/shell/useNeedsYou';
import { useStore } from '@/store/store';

const studioDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
});
const studioDeadline = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short',
  year: 'numeric', hour: '2-digit', minute: '2-digit'
});
const visibleTasks = 5;

export function StudioToday() {
  const { status, count, reports, tasks } = useNeedsYou();
  const openNeedsYou = useStore((s) => s.openNeedsYou);
  const openTaskDetail = useStore((s) => s.openTaskDetail);
  const setFloorView = useStore((s) => s.setFloorView);
  const now = new Date();
  const open = tasks.filter((task) => task.status !== 'done' && !waitsOnHuman(task));
  const due = byNext(open.filter((task) => task.status !== 'waiting' && isNextAt(task.nextAt)));
  const waiting = byNext(open.filter((task) => task.status === 'waiting'));

  const taskList = (items: HiveTask[], emptyLabel: string) => {
    if (status === 'unknown') return <p>Loading studio tasks…</p>;
    if (!items.length) return <p>{emptyLabel}</p>;
    return (
      <ul className="own-today-list">
        {items.slice(0, visibleTasks).map((task) => {
          const time = isNextAt(task.nextAt) ? Date.parse(task.nextAt) : undefined;
          return (
            <li key={task.id}>
              <button className="own-today-task" onClick={() => openTaskDetail(task.id)}>
                <span dir="auto">{askTitle(task.title)}</span>
                {task.waitingOn && <small dir="auto">Waiting on {task.waitingOn}</small>}
                {time !== undefined && (
                  <small data-overdue={time < now.getTime() || undefined}>
                    {time < now.getTime() && 'Overdue · '}<time dateTime={task.nextAt}>{studioDeadline.format(time)}</time>
                  </small>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <main className="own-today">
      <header className="own-today-header">
        <div>
          <p className="own-today-date"><time dateTime={now.toISOString()}>{studioDate.format(now)}</time></p>
          <h1 className="own-studio-title">Today</h1>
        </div>
        <button className="own-today-action" onClick={() => setFloorView('tasks')}>View all tasks</button>
      </header>
      <div className="own-today-grid">
        <section className="own-today-panel own-today-decisions" aria-labelledby="studio-decisions">
          <h2 id="studio-decisions">Needs a decision</h2>
          <p>
            {status === 'unknown' ? 'Checking for decisions…' : count > 0
              ? `${count} ${count === 1 ? 'item needs' : 'items need'} your attention.`
              : 'You’re up to date on decisions.'}
          </p>
          {reports > 0 && <p>{reports} {reports === 1 ? 'report' : 'reports'} from Michael</p>}
          <button className="own-today-action" onClick={() => openNeedsYou()}>Open Needs you</button>
        </section>
        <section className="own-today-panel" aria-labelledby="studio-due">
          <h2 id="studio-due">Due next</h2>
          {taskList(due, 'No upcoming deadlines in the task board.')}
        </section>
        <section className="own-today-panel" aria-labelledby="studio-waiting">
          <h2 id="studio-waiting">Waiting on</h2>
          {taskList(waiting, 'No tasks waiting on a reply or dependency.')}
        </section>
      </div>
    </main>
  );
}
