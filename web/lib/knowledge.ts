export const documentKinds = {
  policy: 'Company policy',
  terms: 'Terms and conditions',
  process: 'Process',
  template: 'Email or document template',
  guide: 'Guide'
} as const;

export type DocumentKind = keyof typeof documentKinds;

export const documentStatuses = {
  needs_review: 'Needs review',
  approved: 'Approved for general use',
  rejected: 'Rejected'
} as const;

export interface KnowledgeDocument {
  id: string;
  title: string;
  kind: DocumentKind;
  status: keyof typeof documentStatuses;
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
  status: 'needs_review' | 'approved' | 'rejected' | 'superseded';
  submitted_by: string | null;
  submitted_at: string;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
}

export const isDocumentKind = (value: string): value is DocumentKind => Object.hasOwn(documentKinds, value);

export function revisionsFor(documentId: string, revisions: DocumentRevision[]) {
  return revisions.filter((revision) => revision.document_id === documentId)
    .sort((a, b) => b.revision - a.revision);
}

/** The body in general use. A pending revision is not visible to agents. */
export function approvedBody(document: KnowledgeDocument, revisions: DocumentRevision[]) {
  return revisions.find((revision) => revision.document_id === document.id
    && revision.revision === document.version && revision.status === 'approved')?.body ?? null;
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

export function knowledgeDate(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
  }).format(new Date(value));
}
