import { requireMember } from '../../lib/access';
import {
  isKnowledgeId, knowledgeBodyIds, writerSourceTask, type DocumentRevision, type KnowledgeDocument,
  type SourceTaskSummary, type WriterDraft
} from '../../lib/knowledge';
import { Shell } from '../shell';
import { KnowledgeView } from './view';

export const dynamic = 'force-dynamic';

const DOCUMENT_PAGE = 250;
const DOCUMENT_PAGES = 4;
const REVISION_PAGE = 500;
const REVISION_PAGES = 4;
const BODY_LIMIT = 300;

type Db = Awaited<ReturnType<typeof requireMember>>['db'];
type RevisionMeta = Omit<DocumentRevision, 'body'>;

async function loadDocuments(db: Db) {
  const rows: KnowledgeDocument[] = [];
  let error = false;
  let incomplete = false;
  for (let page = 0; page < DOCUMENT_PAGES; page += 1) {
    const { data, error: readError } = await db.from('studio_documents')
      .select('id,title,kind,status,version,review_note,source_task,submitted_by,created_at,updated_at')
      .order('updated_at', { ascending: false }).order('id', { ascending: true })
      .range(page * DOCUMENT_PAGE, page * DOCUMENT_PAGE + DOCUMENT_PAGE - 1);
    if (readError) { error = true; break; }
    const pageRows = (data ?? []) as KnowledgeDocument[];
    rows.push(...pageRows);
    if (pageRows.length < DOCUMENT_PAGE) break;
    if (page === DOCUMENT_PAGES - 1) incomplete = true;
  }
  return { rows, error, incomplete };
}

/**
 * PERF-06: read revision metadata first, then the full text only for the
 * revisions this page shows (approved copy, waiting revisions, newest draft).
 */
async function loadRevisionMeta(db: Db) {
  const rows: RevisionMeta[] = [];
  let error = false;
  let incomplete = false;
  for (let page = 0; page < REVISION_PAGES; page += 1) {
    const { data, error: readError } = await db.from('studio_document_revisions')
      .select('id,document_id,revision,change_note,status,submitted_by,submitted_at,approved_by,approved_at,review_note')
      .order('submitted_at', { ascending: false }).order('id', { ascending: true })
      .range(page * REVISION_PAGE, page * REVISION_PAGE + REVISION_PAGE - 1);
    if (readError) { error = true; break; }
    const pageRows = (data ?? []) as RevisionMeta[];
    rows.push(...pageRows);
    if (pageRows.length < REVISION_PAGE) break;
    if (page === REVISION_PAGES - 1) incomplete = true;
  }
  return { rows, error, incomplete };
}

async function loadRevisionBodies(db: Db, documents: KnowledgeDocument[], meta: RevisionMeta[]) {
  const bodyIds = knowledgeBodyIds(documents, meta, BODY_LIMIT);
  if (bodyIds.length === 0) return { bodies: new Map<string, string>(), error: false };
  const { data, error } = await db.from('studio_document_revisions')
    .select('id,body').in('id', bodyIds).limit(bodyIds.length);
  const bodies = new Map(((data ?? []) as { id: string; body: string }[]).map((row) => [row.id, row.body]));
  return { bodies, error: Boolean(error) };
}

async function loadWriterJobs(db: Db) {
  const { data, error, count } = await db.from('studio_tasks')
    .select('id,title,detail,status,draft_sections,result,created_at', { count: 'exact' })
    .eq('agent', 'iris').neq('status', 'done').order('created_at', { ascending: false }).limit(20);
  return {
    drafts: (data ?? []) as WriterDraft[],
    total: typeof count === 'number' ? count : (data ?? []).length,
    error: Boolean(error)
  };
}

// Author names are a convenience. The member-scoped directory RPC returns only
// studio members, so this never reads client Auth users through the service role.
function authorNamesFromDirectory(data: unknown, userIds: string[], error?: unknown): Record<string, string> {
  if (error) return {};
  const unique = [...new Set(userIds.filter(Boolean))].slice(0, 40);
  if (unique.length === 0) return {};
  const names: Record<string, string> = {};
  for (const member of (data ?? []) as { user_id?: string; email?: string }[]) {
    if (member.user_id && unique.includes(member.user_id) && typeof member.email === 'string' && member.email.trim()) {
      names[member.user_id] = member.email.trim().toLowerCase();
    }
  }
  return names;
}

export default async function Knowledge({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner, uid, email } = await requireMember();
  const { notice } = await searchParams;
  // Wave 1 loads the directory with the documents so author names never wait
  // on a second serial round trip.
  const [documents, meta, writer, directory] = await Promise.all([
    loadDocuments(db),
    loadRevisionMeta(db),
    loadWriterJobs(db),
    db.rpc('studio_account_directory')
  ]);
  // Wave 2 reads only the revision bodies this page shows.
  const bodyResult = meta.error
    ? { bodies: new Map<string, string>(), error: false }
    : await loadRevisionBodies(db, documents.rows, meta.rows);
  const revisions: DocumentRevision[] = meta.rows.map((row) => ({ ...row, body: bodyResult.bodies.get(row.id) ?? '' }));
  const revisionsError = meta.error || bodyResult.error;

  // Load the tasks documents were created from so provenance links can name them.
  const taskIds = [...new Set([
    ...documents.rows.map((document) => document.source_task).filter((id): id is string => isKnowledgeId(id)),
    ...writer.drafts.map((draft) => writerSourceTask(draft.detail)).filter((id): id is string => isKnowledgeId(id))
  ])].slice(0, 100);
  const sourceTasks: Record<string, SourceTaskSummary> = {};
  if (taskIds.length > 0) {
    const { data } = await db.from('studio_tasks').select('id,title,status').in('id', taskIds).limit(100);
    for (const task of (data ?? []) as SourceTaskSummary[]) sourceTasks[task.id] = task;
  }

  const authorIds = [
    ...documents.rows.map((document) => document.submitted_by),
    ...revisions.flatMap((revision) => [revision.submitted_by, revision.approved_by])
  ].filter((id): id is string => isKnowledgeId(id));
  const authorNames = authorNamesFromDirectory(directory.data, authorIds, directory.error);

  return <Shell active="knowledge" owner={owner} email={email}>
    <KnowledgeView
      owner={owner}
      viewer={uid}
      notice={notice}
      documents={documents.rows}
      revisions={revisions}
      drafts={writer.drafts}
      draftsTotal={writer.total}
      sourceTasks={sourceTasks}
      authorNames={authorNames}
      documentsError={documents.error}
      revisionsError={revisionsError}
      draftsError={writer.error}
      documentsIncomplete={documents.incomplete}
      revisionsIncomplete={meta.incomplete}
    />
  </Shell>;
}
