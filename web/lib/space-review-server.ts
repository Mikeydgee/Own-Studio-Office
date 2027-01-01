import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveModelSettings } from './ai-providers.ts';
import { generateText } from './model.ts';
import {
  parseSpaceReview, reviewMeasurementProblems, spaceReviewPrompt, type SpaceReview
} from './space-review.ts';
import { readWorkEvidence } from './studio-work-evidence-server.ts';

export interface SpaceReviewScope {
  projectId: string;
  roomId: string | null;
}

export type BuildSpaceReviewResult =
  | { ok: true; id: string; review: SpaceReview }
  | { ok: false; error: string };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/configured model cannot read images|vision/i.test(message)) {
    return 'The configured model cannot read images. Choose a vision model such as deepseek-flash.';
  }
  if (/not configured/i.test(message)) return 'Image reading is not set up yet. Add the model key in Integrations.';
  if (/budget/i.test(message)) return 'The monthly model limit has been reached. Try again next month.';
  return 'The space review could not be built. Check the readings and try again.';
}

interface SpaceInputRow {
  id: string;
  kind: string;
  name: string;
  room_id: string | null;
  reading: unknown;
}

/** Build and save a draft brief interpretation from ready space readings. */
export async function buildSpaceReview(db: SupabaseClient, scope: SpaceReviewScope): Promise<BuildSpaceReviewResult> {
  const { projectId, roomId } = scope;
  if (!uuidPattern.test(projectId) || (roomId !== null && !uuidPattern.test(roomId))) {
    return { ok: false, error: 'Choose a project and room first.' };
  }
  try {
    const project = await db.from('studio_projects').select('id').eq('id', projectId).maybeSingle();
    if (project.error || !project.data) return { ok: false, error: 'The project could not be opened.' };
    if (roomId) {
      const room = await db.from('studio_project_rooms').select('id').eq('id', roomId)
        .eq('project_id', projectId).eq('active', true).maybeSingle();
      if (room.error || !room.data) return { ok: false, error: 'That room is not active on this project.' };
    }
    const inputs = await db.from('studio_space_inputs')
      .select('id,kind,name,room_id,reading')
      .eq('project_id', projectId).eq('status', 'ready')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(24);
    if (inputs.error) return { ok: false, error: 'The space readings could not be loaded.' };
    const rows = ((inputs.data ?? []) as SpaceInputRow[]).filter((row) =>
      (roomId ? row.room_id === roomId || row.room_id === null : row.room_id === null)
      && row.reading && typeof row.reading === 'object' && !Array.isArray(row.reading));
    if (!rows.length) return { ok: false, error: 'Add a ready photo or plan reading first.' };
    const inputIds = rows.map((row) => row.id);
    const evidence = await readWorkEvidence(db, { projectId, roomId },
      'space brief directions layout constraints opportunities', undefined, { includePolicy: true });
    if (evidence.available === false) {
      return { ok: false, error: 'Project evidence could not be checked in full. Try again before building a review.' };
    }
    const id = randomUUID();
    const output = await generateText(
      id,
      spaceReviewPrompt(),
      JSON.stringify({
        scope: { projectId, roomId },
        readings: rows.map((row) => ({
          id: row.id, kind: row.kind, name: row.name, roomId: row.room_id, reading: row.reading
        })),
        project: evidence.project,
        room: evidence.room,
        verifiedMeasurements: evidence.verifiedMeasurements,
        playbook: evidence.playbook,
        approvedInternalPolicies: evidence.approvedInternalPolicies
      }),
      2200,
      true
    );
    const review = parseSpaceReview(output, { projectId, roomId, inputIds });
    if (!review) return { ok: false, error: 'The space review could not be understood. Try again.' };
    const problemsRaw = reviewMeasurementProblems(review, evidence.verifiedMeasurements);
    const problems = (Array.isArray(problemsRaw) ? problemsRaw : problemsRaw ? [String(problemsRaw)] : [])
      .filter((item) => typeof item === 'string' && item.trim());
    if (problems.length) {
      return { ok: false, error: `The review did not match verified measurements: ${problems.join(' ')}`.slice(0, 400) };
    }
    const settings = resolveModelSettings(process.env);
    const saved = await db.from('studio_space_reviews').insert({
      id,
      project_id: projectId,
      room_id: roomId,
      status: 'draft',
      payload: review,
      source_input_ids: inputIds,
      model: settings?.model ?? null,
      prompt_version: 'space-review-v1'
    }).select('id').single();
    if (saved.error || !saved.data) {
      return { ok: false, error: 'The space review could not be saved. Only the studio owner can build one.' };
    }
    return { ok: true, id, review };
  } catch (caught) {
    return { ok: false, error: safeFailure(caught) };
  }
}

/** Owner sign-off. Supersedes the previous confirmed review for this project and room. */
export async function confirmSpaceReview(db: SupabaseClient, reviewId: string): Promise<{ ok: boolean; error?: string }> {
  if (!uuidPattern.test(reviewId)) return { ok: false, error: 'That space review could not be found.' };
  try {
    const { data, error } = await db.rpc('studio_space_review_confirm', { target: reviewId }).maybeSingle();
    if (error || !data) {
      return { ok: false, error: 'Only the studio owner can confirm a draft space review.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'The space review could not be confirmed. Try again.' };
  }
}

/** Owner discard of a draft. A confirmed review cannot be discarded. */
export async function discardSpaceReview(db: SupabaseClient, reviewId: string): Promise<{ ok: boolean; error?: string }> {
  if (!uuidPattern.test(reviewId)) return { ok: false, error: 'That space review could not be found.' };
  try {
    const { data, error } = await db.rpc('studio_space_review_discard', { target: reviewId }).maybeSingle();
    if (error || data !== true) {
      return { ok: false, error: 'Only a draft space review can be discarded, and only by the owner.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'The draft space review could not be discarded. Try again.' };
  }
}
