import Link from 'next/link';
import type { ReactNode } from 'react';
import { SectionTabs } from '../daybook/SectionTabs';
import { enquiryIntakeFingerprint } from '../../lib/studio-operations';
import { ArrowLeft, ArrowUpRight, Check, CircleAlert, ClipboardList, Compass, DraftingCompass, Hammer, Image as ImageIcon, KeyRound, MessageSquare, Pencil, Plus } from 'lucide-react';
import {
  fields, isDateField, isListField, projectQuestions, projectStatus, projectTypeFromEnquiry, projectTypes, showProjectDate,
  type Field, type Project, type ProjectActivity, type ProjectReview
} from '../../lib/project';
import { workflowForProjectType, workflowKeys, workflowLabels, workflowTemplate } from '../../lib/project-workflow';
import type { Enquiry } from '../../lib/studio';
import type { TaskProjectPrefill } from '../../lib/task-project-facts';
import { projectImageSrc } from '../../lib/project-image';
import { recordedStageMarker } from './project-context-data';
import { ProjectCarousel, type ProjectCardItem } from './project-carousel';
import { ProjectPhotoInput } from './project-photo-input';
import { answerProjectQuestion, createProject, projectSignoff, queueProjectReview, reviewProjectDraft, saveProject, saveProjectImage } from './actions';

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
  'source': 'The source enquiry could not be opened.',
  'task-missing': 'The task could not be opened, so the form is not filled from its facts.',
  'source-changed': 'Review and confirm the current enquiry details before creating the project. The source may have changed.',
  'intake-held': 'The verified intake could not be saved. Check for an existing project before retrying.',
  'intake-existing': 'A project already exists for this enquiry. The existing project was opened without creating a duplicate.',
  model: 'Connect the model to run an automated brief review.',
  owner: 'A studio owner can answer these questions.'
};

const alertNotices = new Set([
  'photo-invalid', 'photo-failed', 'queue-failed', 'signoff-blocked', 'changed', 'invalid', 'failed',
  'source', 'task-missing', 'source-changed', 'intake-held', 'model', 'owner'
]);

export function ProjectNotice({ notice }: { notice?: string }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  return <p role={alertNotices.has(notice) ? 'alert' : 'status'} className="notice">{notices[notice]}</p>;
}

type Summary = Pick<Project, 'id' | 'title' | 'project_type' | 'workflow_key' | 'location' | 'current_stage' | 'status'
  | 'progress' | 'client_name' | 'renders_url' | 'cover_image_path'>;

const emptyProjects = <section className="panel project-carousel-panel" aria-labelledby="project-list">
  <div className="panel-heading"><h2 id="project-list">Studio projects</h2></div>
  <p className="empty">There are no projects in Studio Desk yet.</p>
</section>;

export function ProjectIndex({ rows, preview, unavailable, notice, owner = true }: {
  rows: Summary[]; preview?: boolean; unavailable?: boolean; notice?: string; owner?: boolean;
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
    {unavailable
      ? <section className="panel project-carousel-panel" aria-labelledby="project-list">
        <div className="panel-heading"><h2 id="project-list">Studio projects</h2></div>
        <p className="empty" role="alert">Projects are unavailable. Check the Studio Desk database setup.</p>
      </section>
      : cards.length ? <ProjectCarousel items={cards} preview={preview} />
      : emptyProjects}
  </>;
}

export function NewProjectForm({ enquiry, model, notice, task }: {
  enquiry?: Enquiry | null; model: boolean; notice?: string;
  task?: { id: string; title: string; prefill: TaskProjectPrefill } | null;
}) {
  const fromTask = task ?? null;
  const initialType = fromTask?.prefill.project_type || projectTypeFromEnquiry(enquiry?.enquiry_type);
  const typeNeedsSelection = Boolean(enquiry && !fromTask && !initialType);
  const initialWorkflow = workflowForProjectType(initialType || null, null);
  return <>
    <header className="page-heading"><div>
      <Link className="text-link project-return" href="/projects"><ArrowLeft size={15} aria-hidden /> Projects</Link>
      <h1>New project<span className="period" aria-hidden="true" /></h1>
      <p>{fromTask ? `From the task “${fromTask.title}” and the answers John confirmed. Check the details before you create the project.`
        : enquiry ? `From enquiry ${enquiry.reference}. Review the brief before creating the project.`
          : 'Start with a project title, type and the brief you want Holly Daze to review.'}</p>
    </div></header>
    <ProjectNotice notice={notice} />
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
        <label>Project title<input name="title" required maxLength={160} defaultValue={fromTask?.prefill.title ?? ''} /></label>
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
      const state = recordedOnly ? recordedStageMarker(project.current_stage, index)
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

function SignOff({ project, owner, preview }: { project: Project; owner: boolean; preview?: boolean }) {
  const label = projectStatus(project);
  const signed = project.signoff_status === 'signed';
  const clean = project.open_snags === 0;
  const message = project.signoff_note || (signed ? 'Final approval has been recorded.'
    : project.signoff_status === 'pending' ? 'Awaiting final client approval before handover.'
    : label === 'Ready to sign' ? 'Confirm the client’s approval before recording sign-off.'
    : 'Record updates to the design stages as the project progresses.');
  return <Panel title="Final sign-off" id="sign-off" aside={<span className="status" data-status={signed ? 'done' : 'review'}>{label}</span>}>
    <p>{message}</p>
    {signed && project.completed_on && <p className="muted">Completed on {showProjectDate(project.completed_on)}.</p>}
    {!signed && !clean && <p className="project-warning"><CircleAlert aria-hidden size={16} />{project.open_snags === null ? 'Confirm the open snag count before requesting sign-off.' :
      `${project.open_snags} open ${project.open_snags === 1 ? 'snag' : 'snags'}. Resolve them before sign-off.`}</p>}
    {!preview && !signed && clean && (project.signoff_status === 'pending' && owner
      ? <form className="stack project-action" action={projectSignoff}>
        <HiddenProject project={project} /><input type="hidden" name="action" value="record" />
        <label>Client approval evidence<textarea name="note" required maxLength={800} rows={2} placeholder="For example, approval email date and reference" /></label>
        <button className="button">Record sign-off</button>
      </form>
      : !project.signoff_status && label === 'Ready to sign' && <form className="project-action" action={projectSignoff}>
        <HiddenProject project={project} /><input type="hidden" name="action" value="request" />
        <button className="button secondary">Mark sign-off requested</button>
      </form>)}
  </Panel>;
}

function FactInput({ field, name, initial, required }: { field: Field; name: string; initial?: string | string[] | null; required?: boolean }) {
  const text = Array.isArray(initial) ? initial.join('\n') : initial ?? '';
  if (isListField(field) || field === 'description') return <textarea name={name} rows={isListField(field) ? 3 : 4}
    defaultValue={text} maxLength={isListField(field) ? 3800 : fields[field].max} required={required}
    placeholder={field === 'team' ? 'One person per line, e.g. John Neal — Design Director' : field === 'rooms' ? 'One room per line' : undefined} />;
  return <input name={name} type={isDateField(field) ? 'date' : 'text'} defaultValue={text} maxLength={fields[field].max} required={required} />;
}

function EditProject({ project, open }: { project: Project; open: boolean }) {
  const currentPhoto = projectImageSrc(project);
  return <details className="panel project-edit" id="edit-project" open={open || undefined}>
    <summary>Edit project details</summary>
    <div className="project-photo-edit">
      <div>
        <h3>Project photo</h3>
        <p className="muted">Shown on Today, in the project picker and at the top of this page. Crop it to 16:10 (1600 × 1000 pixels). JPG, PNG or WebP, up to 8 MB.</p>
      </div>
      {currentPhoto && <figure className="project-photo-preview"><img src={currentPhoto} alt={`${project.title} current photo`} /></figure>}
      <div className="project-photo-actions">
        <form action={saveProjectImage} className="project-photo-upload">
          <HiddenProject project={project} />
          <input type="hidden" name="intent" value="upload" />
          <ProjectPhotoInput label="Choose a photo" required />
          <button className="button">{currentPhoto ? 'Replace photo' : 'Upload photo'}</button>
        </form>
        {project.cover_image_path && <form action={saveProjectImage}>
          <HiddenProject project={project} />
          <input type="hidden" name="intent" value="remove" />
          <button className="button secondary">Remove photo</button>
        </form>}
      </div>
    </div>
    <form action={saveProject} className="stack">
      <HiddenProject project={project} />
      <div className="form-grid">
        <label>Title<input name="title" defaultValue={project.title} maxLength={160} required /></label>
        <label>Project type<select defaultValue={project.project_type} name="project_type">{projectTypes.map((type) => <option key={type}>{type}</option>)}</select></label>
        <label>Status<select name="status" defaultValue={project.status}><option value="active">Active</option><option value="paused">Paused</option></select></label>
        <input type="hidden" name="current_stage" value={project.current_stage} />
        <label>Progress (%)<input name="progress" type="number" min={0} max={100} defaultValue={project.progress} required /></label>
        <label>Open snags<input name="open_snags" type="number" min={0} max={10000} defaultValue={project.open_snags ?? ''} /></label>
        {(Object.keys(fields) as Field[]).filter((field) => field !== 'description').map((field) =>
          <label key={field}>{fields[field].label}<FactInput field={field} name={field} initial={project[field]} /></label>)}
      </div>
      <p className="muted">Stages follow the project workflow. Open “Workflow, contracts and billing” to view stages, milestones and automatic bills.</p>
      <label>About the project<FactInput field="description" name="description" initial={project.description} /></label>
      <label>Original brief<textarea name="source_brief" rows={5} maxLength={8000} defaultValue={project.source_brief ?? ''} /></label>
      <label>3D renders link<input name="renders_url" type="url" maxLength={2048} defaultValue={project.renders_url ?? ''} /></label>
      <button className="button">Save project</button>
    </form>
  </details>;
}

function Supervisor({ project, review, model, owner, preview }: {
  project: Project; review: ProjectReview | null; model: boolean; owner: boolean; preview?: boolean;
}) {
  const current = review?.project_version === project.version;
  const proposal = current ? review?.project_proposal : null;
  const suggestions = Object.entries(proposal ?? {});
  const prompts = projectQuestions(project, proposal);
  const isSigned = project.signoff_status === 'signed';
  const canQueue = Boolean(project.source_brief && model && !isSigned && (!review || review.status === 'failed'));
  return <Panel title="Project Supervisor" id="supervisor" aside={<span className="status">Holly Daze</span>}>
    {project.source_ref && <p className="muted">Enquiry {project.source_ref}</p>}
    {review?.status === 'queued' || review?.status === 'running' ? <p>Holly Daze is reviewing the brief.</p> : null}
    {review?.status === 'failed' && <p className="project-warning">The brief review failed. You can queue it again.</p>}
    {review?.status === 'review' && <>
      <h3>Details found in the brief</h3>
      {current ? suggestions.length ? <dl className="proposal-list">
        {suggestions.map(([key, item]) => <div key={key}>
          <dt>{fields[key as Field].label}</dt>
          <dd>{Array.isArray(item.value) ? item.value.join(', ') : item.value}<blockquote>{item.evidence}</blockquote></dd>
        </div>)}
      </dl> : <p>The brief did not establish additional details.</p>
      : <p>The project changed after this review. Close the draft and queue a fresh review.</p>}
      {!preview && <form className="project-action project-buttons" action={reviewProjectDraft}>
        <HiddenProject project={project} /><input type="hidden" name="review" value={review.id} />
        {!isSigned && suggestions.length > 0 && <button className="button" name="decision" value="apply">Apply reviewed details</button>}
        <button className="button secondary" name="decision" value="dismiss">Close draft</button>
      </form>}
    </>}
    {!preview && canQueue && <form className="project-action" action={queueProjectReview}>
      <HiddenProject project={project} /><button className="button secondary"><ClipboardList size={15} aria-hidden /> Review brief</button>
    </form>}
    {!isSigned && <div className="project-prompts">
      <h3><MessageSquare size={17} aria-hidden /> Questions for John</h3>
      {prompts.length ? prompts.map((field) => (
        <details key={field}>
          <summary>{fields[field].prompt}</summary>
          {owner && !preview ? <form action={answerProjectQuestion} className="stack">
            <HiddenProject project={project} /><input type="hidden" name="field" value={field} />
            <label>{fields[field].label}<FactInput field={field} name="answer" required /></label>
            <button className="button secondary">Send answer</button>
          </form> : <p className="muted">Awaiting John’s answer.</p>}
        </details>
      )) : <p className="muted">The overview details are accounted for.</p>}
    </div>}
    {project.source_brief && <details className="project-source"><summary>Read original brief</summary><p className="prose">{project.source_brief}</p></details>}
  </Panel>;
}

export function ProjectOverview({ project, activity, review, notice, owner, model, preview, statusPanel }: {
  project: Project; activity: ProjectActivity[]; review: ProjectReview | null;
  notice?: string; owner: boolean; model: boolean; preview?: boolean; statusPanel?: ReactNode;
}) {
  const signed = project.signoff_status === 'signed';
  const photo = projectImageSrc(project);
  const stageLabel = workflowTemplate(workflowForProjectType(project.project_type, project.workflow_key)).stages[project.current_stage]?.title;
  const facts = [
    ['Location', project.location || 'To confirm'],
    ['Budget', project.budget ? [project.budget, project.budget_label].filter(Boolean).join(' — ') : 'To confirm'],
    ['Started', showProjectDate(project.start_date)],
    ['Target completion', showProjectDate(project.target_date)]
  ];
  return <>
    <header className="page-heading project-head"><div>
      <Link className="text-link project-return" href={preview ? '/preview?view=projects' : '/projects'}><ArrowLeft size={15} aria-hidden /> Projects</Link>
      <p className="eyebrow">{project.project_type} · {project.status}</p>
      <h1>{project.title}<span className="period" aria-hidden="true" /></h1><p>{[project.location, stageLabel].filter(Boolean).join(' · ')}</p>
    </div>{!preview && <Link className="button secondary" href={`/projects/${project.id}/operations`}>Survey and operations</Link>}</header>
    <ProjectNotice notice={notice} />
    {photo && <figure className="project-photo">
      <img src={photo} alt={`${project.title} project photo`} />
      <figcaption><a href={photo} target="_blank" rel="noreferrer">View full size <ArrowUpRight size={14} aria-hidden="true" /></a></figcaption>
    </figure>}
    {statusPanel}
    <div className="project-overview">
      <div className="project-column">
        <Panel title="About this project" aside={<span className="status">{project.project_type}</span>}>
          <p className="prose">{project.description || 'The project description is awaiting confirmation.'}</p>
          {project.rooms.length > 0 && <ul className="room-list" aria-label="Rooms in scope">
            {project.rooms.map((room, index) => <li className="status" key={`${room}-${index}`}>{room}</li>)}
          </ul>}
          <StagePipeline project={project} recordedOnly={Boolean(statusPanel)} />
          {!statusPanel && <div className="project-progress"><progress max={100} value={project.progress} aria-label="Project progress" />
            <small>{project.progress}% complete</small></div>}
        </Panel>
        <Panel title="Key facts"><dl className="project-facts">{facts.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl></Panel>
        <Supervisor project={project} review={review} model={model} owner={owner} preview={preview} />
      </div>
      <div className="project-column">
        <Panel title="Team"><ul className="project-people">
          {project.client_name && <Person name={project.client_name} subtitle={project.client_company || 'Client'} />}
          {project.team.map((person, index) => <StaffPerson value={person} key={`${person}-${index}`} />)}
          {!project.client_name && !project.team.length && <li className="muted">Team details are awaiting confirmation.</li>}
        </ul></Panel>
        <SignOff project={project} owner={owner} preview={preview} />
        <Panel title="Recent activity">
          {activity.length ? <ul className="project-activity">{activity.map((event) => <li key={event.id}>
            <strong>{event.actor}</strong><span>{event.text}</span>
            <time dateTime={event.created_at}>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' }).format(new Date(event.created_at))}</time>
          </li>)}</ul> : <p className="muted">No activity yet.</p>}
        </Panel>
      </div>
    </div>
    {!preview && !signed && <EditProject project={project}
      open={notice === 'invalid' || notice === 'changed' || Boolean(notice?.startsWith('photo-'))} />}
  </>;
}
