'use client';

import { useActionState } from 'react';
import { Pencil } from 'lucide-react';
import {
  fields, isDateField, isListField, projectTypes, type Field, type Project, type ProjectPanelState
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
  const snagBlockers = values ? values.snag_blockers === 'yes' : project.open_snags !== 0;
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
      <input type="hidden" name="current_stage" value={project.current_stage} />
      <label>Progress (%)<input name="progress" type="number" min={0} max={100} defaultValue={text('progress', String(project.progress))} required /></label>
    </div>
    <input type="hidden" name="open_snags" value={text('open_snags', project.open_snags === null ? '' : String(project.open_snags))} />
    <label className="checkbox"><input type="checkbox" name="snag_blockers" value="yes" defaultChecked={snagBlockers} /> Open snags block sign-off</label>
    <p className="muted">Tick this box while any snag is still open. Clear it when no snags are open. Sign-off opens only when this box is clear.</p>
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
      meta={<span>Progress, snags and confirmed facts. Stages follow the project workflow. Saving keeps existing decisions and updates the overview.</span>} onClose={close}>
      <EditForm project={project} onCancel={close} />
    </ProjectDialog>}
  </>;
}
