import Link from 'next/link';
import type { ReactNode } from 'react';
import { SectionTabs } from '../daybook/SectionTabs';
import { enquiryIntakeFingerprint } from '../../lib/studio-operations';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, CircleAlert, Clock3, Compass, DraftingCompass, FileText, Hammer,
  Image as ImageIcon, Info, KeyRound, PackageSearch, Pencil, Plus, ReceiptText
} from 'lucide-react';
import {
  projectAttention, projectAttentionLine, projectEnquiryHref, projectNewTaskHref, projectProgressText,
  projectTypeFromEnquiry, projectTypes, showProjectDate, stages,
  type Project, type ProjectActivity, type ProjectAttentionItem, type ProjectPanelState, type ProjectReview
} from '../../lib/project';
import { workflowForProjectType, workflowKeys, workflowLabels, workflowTemplate } from '../../lib/project-workflow';
import { projectImageSrc } from '../../lib/project-image';
import type { Enquiry } from '../../lib/studio';
import type { TaskProjectPrefill } from '../../lib/task-project-facts';
import { team, ukDate } from '../../lib/studio';
import { londonTime } from '../../lib/studio-time';
import { EditProjectDialog } from './edit-project-dialog';
import { SignOffPanel } from './signoff-panel';
import { SupervisorPanel } from './supervisor-panel';
import { ProjectCarousel, type ProjectCardItem } from './project-carousel';
import { ProjectPhotoInput } from './project-photo-input';
import { createProject, saveProjectImage } from './actions';
import styles from './projects.module.css';

const icons = [Compass, Pencil, DraftingCompass, ImageIcon, Check, Hammer, KeyRound];
const notices: Record<string, string> = {
  created: 'Project created.',
  saved: 'Project updated.',
  'photo-saved': 'Project photo updated.',
  'photo-removed': 'Project photo removed.',
  'photo-invalid': 'Choose a JPG, PNG or WebP image up to 8 MB.',
  'photo-failed': 'The project photo could not be saved. Try again.',
  answered: 'Your answer was saved to the project.',
  applied: 'Reviewed details were added to the project.',
  dismissed: 'Brief review closed.',
  queued: 'Holly Daze will review the brief.',
  'already-queued': 'This project already has a brief review in progress.',
  'queue-failed': 'The brief review could not be queued. You can try again from the project.',
  'signoff-requested': 'Sign-off marked as requested.',
  signed: 'Final sign-off recorded.',
  'document-issued': 'Document filed and queued. The client email carries the stored PDF.',
  'signoff-blocked': 'Confirm that all snags are closed and check the current sign-off status.',
  changed: 'The project changed while you were working. Review the latest details and try again.',
  invalid: 'Check the fields, dates and lengths before continuing.',
  failed: 'The project could not be saved.',
  source: 'The source enquiry could not be opened.',
  'task-missing': 'The task could not be opened, so the form is not filled from its facts.',
  'intake-held': 'The verified intake could not be saved. Check for an existing project before retrying.',
  'intake-existing': 'A project already exists for this enquiry. The existing project was opened without creating a duplicate.',
  model: 'Connect the model to run an automated brief review.',
  owner: 'A studio owner can answer these questions.'
};

const alertNotices = new Set([
  'photo-invalid', 'photo-failed', 'queue-failed', 'signoff-blocked', 'changed', 'invalid', 'failed',
  'source', 'task-missing', 'intake-held', 'model', 'owner'
]);

export function ProjectNotice({ notice }: { notice?: string }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  return <p role={alertNotices.has(notice) ? 'alert' : 'status'} className="notice">{notices[notice]}</p>;
}

const whoLabels = { owner: 'Owner only', staff: 'Studio team', client: 'Client', nobody: 'No one' } as const;

type Summary = Pick<Project, 'id' | 'title' | 'project_type' | 'workflow_key' | 'location' | 'current_stage' | 'status'
  | 'progress' | 'client_name' | 'renders_url' | 'cover_image_path'>;

function projectStateLabel(project: Pick<Project, 'status' | 'current_stage'> & {
  progress?: number; signoff_status?: Project['signoff_status'];
}) {
  if (project.status === 'completed') return 'Completed';
  if (project.status === 'paused') return 'Paused';
  if (project.signoff_status === 'signed') return 'Signed off';
  if (project.signoff_status === 'pending') return 'Sign-off pending';
  return (project.progress ?? 0) >= 60 || project.current_stage >= 4 ? 'Ready to sign' : 'Active';
}

const emptyProjects = <section className="panel project-carousel-panel" aria-labelledby="project-list">
  <div className="panel-heading"><h2 id="project-list">Studio projects</h2></div>
  <p className="empty">There are no projects in Studio Desk yet.</p>
</section>;

export function ProjectIndex({ rows, preview, unavailable, notice, owner = true, signals }: {
  rows: Summary[]; preview?: boolean; unavailable?: boolean; notice?: string; owner?: boolean;
  signals?: Record<string, { blocking: number; overdue: number }>;
}) {
  const cards: ProjectCardItem[] = rows.map((project) => ({
    id: project.id,
    title: project.title,
    projectType: project.project_type,
    location: project.location,
    stage: workflowTemplate(workflowForProjectType(project.project_type, project.workflow_key)).stages[project.current_stage]?.title ?? 'In progress',
    status: project.status,
    progress: project.progress ?? 0,
    clientName: project.client_name,
    imageUrl: projectImageSrc(project)
  }));
  const signalCount = signals
    ? rows.filter((project) => (signals[project.id]?.blocking ?? 0) + (signals[project.id]?.overdue ?? 0) > 0).length
    : 0;
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Studio work</p><h1>Projects<span className="period" aria-hidden="true" /></h1><p>Design stages, project details and decisions.</p></div>
      {!preview && <div className="project-buttons">
        <Link className="button secondary" href="/projects/decisions">Open decisions</Link>
        <Link className="button" href="/projects/new"><Plus size={16} aria-hidden /> New project</Link>
      </div>}
    </header>
    {!preview && <SectionTabs section="projects" active="all" owner={owner} />}
    <ProjectNotice notice={notice} />
    {!unavailable && signals && signalCount > 0 && <p className="notice" role="status">
      {signalCount} {signalCount === 1 ? 'project has' : 'projects have'} blocking or overdue decisions. Open a project to see what needs attention.
    </p>}
    {unavailable
      ? <section className="panel project-carousel-panel" aria-labelledby="project-list">
        <div className="panel-heading"><h2 id="project-list">Studio projects</h2></div>
        <p className="empty" role="alert">Projects are unavailable. Check the Studio Desk database setup.</p>
      </section>
      : cards.length ? <ProjectCarousel items={cards} preview={preview} />
      : emptyProjects}
  </>;
}

function initialTitle(enquiry?: Enquiry | null) {
  if (!enquiry) return '';
  const name = (enquiry.contact_name ?? '').trim();
  const type = (enquiry.enquiry_type ?? 'Project').trim();
  return `${name ? `${name} — ` : ''}${type}`.slice(0, 160);
}

export function NewProjectForm({ enquiry, model, notice, task }: {
  enquiry?: Enquiry | null; model: boolean; notice?: string;
  task?: { id: string; title: string; prefill: TaskProjectPrefill } | null;
}) {
  const fromTask = task ?? null;
  const initialType = fromTask?.prefill.project_type || projectTypeFromEnquiry(enquiry?.enquiry_type);
  const typeNeedsSelection = Boolean(enquiry && !fromTask && !initialType);
  const initialWorkflow = workflowForProjectType(initialType || null, null);
  const received = enquiry?.received_at
    ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Europe/London' }).format(new Date(enquiry.received_at))
    : null;
  return <>
    <header className="page-heading"><div>
      <Link className="text-link project-return" href="/projects"><ArrowLeft size={15} aria-hidden /> Projects</Link>
      <h1>New project<span className="period" aria-hidden="true" /></h1>
      <p>{fromTask ? `From the task “${fromTask.title}” and the answers John confirmed. Check the details before you create the project.`
        : enquiry ? `From enquiry ${enquiry.reference}. Review the brief before creating the project.`
          : 'Start with a project title, type and the brief you want Holly Daze to review.'}</p>
    </div></header>
    <ProjectNotice notice={notice} />
    {enquiry && !fromTask && <section className="panel" aria-labelledby="source-enquiry-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Source enquiry</p><h2 id="source-enquiry-title">{enquiry.reference}</h2></div>
        <span className="status">{enquiry.enquiry_type || 'Website enquiry'}</span>
      </div>
      <div className="project-card-body" style={{ display: 'grid', gap: 10 }}>
        <p className="prose"><strong>{enquiry.contact_name || 'Website enquiry'}</strong>{enquiry.company ? ` · ${enquiry.company}` : ''}{received ? ` · Received ${received}` : ''}</p>
        <p className="muted" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
          {enquiry.email && <span>{enquiry.email}</span>}
          {enquiry.phone && <span>{enquiry.phone}</span>}
        </p>
        {enquiry.brief && <blockquote className="prose" style={{ margin: 0, paddingLeft: 12, borderLeft: '2px solid var(--stone)' }}>{enquiry.brief}</blockquote>}
        <p className="muted">The enquiry stays the source of the original brief. <Link className="text-link" href={`/enquiries?enquiry=${encodeURIComponent(enquiry.id)}`}>Open the enquiry <ArrowRight size={12} aria-hidden /></Link></p>
      </div>
    </section>}
    <section className="panel work-form">
      <div className="panel-heading"><h2>Project brief</h2></div>
      <form className="stack" action={createProject}>
        {fromTask && <input type="hidden" name="task" value={fromTask.id} />}
        {fromTask && <section className="stack" aria-label="Confirmed facts from the task">
          <div className="review-message-head">
            <p className="eyebrow">Confirmed facts from John</p>
            <Link className="text-link" href={`/work?task=${fromTask.id}#review`}>Open the task</Link>
          </div>
          {fromTask.prefill.facts.length
            ? <dl className="proposal-list">{fromTask.prefill.facts.map((fact, index) => <div key={index}>
              <dt>{fact.label}</dt><dd>{fact.value}</dd>
            </div>)}</dl>
            : <p className="muted">This task has no confirmed answers yet.</p>}
        </section>}
        {enquiry && !fromTask && <>
          <input type="hidden" name="enquiry" value={enquiry.id} />
          <input type="hidden" name="source_fingerprint" value={enquiryIntakeFingerprint(enquiry)} />
          <label className="checkbox"><input name="confirm_source" type="checkbox" required value="yes" /> I checked the source enquiry reference and brief.</label>
        </>}
        <label>Project title<input name="title" required maxLength={160} defaultValue={fromTask?.prefill.title ?? initialTitle(enquiry)} /></label>
        <div className="form-grid">
          <div>
            <label>Project type<select name="project_type" required defaultValue={initialType}
              aria-describedby={typeNeedsSelection ? 'project-type-source-hint' : undefined}>
              <option value="" disabled>Choose a project type</option>
              {projectTypes.map((type) => <option key={type}>{type}</option>)}
            </select></label>
            {typeNeedsSelection && <p className="muted" id="project-type-source-hint">The enquiry does not specify one project type. Choose the correct type before saving.</p>}
          </div>
          <div>
            <label>Workflow<select name="workflow_key" defaultValue={initialWorkflow}>
              {workflowKeys.map((key) => <option key={key} value={key}>{workflowLabels[key]}</option>)}
            </select></label>
            <p className="muted">The workflow sets the stages, milestones and billing groups for this project.</p>
          </div>
          <label>Client<input name="client_name" maxLength={160} defaultValue={fromTask ? fromTask.prefill.client_name : enquiry?.contact_name ?? ''} /></label>
          <label>Client company<input name="client_company" maxLength={160} defaultValue={fromTask ? fromTask.prefill.client_company : enquiry?.company ?? ''} /></label>
          <label>Location<input name="location" maxLength={200} defaultValue={fromTask?.prefill.location ?? ''} placeholder="Town, postcode or full address" /></label>
        </div>
        <label>About the project<textarea name="description" maxLength={2000} rows={3} defaultValue={fromTask?.prefill.description ?? ''} /></label>
        <label>Brief<textarea name="source_brief" maxLength={8000} rows={7} defaultValue={fromTask ? fromTask.prefill.source_brief : enquiry?.brief?.slice(0, 8000) ?? ''} /></label>
        <label className="checkbox"><input type="checkbox" name="pm_addon" value="yes" /> Add the project management add-on stage collection</label>
        <ProjectPhotoInput label="Project photo (optional)" />
        <p className="muted">JPG, PNG or WebP, up to 8 MB. Crop it to 16:10 to fit project cards, Today and the project page. You can also add or change this photo later.</p>
        {model && <label className="checkbox"><input type="checkbox" name="ask_supervisor" value="yes" defaultChecked /> Ask Holly Daze to review this brief</label>}
        <button className="button">{fromTask ? 'Create project record' : 'Create project'}</button>
      </form>
    </section>
  </>;
}

function HiddenProject({ project }: { project: Project }) {
  return <><input type="hidden" name="project" value={project.id} /><input type="hidden" name="version" value={project.version} /></>;
}

function Panel({ title, children, id, aside }: {
  title: string; children: React.ReactNode; id?: string; aside?: React.ReactNode;
}) {
  return <section className="panel project-card" id={id}>
    <div className="panel-heading"><h2>{title}</h2>{aside}</div>
    <div className="project-card-body">{children}</div>
  </section>;
}

function StagePipeline({ project, recordedOnly }: { project: Project; recordedOnly?: boolean }) {
  const template = workflowTemplate(workflowForProjectType(project.project_type, project.workflow_key));
  return <ol className="stage-pipeline" aria-label={recordedOnly ? 'Design stages with the recorded stage marked' : 'Design stages'}>
    {template.stages.map((entry, index) => {
      const state = recordedOnly
        ? (project.current_stage === index ? 'current' : 'unrecorded')
        : project.status === 'completed' || index < project.current_stage ? 'done' : index === project.current_stage ? 'current' : 'future';
      const Icon = icons[index % icons.length];
      const stage = <><span className="stage-dot"><Icon aria-hidden size={16} /></span><span>{entry.title}</span></>;
      return <li key={entry.key} data-stage={state} aria-current={state === 'current' ? 'step' : undefined} title={entry.summary}>
        {entry.key.includes('concept') && project.renders_url
          ? <a href={project.renders_url} target="_blank" rel="noreferrer" aria-label="Open 3D renders">{stage}</a>
          : stage}
      </li>;
    })}
  </ol>;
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
  const template = workflowTemplate(workflowForProjectType(project.project_type, project.workflow_key));
  const index = Math.min(Math.max(0, project.current_stage), template.stages.length - 1);
  const current = template.stages[index];
  const list = template.stages.map((stage, position) => ({
    key: stage.key, label: stage.title, description: stage.summary,
    state: project.status === 'completed' || position < project.current_stage ? 'done' : position === project.current_stage ? 'current' : 'future'
  }));
  const fixed = stages.length === template.stages.length
    ? stages.map(([label, description], position) => list[position] ? { ...list[position], label, description } : list[position])
    : list;
  return <div className={styles.stageBlock}>
    <div className={styles.stageHead}>
      <p className="eyebrow">{template.stages.length} design {template.stages.length === 1 ? 'stage' : 'stages'}</p>
      <small>{project.status === 'completed' ? 'All stages complete.' : `Current stage: ${current?.title ?? 'Recorded stage'}${current?.summary ? ` — ${current.summary}` : ''}.`}</small>
    </div>
    <ol className={styles.stageRail} aria-label="Design stages">
      {fixed.map((stage, position) => <li key={stage.key} className={styles.stageStep} data-state={stage.state}
        aria-current={stage.state === 'current' ? 'step' : undefined} title={`${stage.label}: ${stage.description}`}>
        <span className={styles.stageNum} aria-hidden>{stage.state === 'done' ? <Check size={12} /> : position + 1}</span>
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

export function ProjectOverview({ project, activity, review, notice, owner, model, preview, attention, panel, tasks, tasksUnavailable, signalsUnavailable, statusPanel }: {
  project: Project; activity: ProjectActivity[]; review: ProjectReview | null;
  notice?: string; owner: boolean; model: boolean; preview?: boolean;
  attention?: ProjectAttentionItem[]; panel?: ProjectPanelState | null;
  tasks?: LinkedTask[]; tasksUnavailable?: boolean; signalsUnavailable?: string[];
  statusPanel?: ReactNode;
}) {
  const signed = project.signoff_status === 'signed';
  const today = londonTime().date;
  const items = attention ?? projectAttention({ project, review, owner, today, preview })
    .filter((item) => !preview || item.key !== 'drawings-none');
  const enquiryHref = projectEnquiryHref(project);
  const stateLabel = projectStateLabel(project);
  const photo = projectImageSrc(project);
  const template = workflowTemplate(workflowForProjectType(project.project_type, project.workflow_key));
  const stageLabel = template.stages[project.current_stage]?.title ?? stages[Math.min(stages.length - 1, Math.max(0, project.current_stage))]?.[0];
  const facts = [
    ['Location', project.location || 'To confirm'],
    ['Budget', project.budget ? [project.budget, project.budget_label].filter(Boolean).join(' — ') : 'To confirm'],
    ['Started', showProjectDate(project.start_date)],
    ['Target completion', showProjectDate(project.target_date)],
    ['Open snags', project.open_snags === null ? 'Not confirmed' : String(project.open_snags)]
  ];
  const missingSignals = signalsUnavailable?.filter(Boolean) ?? [];

  return <>
    <header className="page-heading project-head">
      <div>
        <Link className="text-link project-return" href={preview ? '/preview?view=projects' : '/projects'}><ArrowLeft size={15} aria-hidden /> Projects</Link>
        <p className="eyebrow">{project.project_type} · {project.status}{project.target_date ? ` · Target ${showProjectDate(project.target_date)}` : ''}</p>
        <h1>{project.title}<span className="period" aria-hidden="true" /></h1>
        <p>{[project.location, stageLabel].filter(Boolean).join(' · ')}</p>
        {!preview && <nav className={styles.linkBar} aria-label="Project links">
          {enquiryHref && <Link href={enquiryHref} prefetch={false}><FileText size={13} aria-hidden /> {project.source_ref ? `Enquiry ${project.source_ref}` : 'Source enquiry'}</Link>}
          <Link href="#linked-work"><CalendarDays size={13} aria-hidden /> Tasks on Today</Link>
          <Link href={`/sourcing?project=${project.id}`} prefetch={false}><PackageSearch size={13} aria-hidden /> Procurement</Link>
          <Link href={`/finance?project=${project.id}`} prefetch={false}><ReceiptText size={13} aria-hidden /> {owner ? 'Finance' : 'Expenses'}</Link>
          <Link href="#client-portal"><FileText size={13} aria-hidden /> Client portal</Link>
          <Link href="/projects#studio-calendar"><CalendarDays size={13} aria-hidden /> Studio calendar</Link>
        </nav>}
      </div>
      {!preview && <div className="project-buttons">
        <Link className="button secondary" href={`/projects/${project.id}/operations`}>Survey and operations</Link>
        {!signed && <EditProjectDialog project={project} initialPanel={panel ?? null} />}
      </div>}
    </header>
    <ProjectNotice notice={notice} />
    {photo && <figure className="project-photo">
      <img src={photo} alt={`${project.title} project photo`} />
      <figcaption><a href={photo} target="_blank" rel="noreferrer">View full size <ArrowUpRight size={14} aria-hidden="true" /></a></figcaption>
    </figure>}
    {statusPanel}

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
        {missingSignals.length > 0 && <p className="notice" role="alert">Some project signals could not be loaded: {missingSignals.join(', ')}. The list may be incomplete. Refresh to try again.</p>}
        {items.length
          ? <ul className={styles.attentionList} aria-label="Items needing attention">
            {items.map((item) => <AttentionItem key={item.key} item={item} today={today} preview={preview} />)}
          </ul>
          : missingSignals.length > 0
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
          <StagePipeline project={project} recordedOnly={Boolean(statusPanel)} />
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
    {!preview && !signed && <details className="panel project-edit" id="edit-project"
      open={notice === 'invalid' || notice === 'changed' || Boolean(notice?.startsWith('photo-')) || undefined}>
      <summary>Edit project details</summary>
      <div className="project-photo-edit">
        <div>
          <h3>Project photo</h3>
          <p className="muted">Shown on Today, in the project picker and at the top of this page. Crop it to 16:10 (1600 × 1000 pixels). JPG, PNG or WebP, up to 8 MB.</p>
        </div>
        {photo && <figure className="project-photo-preview"><img src={photo} alt={`${project.title} current photo`} /></figure>}
        <div className="project-photo-actions">
          <form action={saveProjectImage} className="project-photo-upload">
            <HiddenProject project={project} />
            <input type="hidden" name="intent" value="upload" />
            <ProjectPhotoInput label="Choose a photo" required />
            <button className="button">{photo ? 'Replace photo' : 'Upload photo'}</button>
          </form>
          {project.cover_image_path && <form action={saveProjectImage}>
            <HiddenProject project={project} />
            <input type="hidden" name="intent" value="remove" />
            <button className="button secondary">Remove photo</button>
          </form>}
        </div>
        <p className="muted">Use <strong>Edit project</strong> at the top of the page to change the title, stage, progress, facts or project details. Leave the open snag count blank if it is not confirmed.</p>
      </div>
    </details>}
  </>;
}

