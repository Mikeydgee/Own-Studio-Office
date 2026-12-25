import Link from 'next/link';
import { SectionTabs } from '../daybook/SectionTabs';
import { ArrowUpRight, BookOpen, ClipboardList, DraftingCompass, Laptop, Megaphone, MessagesSquare, ReceiptText } from 'lucide-react';
import { draftTiming, reviewOverdue, type OfficeWork } from '../../lib/office';
import { team, ukDate, type Agent } from '../../lib/studio';
import { StudioFloor } from './floor';
import './office.css';

const desks = {
  michael: ClipboardList,
  pam: MessagesSquare,
  meredith: DraftingCompass,
  oscar: ReceiptText,
  nick: Laptop,
  iris: BookOpen,
  angela: Megaphone
};

const statuses = {
  queued: { label: 'Queued', note: 'Waiting for the draft worker' },
  review: { label: 'Ready for review', note: 'Waiting for a studio decision' },
  failed: { label: 'Needs attention', note: 'Draft needs a manual review' },
  running: { label: 'Drafting', note: '' },
  idle: { label: 'Idle', note: 'No open work assigned' },
  unavailable: { label: 'Unavailable', note: 'Task status could not be loaded' },
  delayed: { label: 'Delayed', note: '' }
};

const studioClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });

function Desk({ agent, item, now, preview, unavailable }: {
  agent: Agent; item?: OfficeWork; now: Date; preview?: boolean; unavailable?: boolean;
}) {
  const { name, role } = team[agent];
  const Icon = desks[agent];
  const task = item?.task;
  const timing = task?.status === 'running' ? draftTiming(task.claimed_at, item?.typical_draft_seconds ?? null, now) : null;
  const status = unavailable ? 'unavailable' : timing && !timing.active ? 'delayed' : task?.status ?? 'idle';
  const overdue = Boolean(task?.due_at && reviewOverdue(task.due_at, now));
  const others = item ? item.open_tasks - 1 : 0;

  return <li className="office-desk" data-desk={agent} data-status={status}>
    <div className="office-desk-header">
      <div className="office-person"><h3>{name}</h3><p>{role}</p></div>
      <div className="office-desk-icon" aria-hidden="true"><Icon size={26} strokeWidth={1.35} /></div>
    </div>
    <div className="office-assignment">
      <p className="office-status"><span aria-hidden="true" />{statuses[status].label}
        {item && item.open_tasks > 0 && <span className="office-desk-count">{item.open_tasks} open</span>}
      </p>
      {task && <Link className="office-task" href={`${preview ? '/preview' : '/'}?task=${task.id}#review`} prefetch={false}>
        <span>{task.title}</span><ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
      </Link>}
      {timing ? <p className="office-timing"><strong>{timing.label}</strong><span>{timing.note}</span></p>
        : <p className="office-timing">{statuses[status].note}</p>}
    </div>
    {task && <div className="office-desk-footer">
      <span>{task.lane}</span>
      {task.due_at && <span className="office-due" data-overdue={overdue}>
        {overdue ? 'Review overdue' : 'Review due'} <time dateTime={task.due_at}>{ukDate.format(new Date(task.due_at))}</time>
      </span>}
      {others > 0 && <span>{others} other open {others === 1 ? 'task' : 'tasks'}</span>}
    </div>}
  </li>;
}

export function OfficeView({ work, owner, now, preview, unavailable }: {
  work: OfficeWork[]; owner: boolean; now: Date; preview?: boolean; unavailable?: boolean;
}) {
  const people = (Object.keys(team) as Agent[]).filter((agent) => owner || agent !== 'oscar');
  const byAgent = new Map(work.map((item) => [item.agent, item]));
  const open = work.reduce((total, item) => total + item.open_tasks, 0);
  const waiting = work.filter((item) => item.task.status === 'review').length;

  return <>
    <header className="page-heading office-heading">
      <div><h1>Office<span className="period" aria-hidden="true" /></h1><p>See who’s working on what across Own. Interior Design.</p></div>
      {!unavailable && <p className="office-open" data-waiting={waiting > 0}>
        <span className="office-open-dot" aria-hidden="true" />
        {open ? `${open} open ${open === 1 ? 'task' : 'tasks'}` : 'The studio is clear'}
        {waiting > 0 && <strong>{waiting} ready for you</strong>}
      </p>}
    </header>
    {!preview && <SectionTabs section="work" active="office" owner={owner} />}
    {unavailable && <p className="notice" role="alert">The Desk couldn’t load current work. Try refreshing the page.</p>}
    <section className="office-floor" aria-labelledby="office-floor-title">
      <header className="office-floor-header">
        <h2 id="office-floor-title">Studio floor</h2>
        {preview ? <small>Sample data</small> : !unavailable && <small>Updated <time dateTime={now.toISOString()}>{studioClock.format(now)}</time> UK time</small>}
      </header>
      <StudioFloor work={work} owner={owner} now={now} preview={preview} unavailable={unavailable} />
    </section>
    <section className="office-detail" aria-labelledby="office-detail-title">
      <header className="office-detail-head">
        <h2 id="office-detail-title">Desk details</h2>
        <p>Every open task, its owner and the review deadline.</p>
      </header>
      <ul className="office-plan" data-finance={owner}>
        {people.map((agent) => <Desk key={agent} agent={agent} item={byAgent.get(agent)} now={now} preview={preview} unavailable={unavailable} />)}
      </ul>
    </section>
    <p className="office-note">Estimated time remaining is based on recent completed drafts for each role. Review deadlines are shown separately.</p>
  </>;
}
