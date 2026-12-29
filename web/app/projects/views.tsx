import Link from 'next/link';
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, CircleAlert, Clock3, FileText, Info, PackageSearch, Plus, ReceiptText
} from 'lucide-react';
import {
  projectAttention, projectAttentionLine, projectEnquiryHref, projectNewTaskHref, projectProgressText,
  showProjectDate, stageOverview, stages,
  type Project, type ProjectActivity, type ProjectAttentionItem, type ProjectPanelState, type ProjectReview
} from '../../lib/project';
import { team, ukDate } from '../../lib/studio';
import { londonTime } from '../../lib/studio-time';
import { EditProjectDialog } from './edit-project-dialog';
import { SignOffPanel } from './signoff-panel';
import { SupervisorPanel } from './supervisor-panel';
import styles from './projects.module.css';

const notices: Record<string, string> = {
  created: 'Project created.',
  saved: 'Project updated.',
  answered: 'Your answer was saved to the project.',
  applied: 'Reviewed details were added to the project.',
  dismissed: 'Brief review closed.',
  queued: 'Meredith will review the brief.',
  'already-queued': 'This project already has a brief review in progress.',
  'queue-failed': 'The brief review could not be queued. You can try again from the project.',
  'signoff-requested': 'Sign-off marked as requested. The client can now approve on their project link.',
  signed: 'Final sign-off recorded. The project is complete.',
  'signoff-blocked': 'Confirm that all snags are closed and check the current sign-off status.',
  changed: 'The project changed while you were working. Review the latest details and try again.',
  invalid: 'Check the fields, dates and lengths before continuing.',
  failed: 'The project could not be saved.',
  source: 'The source enquiry could not be opened.',
  model: 'Connect the model to run an automated brief review.',
  owner: 'A studio owner can answer these questions.'
};

const whoLabels = { owner: 'Owner only', staff: 'Studio team', client: 'Client', nobody: 'No one' } as const;

export function ProjectNotice({ notice }: { notice?: string }) {
  return notice && Object.hasOwn(notices, notice) ? <p role="status" className="notice">{notices[notice]}</p> : null;
}

type Summary = Pick<Project, 'id' | 'title' | 'project_type' | 'location' | 'current_stage' | 'status'> & { progress?: number };

function projectStateLabel(project: Pick<Project, 'status' | 'current_stage'> & {
  progress?: number; signoff_status?: Project['signoff_status'];
}) {
  if (project.status === 'completed') return 'Completed';
  if (project.status === 'paused') return 'Paused';
  if (project.signoff_status === 'signed') return 'Signed off';
  if (project.signoff_status === 'pending') return 'Sign-off pending';
  return (project.progress ?? 0) >= 60 || project.current_stage >= 4 ? 'Ready to sign' : 'Active';
}

export function ProjectIndex({ rows, preview, unavailable, notice, signals }: {
  rows: Summary[]; preview?: boolean; unavailable?: boolean; notice?: string;
  signals?: Record<string, { blocking: number; overdue: number }>;
}) {
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Studio work</p><h1>Projects<span className="period">.</span></h1><p>Design stages, blockers, decisions and the client link.</p></div>
      {!preview && <div className="project-buttons">
        <Link className="button secondary" href="/projects/decisions">Open decisions</Link>
        <Link className="button" href="/projects/new"><Plus size={16} aria-hidden /> New project</Link>
      </div>}
    </header>
    <ProjectNotice notice={notice} />
    <section className="panel" aria-labelledby="project-list">
      <div className="panel-heading"><h2 id="project-list">Studio projects</h2>{!unavailable && <span className="status">{rows.length} {rows.length === 1 ? 'project' : 'projects'}</span>}</div>
      {unavailable ? <p className="empty" role="alert">Projects are unavailable. Check the Studio Desk database setup.</p>
        : rows.length ? <ul className="enquiry-list">{rows.map((project) => {
          const stage = stages[Math.min(stages.length - 1, Math.max(0, project.current_stage))];
          const signal = signals?.[project.id];
          return <li key={project.id}>
            <Link className="enquiry-row" prefetch={false}
              href={preview ? `/preview?view=projects&project=${project.id}` : `/projects/${project.id}`}>
              <div><small>{project.project_type}</small><strong>{project.title}</strong></div>
              <div><small>Stage {project.current_stage + 1} of {stages.length}{typeof project.progress === 'number' ? ` · ${project.progress}%` : ''}</small><strong>{stage[0]}</strong></div>
              <div><small>Location</small><strong>{project.location || 'To confirm'}</strong></div>
              <div><small>{signal?.blocking ? `${signal.blocking} blocking ${signal.blocking === 1 ? 'decision' : 'decisions'}` : 'Status'}</small>
                <strong>{projectStateLabel(project)}{signal?.overdue ? ` · ${signal.overdue} overdue` : ''}</strong></div>
              <span className="text-link">View project <ArrowRight size={15} aria-hidden /></span>
            </Link>
          </li>;
        })}</ul> : <p className="empty">There are no projects in Studio Desk yet. Create one by hand or start it from an enquiry.</p>}
    </section>
  </>;
}

function Panel({ title, children, id, aside }: {
  title: string; children: React.ReactNode; id?: string; aside?: React.ReactNode;
}) {
  return <section className="panel project-card" id={id}>
    <div className="panel-heading"><h2>{title}</h2>{aside}</div>
    <div className="project-card-body">{children}</div>
  </section>;
}

function Person({ name, subtitle }: { name: string; subtitle: string }) {
  return <li className="project-person"><span className="initial" aria-hidden>{name.trim().slice(0, 1).toUpperCase()}</span>
    <div><strong>{name}</strong><small>{subtitle}</small></div></li>;
}

function StaffPerson({ value }: { value: string }) {
  const split = value.split(/\s+[—–-]\s+/, 2);
  return <Person name={split[0]} subtitle={split[1] || 'Studio team'} />;
}

function StageRail({ project }: { project: Project }) {
  const list = stageOverview(project);
  const index = Math.min(stages.length - 1, Math.max(0, project.current_stage));
  return <div className={styles.stageBlock}>
    <div className={styles.stageHead}>
      <p className="eyebrow">Seven design stages</p>
      <small>{project.status === 'completed' ? 'All stages complete.' : `Current stage: ${stages[index][0]} — ${stages[index][1]}.`}</small>
    </div>
    <ol className={styles.stageRail} aria-label="Design stages">
      {list.map((stage) => <li key={stage.label} className={styles.stageStep} data-state={stage.state}
        aria-current={stage.state === 'current' ? 'step' : undefined} title={`${stage.label}: ${stage.description}`}>
        <span className={styles.stageNum} aria-hidden>{stage.state === 'done' ? <Check size={12} /> : stage.index + 1}</span>
        <span className={styles.stageLabel}>{stage.label}</span>
      </li>)}
    </ol>
    <div className="project-progress">
      <progress max={100} value={project.progress} aria-label="Project progress" />
      <small>{project.progress}% complete</small>
    </div>
  </div>;
}

function AttentionItem({ item, today, preview }: { item: ProjectAttentionItem; today: string; preview?: boolean }) {
  const Icon = item.tone === 'urgent' || item.tone === 'attention' ? CircleAlert : Info;
  const due = item.due ? `${item.due < today ? 'Was due' : 'Needed by'} ${showProjectDate(item.due)}` : null;
  const primary = item.tone === 'urgent' || item.tone === 'attention';
  return <li className={styles.attentionItem} data-tone={item.tone}>
    <span className={styles.attentionIcon} aria-hidden><Icon size={17} /></span>
    <div className={styles.attentionBody}>
      <div className={styles.attentionHead}>
        <h3>{item.title}</h3>
        <span className={styles.whoTag} data-who={item.who}>Waits on: {whoLabels[item.who]}</span>
        {item.ownerOnly && <span className={styles.ownerTag}>Owner only</span>}
        {due && <span className={styles.metaLine}><Clock3 size={12} aria-hidden /> {due}</span>}
      </div>
      <p className={styles.attentionWhy}>{item.why}</p>
      <p className={styles.attentionNext}><strong>Next step:</strong> {item.nextStep}</p>
      {preview
        ? <span className={styles.attentionHint}>{item.action}</span>
        : <Link className={`button ${primary ? '' : 'secondary'} ${styles.attentionAction}`} href={item.href}>
          {item.action} <ArrowRight size={14} aria-hidden />
        </Link>}
    </div>
  </li>;
}

interface LinkedTask { id: string; title: string; status: string; agent: string; due_at: string | null }

const taskStatusLabel: Record<string, string> = {
  queued: 'Queued', running: 'In progress', review: 'Needs review', failed: 'Needs attention', done: 'Complete'
};

export function ProjectOverview({ project, activity, review, notice, owner, model, preview, attention, panel, tasks, tasksUnavailable, signalsUnavailable }: {
  project: Project; activity: ProjectActivity[]; review: ProjectReview | null;
  notice?: string; owner: boolean; model: boolean; preview?: boolean;
  attention?: ProjectAttentionItem[]; panel?: ProjectPanelState | null;
  tasks?: LinkedTask[]; tasksUnavailable?: boolean; signalsUnavailable?: string[];
}) {
  const signed = project.signoff_status === 'signed';
  const today = londonTime().date;
  const items = attention ?? projectAttention({ project, review, owner, today, preview })
    .filter((item) => !preview || item.key !== 'drawings-none');
  const enquiryHref = projectEnquiryHref(project);
  const stateLabel = projectStateLabel(project);
  const facts = [
    ['Location', project.location || 'To confirm'],
    ['Budget', project.budget ? [project.budget, project.budget_label].filter(Boolean).join(' — ') : 'To confirm'],
    ['Started', showProjectDate(project.start_date)],
    ['Target completion', showProjectDate(project.target_date)],
    ['Open snags', project.open_snags === null ? 'Not confirmed' : String(project.open_snags)]
  ];
  const signals = signalsUnavailable?.filter(Boolean) ?? [];

  return <>
    <header className="page-heading project-head">
      <div>
        <Link className="text-link project-return" href={preview ? '/preview?view=projects' : '/projects'}><ArrowLeft size={15} aria-hidden /> Projects</Link>
        <p className="eyebrow">{project.project_type} · {project.status}{project.target_date ? ` · Target ${showProjectDate(project.target_date)}` : ''}</p>
        <h1>{project.title}</h1>
        <p>{[project.location, stages[project.current_stage]?.[0]].filter(Boolean).join(' · ')}</p>
        {!preview && <nav className={styles.linkBar} aria-label="Project links">
          {enquiryHref && <Link href={enquiryHref} prefetch={false}><FileText size={13} aria-hidden /> {project.source_ref ? `Enquiry ${project.source_ref}` : 'Source enquiry'}</Link>}
          <Link href="#linked-work"><CalendarDays size={13} aria-hidden /> Tasks on Today</Link>
          <Link href={`/sourcing?project=${project.id}`} prefetch={false}><PackageSearch size={13} aria-hidden /> Procurement</Link>
          <Link href={`/finance?project=${project.id}`} prefetch={false}><ReceiptText size={13} aria-hidden /> {owner ? 'Finance' : 'Expenses'}</Link>
          <Link href="#client-portal"><FileText size={13} aria-hidden /> Client portal</Link>
          <Link href="/projects#studio-calendar"><CalendarDays size={13} aria-hidden /> Studio calendar</Link>
        </nav>}
      </div>
      {!preview && !signed && <div className="project-buttons">
        <EditProjectDialog project={project} initialPanel={panel ?? null} />
      </div>}
    </header>
    <ProjectNotice notice={notice} />

    <section className={`panel project-card ${styles.statusPanel}`} id="attention" aria-labelledby="attention-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Status</p><h2 id="attention-title">Needs attention</h2></div>
        <div className={styles.statusTop}>
          <span className="status" data-status={signed || project.status === 'completed' ? 'done' : project.status === 'paused' ? undefined : 'review'}>{stateLabel}</span>
          <span className="status">{projectProgressText(project)}</span>
        </div>
      </div>
      <p className={styles.statusSummary}><strong>{projectAttentionLine(items)}</strong><span>{signed ? 'The project is complete and signed off.' : 'Work through this list first. Every action is on the card.'}</span></p>
      <div className={styles.statusBody}>
        {signals.length > 0 && <p className="notice" role="alert">Some project signals could not be loaded: {signals.join(', ')}. The list may be incomplete. Refresh to try again.</p>}
        {items.length
          ? <ul className={styles.attentionList} aria-label="Items needing attention">
            {items.map((item) => <AttentionItem key={item.key} item={item} today={today} preview={preview} />)}
          </ul>
          : signals.length > 0
            ? <p className={styles.calm} role="status"><CircleAlert size={17} aria-hidden /> <span><strong>This list may be incomplete.</strong> Some project signals could not be loaded, so nothing is marked clear. Refresh to try again.</span></p>
            : <p className={styles.calm}><Check size={17} aria-hidden /> <span><strong>Nothing is blocked right now.</strong> Decisions are recorded, facts are confirmed and sign-off has no blocker. Continue the current stage.</span></p>}
        <StageRail project={project} />
      </div>
    </section>

    <div className="project-overview">
      <div className="project-column">
        <Panel title="About this project" aside={<span className="status">{project.project_type}</span>}>
          <p className="prose">{project.description || 'The project description is awaiting confirmation.'}</p>
          {project.rooms.length > 0 && <ul className="room-list" aria-label="Rooms in scope">
            {project.rooms.map((room, index) => <li className="status" key={`${room}-${index}`}>{room}</li>)}
          </ul>}
        </Panel>
        <Panel title="Key facts"><dl className="project-facts">{facts.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl></Panel>
        <SupervisorPanel project={project} review={review} model={model} owner={owner} preview={preview} initialPanel={panel ?? null} />
      </div>
      <div className="project-column">
        <Panel title="Team"><ul className="project-people">
          {project.client_name && <Person name={project.client_name} subtitle={project.client_company || 'Client'} />}
          {project.team.map((person, index) => <StaffPerson value={person} key={`${person}-${index}`} />)}
          {!project.client_name && !project.team.length && <li className="muted">Team details are awaiting confirmation.</li>}
        </ul></Panel>
        <SignOffPanel project={project} owner={owner} preview={preview} initialPanel={panel ?? null} />
        <Panel title="Linked work" id="linked-work" aside={<Link className="text-link" href={preview ? '/preview' : '/?filter=queue#work-queue'}>Today queue</Link>}>
          {tasksUnavailable ? <p className="muted" role="status">Linked tasks could not be loaded. Refresh the page and try again.</p>
            : tasks === undefined ? <p className="muted">Open the project in Studio Desk to see its linked tasks.</p>
              : tasks.length ? <ul className={styles.linkedList} aria-label="Open tasks linked to this project">
                {tasks.map((task) => <li key={task.id}>
                  <Link href={preview ? '/preview' : `/?task=${task.id}#review`}>{task.title}</Link>
                  <small>{taskStatusLabel[task.status] ?? task.status} · {team[task.agent as keyof typeof team]?.name ?? task.agent}{task.due_at ? ` · Review by ${ukDate.format(new Date(task.due_at))}` : ''}</small>
                </li>)}
              </ul> : <p className={styles.emptyText}>No open studio tasks are linked to this project yet.</p>}
          {!preview && <div className={styles.cardActions}>
            <Link className="button secondary" href={projectNewTaskHref(project)}><Plus size={14} aria-hidden /> Start a task on Today</Link>
          </div>}
        </Panel>
        <Panel title="Recent activity">
          {activity.length ? <ul className="project-activity">{activity.map((event) => <li key={event.id}>
            <strong>{event.actor}</strong><span>{event.text}</span>
            <time dateTime={event.created_at}>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' }).format(new Date(event.created_at))}</time>
          </li>)}</ul> : <p className="muted">No activity yet.</p>}
        </Panel>
      </div>
    </div>
  </>;
}
