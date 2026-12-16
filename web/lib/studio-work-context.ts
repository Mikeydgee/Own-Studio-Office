import { projectReferences } from './studio-project-context.ts';

export type WorkContext = { projectId: string; roomId: string | null };
type Choice = { ok: true; scope: WorkContext | null } | { ok: false; error: string };
const workId = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function parseStoredWorkContext(project: unknown, room: unknown): WorkContext | null {
  if (typeof project !== 'string' || !workId.test(project)) return null;
  return { projectId: project.toLowerCase(), roomId: typeof room === 'string' && workId.test(room) ? room.toLowerCase() : null };
}

/** Resolves intent only. The server must still verify project access and the room's project. */
export function chooseWorkContext({ text, previous = null, selectedProject, selectedRoom }: {
  text: string; previous?: WorkContext | null; selectedProject?: string; selectedRoom?: string;
}): Choice {
  const project = selectedProject?.trim().toLowerCase();
  const room = selectedRoom?.trim().toLowerCase() || null;
  const links = projectReferences(text);
  if (links.length > 1 || (project && links.length && project !== links[0])) {
    return { ok: false, error: 'Choose one project for this message.' };
  }
  if ((project && !workId.test(project)) || (room && (!project || !workId.test(room)))) {
    return { ok: false, error: 'Choose a room that belongs to the selected project.' };
  }
  // A pasted first-party link can open a project from General. A different project
  // cannot inherit a previous room, even if its room has the same display name.
  const linked = links[0];
  if (linked && project === undefined) {
    return { ok: true, scope: linked === previous?.projectId ? previous : { projectId: linked, roomId: null } };
  }
  if (linked && project === '') return { ok: true, scope: { projectId: linked, roomId: null } };
  if (project === undefined) return { ok: true, scope: previous };
  return { ok: true, scope: project ? { projectId: project, roomId: room } : null };
}
