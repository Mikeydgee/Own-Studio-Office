'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { validateHandoff } from '../../lib/handoffs';
import type { Agent } from '../../lib/studio';

export interface HandoffFormState {
  error?: string;
}

function value(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}

export async function sendHandoff(_previous: HandoffFormState, form: FormData): Promise<HandoffFormState> {
  const { db, owner } = await requireMember();
  const source = value(form, 'source');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(source)) {
    return { error: 'The source task is not valid. Refresh and try again.' };
  }
  const { data: task, error: taskError } = await db.from('studio_tasks')
    .select('id,agent,status').eq('id', source).maybeSingle();
  if (taskError || !task) return { error: 'The source task could not be loaded.' };
  const from = task.agent as Agent;
  const to = value(form, 'to');
  if (!owner && (from === 'oscar' || to === 'oscar')) {
    return { error: 'Finance handoffs are owner-only.' };
  }

  let payload: unknown = {};
  const rawPayload = value(form, 'payload');
  if (rawPayload) {
    try {
      payload = JSON.parse(rawPayload);
    } catch {
      return { error: 'Shared data must be valid JSON, or leave the field empty.' };
    }
  }
  const result = validateHandoff({
    from, to, subject: value(form, 'subject'), message: value(form, 'message'),
    payload, reason: value(form, 'reason') || null
  });
  if (!result.ok) return { error: result.error };

  const { data: created, error } = await db.rpc('studio_send_handoff', {
    source, recipient: result.value.to, subject: result.value.subject, message: result.value.message,
    payload: result.value.data, reason: result.value.reason
  });
  if (error || !created) {
    return { error: 'The handoff could not be queued. This task may already have an open handoff, or the chain may have reached its safety limit.' };
  }
  if (typeof created === 'string') startAgentWorkNow(created);
  revalidatePath('/handoffs');
  revalidatePath('/');
  redirect(`/?task=${created}&notice=handoff-sent#review`);
}
