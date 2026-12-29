'use client';

import { useActionState } from 'react';
import { Pencil } from 'lucide-react';
import {
  fields, isDateField, isListField, projectTypes, stages, type Field, type Project, type ProjectPanelState
} from '../../lib/project';
import { saveProject, type EditProjectState } from './actions';
import { ProjectDialog } from './dialog';
import { useProjectPanel } from './panel-state';
import styles from './projects.module.css';

const PANELS = ['project-edit'] as const;

function FactField({ field, value }: { field: Field; value: string }) {
  const common = { name: field, defaultValue: value, maxLength: isListField(field) ? 3800 : fields[field].max };
  if (isListField(field) || field === 'description') {
    return <textarea {...common} rows={isListField(field) ? 3 : 4}
      placeholder={field === 'team' ? 'One person per line, e.g. John Neal — Design Director'
        : field === 'rooms' ? 'One room per line' : undefined} />;
  }
  return <input {...common} type={isDateField(field) ? 'date' : 'text'} />;
}

function EditForm({ project, onCancel }: { project: Project; onCancel: () => void }) {
  const [state, action, pending] = useActionState(saveProject, {} as EditProjectState);
  const values = state.values;
  const text = (key: string, fallback: string | null | undefined) => values?.[key] ?? fallback ?? '';
  return <form action={action} className="stack">
    <input type="hidden" name="project" value={project.id} />
    <input type="hidden" name="version" value={project.version} />
    <div className="form-grid">
      <label>Title<input name="title" defaultValue={text('title', project.title)} maxLength={160} required autoFocus /></label>
      <label>Project type<select name="project_type" defaultValue={text('project_type', project.project_type)}>
        {projectTypes.map((type) => <option key={type}>{type}</option>)}
      </select></label>
      <label>Status<select name="status" defaultValue={text('status', project.status)}>
        <option value="active">Active</option><option value="paused">Paused</option>
      </select></label>
      <label>Current stage<select name="current_stage" defaultValue={text('current_stage', String(project.current_stage))}>
        {stages.map(([title], index) => <option value={index} key={title}>{index + 1} · {title}</option>)}
      </select></label>
      <label>Progress (%)<input name="progress" type="number" min={0} max={100} defaultValue={text('progress', String(project.progress))} required /></label>
      <label>Open snags<input name="open_snags" type="number" min={0} max={10000} defaultValue={text('open_snags', project.open_snags === null ? '' : String(project.open_snags))} placeholder="Not confirmed" /></label>
    </div>
    <p className="muted">Leave open snags blank if the count is not confirmed. Sign-off opens only when the recorded count is 0.</p>
    <div className="form-grid">
      {(Object.keys(fields) as Field[]).filter((field) => field !== 'description').map((field) => <label key={field}>
        {fields[field].label}
        <FactField field={field} value={text(field, Array.isArray(project[field]) ? (project[field] as string[]).join('\n') : project[field] as string | null)} />
      </label>)}
    </div>
    <label>{fields.description.label}<FactField field="description" value={text('description', project.description)} /></label>
    <label>Original brief<textarea name="source_brief" rows={5} maxLength={8000} defaultValue={text('source_brief', project.source_brief)} /></label>
    <label>3D renders link<input name="renders_url" type="url" maxLength={2048} defaultValue={text('renders_url', project.renders_url)} placeholder="https://…" /></label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Save project'}</button>
      <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>
    </div>
  </form>;
}

export function EditProjectDialog({ project, initialPanel }: {
  project: Project; initialPanel?: ProjectPanelState | null;
}) {
  const { open, openPanel, close } = useProjectPanel(project.id, PANELS, initialPanel);
  return <>
    <button type="button" className="button secondary" onClick={() => openPanel('project-edit', { hash: 'attention' })}>
      <Pencil size={14} aria-hidden /> Edit project
    </button>
    {open?.panel === 'project-edit' && <ProjectDialog titleId="edit-project-dialog-title" eyebrow="Project details" title="Edit project details" wide
      meta={<span>Stages, progress, snags and confirmed facts. Saving keeps existing decisions and updates the overview.</span>} onClose={close}>
      <EditForm project={project} onCancel={close} />
    </ProjectDialog>}
  </>;
}
