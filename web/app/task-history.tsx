import Link from 'next/link';
import { team, type Agent } from '../lib/studio';

export interface StudioEvent {
  id: string;
  task_id: string;
  actor: string | null;
  action: string;
  at: string;
  detail: string;
}

const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' });

export function TaskHistory({ events, viewer, linkTasks }: { events: StudioEvent[]; viewer?: string; linkTasks?: boolean }) {
  if (!events.length) return <p className="muted">No history recorded.</p>;
  return <ol className="project-activity">{events.map((event) => <li key={event.id}>
    {linkTasks ? <Link className="text-link" href={`/?task=${event.task_id}#review`}>{event.action}</Link> : <strong>{event.action}</strong>}
    {Object.hasOwn(team, event.detail) && <span>{team[event.detail as Agent].name}</span>}
    <small className="muted">{event.actor === viewer && viewer ? 'You' : event.actor ? `Member ${event.actor}` : 'Studio system'}</small>
    <time dateTime={event.at}>{date.format(new Date(event.at))}</time>
  </li>)}</ol>;
}
