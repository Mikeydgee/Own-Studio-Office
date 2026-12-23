import type { SupabaseClient } from '@supabase/supabase-js';
import { canLinkSourcingDecision, type SourcingDecisionOption, type SourcingItem, type SourcingProject } from '../../lib/sourcing.ts';
import { isEnquiryId } from '../../lib/studio.ts';

export const sourcingItemFields = 'id,project_id,room,title,url,image_url,supplier,price_pence,lead_time,quantity,finish,needed_on,expected_on,delivery_confirmed_on,committed_on,decision_id,status,order_ref,client_note,decided_at,decided_by_name,voided_at,voided_by,void_reason,created_at,terms_revision,decision_revision,decision_history:studio_sourcing_decisions(revision,source,outcome,actor,decided_at,shown_terms)';
const decisionFields = 'id,project_id,title,status';
const pageSize = 50;
const maxPage = 200;

type Span<T> = { page: number; rows: T[] | null; hasNext: boolean; limited: boolean };
type VoidedItem = Pick<SourcingItem, 'id' | 'project_id' | 'title' | 'room' | 'void_reason'>;
type ShareStatus = { project_id: string; expires_at: string };

export type ScopedProcurement = {
  status: 'visible';
  project: SourcingProject;
  active: Span<SourcingItem>;
  voided: Span<VoidedItem> | null;
  voidedExpanded: boolean;
  decisionOptions: SourcingDecisionOption[];
  decisionOptionsUnavailable: boolean;
  decisionsPartial: boolean;
  linkedDecisions: SourcingDecisionOption[] | null;
  links: ShareStatus[] | null;
};

function pageNumber(input: unknown) {
  if (typeof input !== 'string' || !/^[1-9]\d{0,2}$/.test(input)) return 1;
  return Math.min(Number(input), maxPage);
}

function pageResult<T>(page: number, data: T[] | null): Span<T> {
  const extra = data !== null && data.length > pageSize;
  return { page, rows: data?.slice(0, pageSize) ?? null, hasNext: extra && page < maxPage, limited: extra && page === maxPage };
}

export function procurementPageHref(project: string, page: number, voidedPage: number, section: 'project' | 'voided') {
  const params = new URLSearchParams({ project });
  if (page > 1) params.set('page', String(page));
  if (voidedPage > 1 || section === 'voided') params.set('voidedPage', String(voidedPage));
  return `/sourcing?${params}#${section === 'voided' ? 'voided' : `project-${project}`}`;
}

export async function readProjectProcurement(db: Pick<SupabaseClient, 'from'>, request: {
  project: unknown; page?: unknown; voidedPage?: unknown; owner: boolean; now?: string;
}): Promise<ScopedProcurement | { status: 'missing' | 'unavailable' }> {
  const { project, owner } = request;
  if (!isEnquiryId(project)) return { status: 'missing' };

  // Resolve a single authorized record up front. This uses the caller's
  // session/RLS and never substitutes the global board on a failed lookup.
  const verified = await db.from('studio_projects').select('id,title').eq('id', project).maybeSingle<SourcingProject>();
  if (verified.error) return { status: 'unavailable' };
  if (!verified.data) return { status: 'missing' };

  const page = pageNumber(request.page);
  const voidedPage = pageNumber(request.voidedPage);
  const start = (page - 1) * pageSize;
  const voidedStart = (voidedPage - 1) * pageSize;
  const [items, voided, options, share] = await Promise.all([
    db.from('studio_sourcing_items').select(sourcingItemFields).eq('project_id', project).is('voided_at', null)
      .order('revision', { referencedTable: 'decision_history', ascending: false })
      .limit(5, { referencedTable: 'decision_history' })
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(start, start + pageSize).overrideTypes<SourcingItem[], { merge: false }>(),
    owner ? db.from('studio_sourcing_items').select('id,project_id,title,room,void_reason').eq('project_id', project)
      .not('voided_at', 'is', null).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(voidedStart, voidedStart + pageSize).overrideTypes<VoidedItem[], { merge: false }>() : null,
    db.from('studio_project_decisions').select(decisionFields).eq('project_id', project).in('status', ['open', 'approved'])
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(pageSize + 1)
      .overrideTypes<SourcingDecisionOption[], { merge: false }>(),
    owner ? db.from('studio_sourcing_links').select('project_id,expires_at').eq('project_id', project)
      .is('revoked_at', null).gt('expires_at', request.now ?? new Date().toISOString()).maybeSingle<ShareStatus>() : null
  ]);

  const active = pageResult(page, items.error ? null : items.data);
  // The chooser is bounded, but a currently linked decision may be older or
  // closed. Fetch those exact authorized references for this page independently.
  const relatedIds = [...new Set((active.rows ?? []).flatMap(({ decision_id }) => decision_id ? [decision_id] : []))];
  const related = relatedIds.length ? await db.from('studio_project_decisions').select(decisionFields)
    .eq('project_id', project).in('id', relatedIds).limit(relatedIds.length)
    .overrideTypes<SourcingDecisionOption[], { merge: false }>() : null;
  const choices = new Map((options.data ?? []).slice(0, pageSize).map(row => [row.id, row] as const));
  for (const row of related?.data ?? []) if (canLinkSourcingDecision(row.status)) choices.set(row.id, row);
  return {
    status: 'visible',
    project: verified.data,
    active,
    voided: owner ? pageResult(voidedPage, voided?.error ? null : voided?.data ?? null) : null,
    voidedExpanded: owner && request.voidedPage !== undefined,
    linkedDecisions: related?.error ? null : related?.data ?? [],
    decisionOptions: [...choices.values()],
    decisionOptionsUnavailable: Boolean(options.error),
    decisionsPartial: (options.data?.length ?? 0) > pageSize,
    links: share?.error ? null : share?.data ? [share.data] : []
  };
}
