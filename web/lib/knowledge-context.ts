import 'server-only';
import { systemClient } from './supabase';

interface KnowledgeRow {
  title: string;
  kind: string;
  revision: number;
  body: string;
}

/**
 * Approved company documents for an agent prompt. Only the latest approved
 * revision of each document is used. The context stays small enough for every
 * draft, and a missing table or migration leaves drafting unchanged.
 */
export async function approvedKnowledge(limit = 6, maxChars = 6000): Promise<string> {
  const { data, error } = await systemClient().rpc('studio_search_documents', { term: '' });
  if (error || !Array.isArray(data)) return '';
  const parts: string[] = [];
  let used = 0;
  for (const row of (data as KnowledgeRow[]).slice(0, limit)) {
    const text = `${row.title} (${row.kind}, version ${row.revision})\n${row.body}`.trim();
    if (used + text.length > maxChars) break;
    parts.push(text);
    used += text.length + 2;
  }
  return parts.join('\n\n');
}
