export const documentKinds = {
  policy: 'Company policy',
  terms: 'Terms and conditions',
  process: 'Process',
  template: 'Email or document template',
  guide: 'Guide'
} as const;

export type DocumentKind = keyof typeof documentKinds;

export const documentKindKeys = Object.keys(documentKinds) as DocumentKind[];

export const documentStatuses = {
  needs_review: 'Needs review',
  approved: 'Approved for general use',
  rejected: 'Rejected'
} as const;

export type DocumentStatus = keyof typeof documentStatuses;

export const revisionStatuses = {
  needs_review: 'Needs review',
  approved: 'Approved',
  rejected: 'Rejected',
  superseded: 'Replaced by a newer version'
} as const;

export type RevisionStatus = keyof typeof revisionStatuses;

export interface KnowledgeDocument {
  id: string;
  title: string;
  kind: DocumentKind;
  status: DocumentStatus;
  version: number;
  review_note: string | null;
  source_task: string | null;
  submitted_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentRevision {
  id: string;
  document_id: string;
  revision: number;
  body: string;
  change_note: string;
  status: RevisionStatus;
  submitted_by: string | null;
  submitted_at: string;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
}

export interface WriterDraft {
  id: string;
  title: string;
  detail: string;
  status: 'queued' | 'running' | 'review' | 'failed';
  draft_sections?: { draft?: string } | null;
  result: string | null;
  created_at?: string | null;
}

export interface SourceTaskSummary {
  id: string;
  title: string;
  status?: string | null;
}

export const isDocumentKind = (value: string): value is DocumentKind => Object.hasOwn(documentKinds, value);

export const isKnowledgeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function revisionsFor(documentId: string, revisions: DocumentRevision[]) {
  return revisions.filter((revision) => revision.document_id === documentId)
    .sort((a, b) => b.revision - a.revision);
}

/** The revision currently approved for general use. */
export function approvedRevision(document: KnowledgeDocument, revisions: DocumentRevision[]) {
  return revisions.find((revision) => revision.document_id === document.id
    && revision.revision === document.version && revision.status === 'approved') ?? null;
}

/** The body in general use. A pending revision is not visible to agents. */
export function approvedBody(document: KnowledgeDocument, revisions: DocumentRevision[]) {
  return approvedRevision(document, revisions)?.body ?? null;
}

export function pendingRevision(documentId: string, revisions: DocumentRevision[]) {
  return revisions.find((revision) => revision.document_id === documentId && revision.status === 'needs_review') ?? null;
}

/** PERF-06: revision ids whose full body must be read for this page. */
export function knowledgeBodyIds(
  documents: KnowledgeDocument[],
  revisions: Array<Pick<DocumentRevision, 'id' | 'document_id' | 'revision' | 'status'>>,
  max = 300
): string[] {
  const ids = new Set<string>();
  const byDocument = new Map<string, Array<Pick<DocumentRevision, 'id' | 'document_id' | 'revision' | 'status'>>>();
  for (const revision of revisions) {
    const list = byDocument.get(revision.document_id) ?? [];
    list.push(revision);
    byDocument.set(revision.document_id, list);
  }
  for (const document of documents) {
    const list = byDocument.get(document.id) ?? [];
    const approved = list.find((revision) => revision.revision === document.version && revision.status === 'approved');
    if (approved) ids.add(approved.id);
    for (const revision of list) if (revision.status === 'needs_review') ids.add(revision.id);
    if (document.status !== 'approved') {
      const newest = [...list].sort((a, b) => b.revision - a.revision)[0];
      if (newest) ids.add(newest.id);
    }
  }
  return [...ids].slice(0, max);
}

export function knowledgeDate(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
  }).format(date);
}

/** A plain one-paragraph preview for list cards. Full text opens in the dialog. */
export function knowledgeExcerpt(text: string, max = 220) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function reviewReasonProblem(decision: string, note: string | null | undefined) {
  const text = String(note ?? '').trim();
  if (decision === 'reject' && text.length < 3) return 'Give a short reason for rejecting (3 to 800 characters).';
  if (text.length > 800) return 'Keep the note to 800 characters or fewer.';
  return null;
}

export interface KnowledgeCoverageRow {
  kind: DocumentKind;
  label: string;
  approved: number;
  waiting: number;
  state: 'covered' | 'awaiting' | 'missing';
  detail: string;
}

/**
 * Every document kind is a topic agents may need. Missing kinds are named so an
 * empty reference is never mistaken for "nothing to do".
 */
export function knowledgeCoverage(documents: KnowledgeDocument[], revisions: DocumentRevision[] = []): KnowledgeCoverageRow[] {
  const docs = new Map(documents.map((document) => [document.id, document]));
  const waiting = new Set<string>();
  for (const revision of revisions) {
    if (revision.status === 'needs_review' && docs.has(revision.document_id)) waiting.add(revision.document_id);
  }
  for (const document of documents) {
    if (document.status === 'needs_review' && !revisions.some((revision) => revision.document_id === document.id)) waiting.add(document.id);
  }
  return documentKindKeys.map((kind) => {
    const ofKind = documents.filter((document) => document.kind === kind);
    const approved = ofKind.filter((document) => document.status === 'approved').length;
    const pending = ofKind.filter((document) => waiting.has(document.id)).length;
    const label = documentKinds[kind];
    const noun = label.toLowerCase();
    if (approved > 0) {
      return {
        kind, label, approved, waiting: pending, state: 'covered',
        detail: `${approved} approved ${approved === 1 ? 'document' : 'documents'} in use by agents.${pending > 0 ? ` ${pending} waiting for approval.` : ''}`
      };
    }
    if (pending > 0) {
      return {
        kind, label, approved, waiting: pending, state: 'awaiting',
        detail: `No approved ${noun} yet. ${pending} waiting for the owner. Agents have no approved reference for this topic.`
      };
    }
    return {
      kind, label, approved, waiting: 0, state: 'missing',
      detail: `No approved ${noun}. Agents have no approved reference for this topic.`
    };
  });
}

export interface KnowledgeCounts {
  approved: number;
  waiting: number;
  pending: number;
  covered: number;
  uncovered: number;
}

export function knowledgeCounts(documents: KnowledgeDocument[], revisions: DocumentRevision[]): KnowledgeCounts {
  const coverage = knowledgeCoverage(documents, revisions);
  const docIds = new Set(documents.map((document) => document.id));
  return {
    approved: documents.filter((document) => document.status === 'approved').length,
    waiting: revisions.filter((revision) => revision.status === 'needs_review' && docIds.has(revision.document_id)).length,
    pending: documents.filter((document) => document.status !== 'approved').length,
    covered: coverage.filter((row) => row.state === 'covered').length,
    uncovered: coverage.filter((row) => row.state === 'missing').length
  };
}

export interface NextStep {
  text: string;
  action: 'read' | 'review' | 'approve' | 'revise' | null;
  label: string | null;
}

/** One plain next step for a document card, by role. */
export function documentNextStep(document: KnowledgeDocument, revisions: DocumentRevision[], owner: boolean): NextStep {
  const pending = pendingRevision(document.id, revisions);
  if (document.status === 'approved') {
    if (pending) {
      return owner
        ? {
          text: `Revision ${pending.revision} is waiting for your decision. Agents still use version ${document.version}.`,
          action: 'review', label: 'Review revision'
        }
        : {
          text: pending.submitted_by ? `A revision is waiting for the owner. Agents still use version ${document.version}.` : `Revision ${pending.revision} is waiting for the owner. Agents still use version ${document.version}.`,
          action: null, label: null
        };
    }
    return {
      text: `In use by agents at version ${document.version}.`,
      action: 'revise', label: 'Propose a revision'
    };
  }
  if (document.status === 'needs_review') {
    return owner
      ? { text: 'Waiting for your approval. Agents cannot use it until you approve it.', action: 'review', label: 'Review document' }
      : { text: 'Waiting for the owner’s approval. Agents cannot use it yet.', action: null, label: null };
  }
  if (document.version > 0) {
    return {
      text: `Rejected. Agents still use version ${document.version}. Propose a revision to try again.`,
      action: 'revise', label: 'Propose a revision'
    };
  }
  return {
    text: owner
      ? 'Rejected. No approved copy exists. Propose a revision and resubmit, or leave it closed.'
      : 'Rejected by the owner. No approved copy exists. You can revise it and resubmit.',
    action: 'revise', label: 'Propose a revision'
  };
}

export interface ReviewImpact {
  approved: DocumentRevision | null;
  isNew: boolean;
  affected: string;
  blocked: string;
  approveLabel: string;
}

/** Plain words about what an approval or rejection changes for agents. */
export function reviewImpact(document: KnowledgeDocument, revision: DocumentRevision, revisions: DocumentRevision[]): ReviewImpact {
  const approved = approvedRevision(document, revisions);
  const isNew = !approved || document.version === 0;
  if (isNew) {
    return {
      approved,
      isNew: true,
      affected: `Adds the first approved ${documentKinds[document.kind].toLowerCase()} to the reference every agent reads.`,
      blocked: 'Agents have no approved copy of this document until you approve it.',
      approveLabel: 'Approve and add to agent reference'
    };
  }
  return {
    approved,
    isNew: false,
    affected: `Replaces version ${document.version} with revision ${revision.revision} for every agent. Version ${document.version} stays on record as replaced.`,
    blocked: `Agents keep using version ${document.version} until you decide.`,
    approveLabel: `Approve and replace version ${document.version}`
  };
}

export function revisionHeading(document: KnowledgeDocument, revision: DocumentRevision) {
  const isNew = revision.revision === 1 && document.version === 0 && document.status !== 'approved';
  return isNew ? 'New document · revision 1' : `Revision ${revision.revision} · replaces version ${document.version}`;
}

export interface DocumentOrigin {
  label: string;
  href: string | null;
  kind: 'decision' | 'gap' | 'writer' | 'manual';
}

/** Where a document came from, with the task it can be traced to. */
export function documentOrigin(
  document: Pick<KnowledgeDocument, 'source_task'>,
  sourceTasks: Record<string, SourceTaskSummary>
): DocumentOrigin {
  if (!document.source_task) return { label: 'Added directly by a team member', href: null, kind: 'manual' };
  const task = sourceTasks[document.source_task];
  const href = `/?task=${document.source_task}#review`;
  if (task && /^Knowledge gap:/i.test(task.title)) {
    return { label: `Knowledge gap request: ${task.title.replace(/^Knowledge gap:\s*/i, '')}`, href, kind: 'gap' };
  }
  if (task && /^Document the decision:/i.test(task.title)) {
    return { label: `Decision task: ${task.title.replace(/^Document the decision:\s*/i, '')}`, href, kind: 'decision' };
  }
  return { label: task ? `Writer job: ${task.title}` : 'Documentation writer draft', href, kind: 'writer' };
}

export const writerStatusLabels: Record<WriterDraft['status'], string> = {
  queued: 'Queued',
  running: 'Writing',
  review: 'Draft ready',
  failed: 'Needs attention'
};

const writerSourcePattern = /^Source task ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/im;

/** The decision task a forwarded writer job came from, when it names one. */
export function writerSourceTask(detail: string): string | null {
  const match = writerSourcePattern.exec(detail ?? '');
  return match ? match[1] : null;
}

export function writerJobBody(job: Pick<WriterDraft, 'draft_sections' | 'result'>) {
  return String(job.draft_sections?.draft || job.result || '').trim();
}

export function writerOrigin(job: Pick<WriterDraft, 'title' | 'detail'>) {
  const source = writerSourceTask(job.detail);
  if (/^Knowledge gap:/i.test(job.title)) {
    return { label: 'From a customer question gap', questionGap: true, sourceTask: source };
  }
  if (/^Document the decision:/i.test(job.title) || source) {
    return { label: 'From a decision task', questionGap: false, sourceTask: source };
  }
  return { label: 'Requested from Knowledge', questionGap: false, sourceTask: null };
}

export function writerDocumentTitle(job: Pick<WriterDraft, 'title'>) {
  return job.title
    .replace(/^Document the decision:\s*/i, '')
    .replace(/^Knowledge gap:\s*/i, '')
    .trim()
    .slice(0, 160) || 'Studio document';
}

export function writerNextStep(job: WriterDraft) {
  const body = writerJobBody(job);
  if (body) return 'Read the draft. Save it as a review document when it is ready for the owner.';
  if (job.status === 'failed') return 'The writer could not finish. Read the job in Today, or ask again from Knowledge.';
  if (job.status === 'queued') return 'Pat Mabaq has the job. The draft appears here when it is ready.';
  return 'Pat Mabaq is writing. The draft appears here when it is ready.';
}

export function writerDocumentKind(job: Pick<WriterDraft, 'title'>): DocumentKind {
  return /^Knowledge gap:/i.test(job.title) ? 'guide' : 'process';
}

export function authorLabel(userId: string | null | undefined, viewer: string, names: Record<string, string> = {}) {
  if (!userId) return 'Studio team';
  if (userId === viewer) return 'You';
  const email = names[userId]?.trim();
  return email || 'Studio team';
}

export const knowledgePanels = ['read', 'approve', 'reject', 'revise', 'add', 'ask', 'writer'] as const;
export type KnowledgePanel = (typeof knowledgePanels)[number];

export function isKnowledgePanel(value: string | null | undefined): value is KnowledgePanel {
  return (knowledgePanels as readonly string[]).includes(value ?? '');
}

export interface KnowledgeLinkState {
  document?: string | null;
  panel?: KnowledgePanel | null;
  writer?: string | null;
  notice?: string | null;
  anchor?: string | null;
}

/** Build a /knowledge URL with URL-backed dialog state. */
export function knowledgeHref(state: KnowledgeLinkState) {
  const query = new URLSearchParams();
  if (state.notice) query.set('notice', state.notice);
  if (state.document) query.set('document', state.document);
  if (state.panel) query.set('panel', state.panel);
  if (state.writer) query.set('writer', state.writer);
  const search = query.toString();
  return `/knowledge${search ? `?${search}` : ''}${state.anchor ? `#${state.anchor}` : ''}`;
}
