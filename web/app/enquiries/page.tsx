import { Enquiries } from './view';
import { requireMember } from '../../lib/access';
import { outboundConfigured, outboundProblem } from '../../lib/config';
import { enquiryFeedConfigured, getEnquiries, getEnquiry, type EnquiryFeedRow } from '../../lib/enquiries';
import {
  linkEnquiryProjects, parseEnquiryFilter,
  type EnquiryLeadLink, type EnquiryProgress, type EnquiryProjectLink, type ProjectReferenceRow
} from '../../lib/enquiry-pipeline';
import { londonToday } from '../../lib/growth';
import type { QuoteDocumentRecord } from '../../lib/quote-document';
import { featureVisible } from '../../lib/rollout/flags';
import { isEnquiryId, type Enquiry } from '../../lib/studio';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

const panels = ['pipeline', 'quote', 'proposal', 'send', 'lead'];

export default async function EnquiryPage({ searchParams }: {
  searchParams: Promise<{ enquiry?: string; notice?: string; mail?: string; filter?: string; panel?: string }>;
}) {
  const member = await requireMember();
  const { db, owner, uid, aal } = member;
  const actor = { uid, role: owner ? 'owner' as const : 'staff' as const, owner, enabled: true, aal: aal ?? null };
  const flags = { F03: featureVisible('F03', actor), F09: featureVisible('F09', actor), F12: featureVisible('F12', actor) };
  const { enquiry, notice, mail, filter: rawFilter, panel: rawPanel } = await searchParams;
  let rows: EnquiryFeedRow[] = [];
  let selected: Enquiry | null = null;
  let unavailable = false;
  try {
    [rows, selected] = await Promise.all([getEnquiries(), isEnquiryId(enquiry) ? getEnquiry(enquiry) : null]);
  } catch {
    unavailable = true;
  }

  const feedRows: EnquiryFeedRow[] = selected && !rows.some((row) => row.id === selected.id) ? [...rows, selected] : rows;
  const ids = [...new Set(feedRows.map((row) => row.id))];
  const references = [...new Set(feedRows.map((row) => row.reference?.trim()).filter((value): value is string => Boolean(value)))];

  let pipelineError = false;
  let countsError = false;
  let documentsUnavailable = false;
  let linksError = false;
  const progress: Record<string, EnquiryProgress> = {};
  const counts: Record<string, number> = {};
  const projects: Record<string, EnquiryProjectLink> = {};
  const leads: Record<string, EnquiryLeadLink> = {};
  const skips: Record<string, string | null> = {};
  let documents: QuoteDocumentRecord[] = [];

  if (ids.length) {
    const empty = Promise.resolve({ data: [] as unknown[], error: null });
    const [pipelineRes, countsRes, documentsRes, projectIdRes, projectRefRes, leadRes, skipRes] = await Promise.all([
      db.from('studio_enquiries').select('enquiry_id,status,owner_note,quote_pence,quote_sent_on').in('enquiry_id', ids),
      db.rpc('studio_enquiry_task_counts', { enquiries: ids }),
      owner
        ? db.from('studio_quote_documents')
          .select('id,enquiry_id,version,total_pence,sent_on,valid_until,status,created_at')
          .in('enquiry_id', ids).order('version', { ascending: false }).limit(200)
        : empty,
      db.from('studio_projects').select('id,title,status,source_ref,source_enquiry_id').in('source_enquiry_id', ids).limit(100),
      references.length
        ? db.from('studio_projects').select('id,title,status,source_ref,source_enquiry_id').in('source_ref', references).limit(100)
        : empty,
      owner
        ? db.from('studio_opportunities')
          .select('id,name,stage,value_pence,next_step,next_on,source_enquiry_id')
          .in('source_enquiry_id', ids).limit(200)
        : empty,
      owner
        ? db.from('studio_enquiry_lead_skips').select('enquiry_id,skipped_at').in('enquiry_id', ids).limit(200)
        : empty
    ]);

    pipelineError = Boolean(pipelineRes.error);
    countsError = Boolean(countsRes.error);
    documentsUnavailable = owner && Boolean(documentsRes.error);
    linksError = Boolean(projectIdRes.error || projectRefRes.error)
      || (owner && Boolean(leadRes.error || skipRes.error));

    for (const row of (pipelineRes.data ?? []) as EnquiryProgress[]) {
      // Staff never receive quote money or notes for enquiries they have not opened.
      progress[row.enquiry_id] = owner ? row : {
        enquiry_id: row.enquiry_id, status: row.status,
        owner_note: row.enquiry_id === selected?.id ? row.owner_note : ''
      };
    }
    for (const row of (countsRes.data ?? []) as { enquiry_id: string; task_count: number }[]) {
      counts[row.enquiry_id] = row.task_count;
    }

    const rawDocuments = (documentsRes.data ?? []) as QuoteDocumentRecord[];
    if (rawDocuments.length) {
      const { data: mailRows } = await db.from('studio_outbox')
        .select('id,quote_document_id,failure_reason,status,delivery_status,delivery_event_at')
        .in('quote_document_id', rawDocuments.map((document) => document.id));
      const mail = (mailRows ?? []) as {
        id: string; quote_document_id: string; failure_reason: string | null; status: string;
        delivery_status: string | null; delivery_event_at: string | null;
      }[];
      documents = rawDocuments.map((document) => {
        const row = mail.find((item) => item.quote_document_id === document.id);
        return {
          ...document,
          failure_reason: row?.failure_reason ?? null,
          mail_id: row?.id ?? null,
          mail_status: row?.status ?? null,
          delivery_status: row?.delivery_status ?? null,
          delivery_event_at: row?.delivery_event_at ?? null
        };
      });
    }

    const projectRows: ProjectReferenceRow[] = [];
    const seenProjects = new Set<string>();
    for (const project of [
      ...(projectIdRes.data ?? []) as ProjectReferenceRow[],
      ...(projectRefRes.data ?? []) as ProjectReferenceRow[]
    ]) {
      if (seenProjects.has(project.id)) continue;
      seenProjects.add(project.id);
      projectRows.push(project);
    }
    Object.assign(projects, linkEnquiryProjects(feedRows, projectRows));

    if (owner) {
      for (const row of (leadRes.data ?? []) as {
        id: string; name: string; stage: string; value_pence: number | null; next_step: string | null;
        next_on: string | null; source_enquiry_id: string | null;
      }[]) {
        if (!row.source_enquiry_id || leads[row.source_enquiry_id]) continue;
        leads[row.source_enquiry_id] = {
          id: row.id, name: row.name, stage: row.stage, valuePence: row.value_pence ?? null,
          nextStep: row.next_step, nextOn: row.next_on
        };
      }
      for (const row of (skipRes.data ?? []) as { enquiry_id: string; skipped_at: string | null }[]) {
        skips[row.enquiry_id] = row.skipped_at;
      }
    }
  }

  const obligationsResult = ids.length
    ? await db.from('studio_response_obligation').select('*').in('enquiry_id', ids)
    : { data: [] as Record<string, unknown>[] };
  const obligations = Object.fromEntries((obligationsResult.data ?? []).map((row: Record<string, unknown>) => [String(row.enquiry_id), row]));
  const qualificationResult = selected
    ? await db.from('studio_qualification').select('*').eq('enquiry_id', selected.id).order('updated_at', { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const proposalResult = selected
    ? await db.from('studio_proposal_basis').select('*').eq('enquiry_id', selected.id).order('created_at', { ascending: false }).limit(5)
    : { data: [] as Record<string, unknown>[] };
  let briefRow: Record<string, unknown> | null = null;
  if (selected) {
    const { data: consultations } = await db.from('studio_consultation').select('id').eq('enquiry_id', selected.id);
    const consultationIds = (consultations ?? []).map((row: { id: string }) => row.id);
    if (consultationIds.length) {
      const { data } = await db.from('studio_brief_revision').select('*').in('consultation_id', consultationIds)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      briefRow = (data as Record<string, unknown> | null) ?? null;
    }
  }

  return <Shell active="enquiries" owner={owner}>
    <Enquiries rows={rows} selected={selected} configured={enquiryFeedConfigured()} unavailable={unavailable} requested={Boolean(enquiry)}
      owner={owner} notice={notice} pipelineError={pipelineError} countsError={countsError} documentsUnavailable={documentsUnavailable}
      linksError={linksError} progress={progress} counts={counts} documents={documents} projects={projects} leads={leads} skips={skips}
      outbound={outboundConfigured()} outboundIssue={outboundProblem() ?? undefined} mailNotice={mail}
      today={londonToday()} filter={parseEnquiryFilter(rawFilter)} panel={rawPanel && panels.includes(rawPanel) ? rawPanel : undefined}
      obligations={obligations} qualification={qualificationResult.data ?? null}
      proposalBases={(proposalResult.data ?? []) as Record<string, unknown>[]} brief={briefRow} flags={flags} />
  </Shell>;
}
