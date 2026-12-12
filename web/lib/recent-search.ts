import { searchKindLabels, type SearchResult } from './search.ts';

export const recentSearchLimit = 8;
export const recentSearchKey = 'studio-recent-search';

export type RecentItem = Pick<SearchResult, 'id' | 'kind' | 'title' | 'detail' | 'href'> & { at?: string | null };

function isRecent(value: unknown): value is RecentItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 200
    && typeof item.kind === 'string' && Object.hasOwn(searchKindLabels, item.kind)
    && typeof item.title === 'string' && item.title.length > 0 && item.title.length <= 300
    && typeof item.detail === 'string' && item.detail.length <= 500
    && typeof item.href === 'string' && item.href.startsWith('/') && !item.href.startsWith('//');
}

/** Read what the browser stored. Bad or old data is ignored, never thrown. */
export function parseRecent(raw: string | null): RecentItem[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter(isRecent).slice(0, recentSearchLimit);
  } catch {
    return [];
  }
}

/** The newest visit comes first, and one item appears only once. */
export function addRecent(list: RecentItem[], item: RecentItem): RecentItem[] {
  if (!isRecent(item)) return list;
  return [item, ...list.filter((row) => row.id !== item.id)].slice(0, recentSearchLimit);
}
