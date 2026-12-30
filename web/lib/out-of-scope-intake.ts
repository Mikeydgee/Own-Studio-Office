// Server-side intake for out-of-scope requests. Finds the client's project,
// checks the agreed contract scope, drafts the separate agreement and bill,
// and stores a draft for the owner. Kept free of server-only imports so the
// candidate filter can be unit tested.

import { londonToday } from './growth.ts';
import {
  cleanOutOfScopeText, OUT_OF_SCOPE_REQUEST_MAX, planOutOfScopeRequest,
  type OutOfScopeFeeScheduleItem, type OutOfScopePlan, type OutOfScopePolicyHint
} from './out-of-scope.ts';
import type { ContractScopeInput } from './project-workflow.ts';

type Db = { from: (table: string) => any };

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const AUTO_REPLY_SUBJECT = /^\s*(auto(matic)?[\s-]?reply|autoreply|out of office|out-of-office|automatic response)\b/i;

export interface InboundCandidate {
  sender: string;
  requestText: string;
}

/**
 * Decide whether an inbound email looks like a real client request that can
 * be scope-checked. Automatic replies, bounces and empty messages are skipped.
 */
export function inboundOutOfScopeCandidate(input: {
  sender: string;
  subject?: string | null;
  text?: string | null;
  headers?: Record<string, unknown> | null;
}): InboundCandidate | null {
  const sender = input.sender.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(sender) || sender.length > 254) return null;
  const autoSubmitted = String(input.headers?.['auto-submitted'] ?? '').trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return null;
  if (AUTO_REPLY_SUBJECT.test(input.subject ?? '')) return null;
  const requestText = cleanOutOfScopeText(input.text, OUT_OF_SCOPE_REQUEST_MAX);
  if (requestText.length < 12) return null;
  return { sender, requestText };
}

export interface OutOfScopeProjectContext {
  project: { id: string; title: string; client_name: string | null };
  scope: ContractScopeInput | null;
  feeSchedule: OutOfScopeFeeScheduleItem[];
  policy: OutOfScopePolicyHint | null;
  today: string;
}

async function optional<T>(work: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
  try {
    const result = await work;
    return result.error ? null : result.data ?? null;
  } catch {
    return null;
  }
}

/** Load the project, latest agreed scope, agreed fees and an active policy hint. */
export async function loadOutOfScopeContext(db: Db, projectId: string, today = londonToday()): Promise<OutOfScopeProjectContext | null> {
  const projectResult = await db.from('studio_projects').select('id,title,client_name').eq('id', projectId).maybeSingle();
  if (projectResult.error || !projectResult.data) return null;
  const contract = await optional<{
    scope_rooms: string[] | null; scope_deliverables: string[] | null; scope_exclusions: string[] | null;
    revision_allowance: number | null; fee_schedule: OutOfScopeFeeScheduleItem[] | null;
  }>(db.from('studio_contract_revisions')
    .select('scope_rooms,scope_deliverables,scope_exclusions,revision_allowance,fee_schedule')
    .eq('project_id', projectId).eq('status', 'agreed').order('version', { ascending: false }).limit(1).maybeSingle());
  const scope: ContractScopeInput | null = contract ? {
    rooms: contract.scope_rooms ?? [], deliverables: contract.scope_deliverables ?? [],
    exclusions: contract.scope_exclusions ?? [], revisionAllowance: Number(contract.revision_allowance ?? 0)
  } : null;
  const feeSchedule = (contract?.fee_schedule ?? []).filter((entry) => entry && typeof entry === 'object');

  let policy: OutOfScopePolicyHint | null = null;
  const active = await optional<{ id: string; minimum_fee_pence: number | null }>(db.from('studio_service_policy')
    .select('id,minimum_fee_pence').lte('effective_from', today)
    .or(`effective_to.is.null,effective_to.gte.${today}`)
    .order('effective_from', { ascending: false }).limit(1).maybeSingle());
  if (active) {
    const lines = await optional<Array<{
      code: string; label: string; method: string; price_pence: number | null; hourly_rate_pence: number | null;
    }>>(db.from('studio_rate_line').select('code,label,method,price_pence,hourly_rate_pence')
      .eq('policy_id', active.id).order('sort_order', { ascending: true }).limit(24));
    policy = {
      minimumFeePence: active.minimum_fee_pence ?? null,
      rateLines: (lines ?? []).map((line) => ({
        code: line.code, label: line.label, method: line.method,
        pricePence: line.price_pence, hourlyRatePence: line.hourly_rate_pence
      }))
    };
  }
  return {
    project: projectResult.data as { id: string; title: string; client_name: string | null },
    scope, feeSchedule, policy, today
  };
}

/** Plan a request for one project using the agreed scope and fee schedule. */
export async function planOutOfScopeForProject(db: Db, input: {
  projectId: string; requestText: string; requestedRooms?: string[]; requestedDeliverables?: string[];
  revisionsUsed?: number; today?: string;
}): Promise<{ context: OutOfScopeProjectContext; plan: OutOfScopePlan } | null> {
  const context = await loadOutOfScopeContext(db, input.projectId, input.today ?? londonToday());
  if (!context) return null;
  const plan = planOutOfScopeRequest({
    requestText: input.requestText, scope: context.scope,
    requestedRooms: input.requestedRooms, requestedDeliverables: input.requestedDeliverables,
    revisionsUsed: input.revisionsUsed ?? 0, feeSchedule: context.feeSchedule, policy: context.policy,
    projectTitle: context.project.title, clientName: context.project.client_name ?? 'the Client',
    issuedOn: context.today
  });
  return { context, plan };
}

/** Columns for a new draft row from a plan. */
export function outOfScopeDraftRow(input: {
  projectId: string; source: 'email' | 'client' | 'manual'; sourceRef?: string | null; senderEmail?: string | null;
  requestText: string; plan: OutOfScopePlan; today: string;
}) {
  const { plan } = input;
  return {
    project_id: input.projectId,
    source: input.source,
    source_ref: input.sourceRef ?? null,
    sender_email: input.senderEmail ? input.senderEmail.toLowerCase() : null,
    request_text: cleanOutOfScopeText(input.requestText, OUT_OF_SCOPE_REQUEST_MAX),
    reason: plan.reason,
    covers: plan.covers,
    exclusions: plan.exclusions,
    contract_title: plan.contractTitle,
    contract_body: plan.contractBody,
    bill_lines: plan.billLines,
    suggested_fee_pence: plan.suggestedFeePence,
    fee_pence: plan.feePence,
    fee_basis: plan.feeBasis,
    status: 'draft' as const
  };
}

/**
 * Draft an out-of-scope agreement and bill from an inbound client email.
 * Only runs when the sender is an active client member of a project with an
 * agreed contract, the request is outside that scope, and no draft exists for
 * the same email yet. Never throws into the inbound webhook.
 */
export async function draftOutOfScopeFromInbound(db: Db, input: {
  sender: string; subject?: string | null; text: string; sourceEvent: string;
  headers?: Record<string, unknown> | null; today?: string;
}): Promise<{ status: 'drafted' | 'exists' | 'skipped'; proposalId?: string; projectId?: string }> {
  try {
    const candidate = inboundOutOfScopeCandidate(input);
    if (!candidate) return { status: 'skipped' };
    const memberships = await db.from('studio_client_memberships')
      .select('project_id,granted_at').eq('email', candidate.sender).is('revoked_at', null)
      .gt('expires_at', new Date().toISOString()).order('granted_at', { ascending: false }).limit(3);
    if (memberships.error || !Array.isArray(memberships.data) || !memberships.data.length) return { status: 'skipped' };
    const seen = new Set<string>();
    for (const membership of memberships.data as Array<{ project_id: string }>) {
      if (!membership?.project_id || seen.has(membership.project_id)) continue;
      seen.add(membership.project_id);
      const existing = await db.from('studio_out_of_scope_proposals').select('id')
        .eq('project_id', membership.project_id).eq('source', 'email').eq('source_ref', input.sourceEvent).maybeSingle();
      if (existing.data) return { status: 'exists', proposalId: existing.data.id as string, projectId: membership.project_id };
      const planned = await planOutOfScopeForProject(db, {
        projectId: membership.project_id, requestText: candidate.requestText, today: input.today
      });
      if (!planned || planned.plan.disposition !== 'out_of_scope' || planned.plan.feePence == null) continue;
      const row = outOfScopeDraftRow({
        projectId: membership.project_id, source: 'email', sourceRef: input.sourceEvent,
        senderEmail: candidate.sender, requestText: candidate.requestText, plan: planned.plan, today: planned.context.today
      });
      const inserted = await db.from('studio_out_of_scope_proposals').insert(row).select('id').maybeSingle();
      if (inserted.error) {
        if (String(inserted.error.code ?? '') === '23505') {
          const again = await db.from('studio_out_of_scope_proposals').select('id')
            .eq('project_id', membership.project_id).eq('source', 'email').eq('source_ref', input.sourceEvent).maybeSingle();
          return { status: 'exists', proposalId: again.data?.id as string | undefined, projectId: membership.project_id };
        }
        console.error('Studio Desk out-of-scope draft failed', inserted.error.message ?? 'unknown');
        return { status: 'skipped' };
      }
      const proposalId = inserted.data?.id as string | undefined;
      try {
        await db.from('studio_project_activity').insert({
          project_id: membership.project_id, actor: 'Studio Desk',
          text: 'Out-of-scope request received by email. A draft additional-works agreement and bill are ready for owner review.'
        });
      } catch {
        // Activity is informative only.
      }
      return { status: 'drafted', proposalId, projectId: membership.project_id };
    }
    return { status: 'skipped' };
  } catch (error) {
    console.error('Studio Desk out-of-scope draft failed', error instanceof Error ? error.message : 'unknown');
    return { status: 'skipped' };
  }
}
