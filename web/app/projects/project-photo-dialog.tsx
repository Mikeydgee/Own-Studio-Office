'use client';

import { useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import type { Project } from '../../lib/project';
import { saveProjectImage } from './actions';
import { ProjectDialog } from './dialog';
import { ProjectPhotoInput } from './project-photo-input';

/**
 * Project photo editor opened from the project header. The photo sits behind
 * the header text, so the user can add it, crop it (including re-cropping the
 * saved photo) or remove it without leaving the page.
 */
export function ProjectPhotoDialog({ project, photo }: {
  project: Pick<Project, 'id' | 'title' | 'version' | 'cover_image_path'>;
  photo: string | null;
}) {
  const [open, setOpen] = useState(false);
  const hasPhoto = Boolean(photo);
  return <>
    <button type="button" className="button secondary" onClick={() => setOpen(true)}>
      <ImageIcon size={14} aria-hidden /> {hasPhoto ? 'Crop photo' : 'Add photo'}
    </button>
    {open && <ProjectDialog titleId="project-photo-dialog-title" eyebrow="Project photo"
      title={hasPhoto ? 'Crop project photo' : 'Add a project photo'} wide
      meta={<span>Shown behind the project title, on Today and on project cards. Drag and zoom to choose the crop.</span>}
      onClose={() => setOpen(false)}>
      {hasPhoto && <figure className="project-photo-preview">
        <img src={photo ?? undefined} alt={`${project.title} current photo`} />
      </figure>}
      <form action={saveProjectImage} className="project-photo-upload">
        <input type="hidden" name="project" value={project.id} />
        <input type="hidden" name="version" value={project.version} />
        <input type="hidden" name="intent" value="upload" />
        <ProjectPhotoInput label="Choose a photo" required existingSrc={project.cover_image_path ? photo : null} />
        <button className="button">{hasPhoto ? 'Save photo' : 'Upload photo'}</button>
      </form>
      {project.cover_image_path && <form action={saveProjectImage}>
        <input type="hidden" name="project" value={project.id} />
        <input type="hidden" name="version" value={project.version} />
        <input type="hidden" name="intent" value="remove" />
        <button className="button secondary">Remove photo</button>
      </form>}
      <p className="muted">JPG, PNG or WebP, up to 8 MB. Cropped to 16:10 (1600 × 1000 pixels). Use <strong>Edit project</strong> at the top of the page to change the title, stage, progress, facts or project details.</p>
    </ProjectDialog>}
  </>;
}
