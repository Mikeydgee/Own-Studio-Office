import { requireMember } from '../../lib/access';
import { knowledgeBodyIds, type DocumentRevision, type KnowledgeDocument } from '../../lib/knowledge';
import { Shell } from '../shell';
import { KnowledgeView, type WriterDraft } from './view';

export const dynamic = 'force-dynamic';

export default async function Knowledge({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner, uid } = await requireMember();
  const { notice } = await searchParams;
  // PERF-06: read revision metadata first, then the full text only for the
  // revisions this page shows (approved copy, waiting revisions, newest draft).
  const [documents, revisionMeta, drafts] = await Promise.all([
    db.from('studio_documents')
      .select('id,title,kind,status,version,review_note,source_task,submitted_by,created_at,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    db.from('studio_document_revisions')
      .select('id,document_id,revision,change_note,status,submitted_by,submitted_at,approved_by,approved_at,review_note')
      .order('submitted_at', { ascending: false }).limit(500),
    db.from('studio_tasks').select('id,title,detail,status,draft_sections,result')
      .eq('agent', 'iris').neq('status', 'done').order('created_at', { ascending: false }).limit(20)
  ]);
  const documentRows = (documents.data ?? []) as KnowledgeDocument[];
  const meta = (revisionMeta.data ?? []) as Omit<DocumentRevision, 'body'>[];
  const bodyIds = knowledgeBodyIds(documentRows, meta);
  const bodies = bodyIds.length
    ? await db.from('studio_document_revisions').select('id,body').in('id', bodyIds).limit(bodyIds.length)
    : { data: [] as { id: string; body: string }[], error: null };
  const bodyById = new Map(((bodies.data ?? []) as { id: string; body: string }[]).map((row) => [row.id, row.body]));
  const revisions: DocumentRevision[] = meta.map((row) => ({ ...row, body: bodyById.get(row.id) ?? '' }));

  return <Shell active="knowledge" owner={owner}>
    <KnowledgeView
      owner={owner}
      viewer={uid}
      notice={notice}
      documents={documentRows}
      revisions={revisions}
      drafts={(drafts.data ?? []) as WriterDraft[]}
      unavailable={Boolean(documents.error || revisionMeta.error || bodies.error || drafts.error)}
    />
  </Shell>;
}
