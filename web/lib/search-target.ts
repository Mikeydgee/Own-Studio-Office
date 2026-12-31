import { searchKindOrder, type SearchKind } from './search.ts';

export type SearchScope = SearchKind | 'all';
const ownerKinds = new Set<SearchKind>(['customer', 'question', 'followup', 'quote', 'lead']);
export const visibleSearchKinds = (owner: boolean) => searchKindOrder.filter((kind) => owner || !ownerKinds.has(kind));

export function searchScope(value: unknown, owner: boolean): SearchScope {
  return typeof value === 'string' && visibleSearchKinds(owner).includes(value as SearchKind) ? value as SearchKind : 'all';
}

export const scopeAllows = (scope: SearchScope, kind: SearchKind) => scope === 'all' || scope === kind;

const recordKinds = ['question', 'followup', 'document', 'template', 'quote', 'note', 'lead'] as const;
type RecordKind = typeof recordKinds[number];
export const isRecordTargetKind = (value: unknown): value is RecordKind =>
  typeof value === 'string' && recordKinds.includes(value as RecordKind);

export function searchRecordTarget(kind: RecordKind, id: string, revision?: number) {
  const version = (kind === 'document' || kind === 'template') && Number.isSafeInteger(revision) && revision! > 0
    ? `?revision=${revision}` : '';
  return `/records/${kind}/${encodeURIComponent(id)}${version}`;
}

/** PostgREST value is quoted for its grammar, and LIKE wildcards remain literal. */
export function textSearchFilters(term: string, fields: readonly string[]) {
  const pattern = JSON.stringify(`%${term.trim().replace(/[\\%_*]/g, '\\$&')}%`);
  return fields.map((field) => `${field}.ilike.${pattern}`).join(',');
}
