import { requireMember } from '../../lib/access';
import type { DocumentRevision, KnowledgeDocument } from '../../lib/knowledge';
import { Shell } from '../shell';
import { KnowledgeView, type WriterDraft } from './view';

export const dynamic = 'force-dynamic';

export default async function Knowledge({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner, uid } = await requireMember();
  const { notice } = await searchParams;
  const [documents, revisions, drafts] = await Promise.all([
    db.from('studio_documents')
      .select('id,title,kind,status,version,review_note,source_task,submitted_by,created_at,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    db.from('studio_document_revisions')
      .select('id,document_id,revision,body,change_note,status,submitted_by,submitted_at,approved_by,approved_at,review_note')
      .order('submitted_at', { ascending: false }).limit(500),
    db.from('studio_tasks').select('id,title,detail,status,draft_sections,result')
      .eq('agent', 'iris').neq('status', 'done').order('created_at', { ascending: false }).limit(20)
  ]);

  return <Shell active="knowledge" owner={owner}>
    <KnowledgeView
      owner={owner}
      viewer={uid}
      notice={notice}
      documents={(documents.data ?? []) as KnowledgeDocument[]}
      revisions={(revisions.data ?? []) as DocumentRevision[]}
      drafts={(drafts.data ?? []) as WriterDraft[]}
      unavailable={Boolean(documents.error || revisions.error || drafts.error)}
    />
  </Shell>;
}
