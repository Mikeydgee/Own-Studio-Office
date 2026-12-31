'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { startAgentWorkNow } from '../lib/agent-wake';
import { modelConfigured } from '../lib/config';
import { isEnquiryId } from '../lib/studio';

export async function saveTaskAcceptance(form: FormData) {
  const { db } = await requireMember();
  const id = String(form.get('task'));
  if (!isEnquiryId(id)) redirect('/?notice=invalid');
  const goal = String(form.get('goal') ?? '').trim();
  const outcome = String(form.get('outcome') ?? '').trim();
  if (goal.length > 800 || outcome.length > 800) redirect(`/?task=${id}&notice=invalid#task-evidence`);
  const { data, error } = await db.rpc('studio_set_task_acceptance', { target: id, goal, outcome });
  redirect(`/?task=${id}&notice=${data && !error ? 'updated' : 'failed'}#task-evidence`);
}

export async function requestEvidenceRecheck(form: FormData) {
  const { db } = await requireMember();
  const id = String(form.get('task'));
  if (!isEnquiryId(id) || !modelConfigured()) redirect('/?notice=invalid');
  const { data, error } = await db.rpc('studio_request_evidence_recheck', { target: id });
  if (data && !error) startAgentWorkNow(id);
  redirect(`/?task=${id}&notice=${data && !error ? 'updated' : 'failed'}#task-evidence`);
}

export async function requestCriteriaRedraft(form: FormData) {
  const { db } = await requireMember();
  const id = String(form.get('task'));
  if (!isEnquiryId(id) || !modelConfigured()) redirect('/?notice=invalid');
  const { data, error } = await db.rpc('studio_redraft_for_criteria', { target: id });
  if (data && !error) startAgentWorkNow(id);
  redirect(`/?task=${id}&notice=${data && !error ? 'updated' : 'failed'}#task-evidence`);
}
