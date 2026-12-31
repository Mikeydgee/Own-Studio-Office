import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseStoredWorkContext, type WorkContext } from './studio-work-context.ts';

export interface WorkContextOption { id: string; title: string; rooms: { id: string; name: string }[] }
export interface WorkContextPicker { choices: WorkContextOption[]; current: WorkContext | null }

export async function readOwnerWorkContext(db: SupabaseClient, ownerId: string) {
  const { data, error } = await db.from('studio_chat_messages').select('studio_project_id,context_room_id')
    .eq('owner_user_id', ownerId).eq('author', 'owner')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  return { context: parseStoredWorkContext(data?.studio_project_id, data?.context_room_id), error: Boolean(error) };
}

export async function canUseWorkContext(db: SupabaseClient, scope: WorkContext): Promise<boolean> {
  const [project, room] = await Promise.all([
    db.from('studio_projects').select('id').eq('id', scope.projectId).maybeSingle(),
    scope.roomId ? db.from('studio_project_rooms').select('id').eq('project_id', scope.projectId)
      .eq('id', scope.roomId).eq('active', true).maybeSingle() : null
  ]);
  return Boolean(project.data && !project.error && (!scope.roomId || (room?.data && !room.error)));
}

export async function loadWorkContextPicker(db: SupabaseClient, ownerId: string): Promise<WorkContextPicker | undefined> {
  const [selection, projects, rooms] = await Promise.all([
    readOwnerWorkContext(db, ownerId),
    db.from('studio_projects').select('id,title').neq('status', 'completed').order('title').limit(100),
    db.from('studio_project_rooms').select('id,project_id,name').eq('active', true).order('name').limit(1500)
  ]);
  if (selection.error || projects.error || rooms.error) return undefined;
  const choices = (projects.data ?? []).map((project) => ({
    id: project.id as string, title: project.title as string,
    rooms: (rooms.data ?? []).filter((room) => room.project_id === project.id)
      .map((room) => ({ id: room.id as string, name: room.name as string }))
  }));
  const current = selection.context;
  if (current && !choices.some((item) => item.id === current.projectId)) {
    const { data: project } = await db.from('studio_projects').select('id,title').eq('id', current.projectId).maybeSingle();
    if (project) choices.unshift({ id: project.id as string, title: project.title as string,
      rooms: (rooms.data ?? []).filter((room) => room.project_id === project.id)
        .map((room) => ({ id: room.id as string, name: room.name as string })) });
  }
  return { choices, current };
}
