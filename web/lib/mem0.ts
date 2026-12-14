/**
 * Mem0 memory for Michael's chat.
 *
 * The chat writes one clean fact per reply with `infer: false`. Mem0 stores it
 * verbatim, so no second extraction can add noise. A fact is scoped to the
 * owner, to Michael and to this app. Open questions stay in Supabase because
 * they are errands, not memories.
 */

export interface Mem0Settings {
  apiKey: string;
  baseUrl: string;
}

export interface Mem0Request {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export const mem0AgentId = 'michael';
export const mem0AppId = 'own-studio-desk';
export const mem0FactLimit = 6;
export const mem0MinScore = 0.3;

const cleanId = (value: string) => value.trim().slice(0, 100);

/** The key can come from the Vercel Marketplace or the Desk settings. */
export function mem0Settings(env: Record<string, string | undefined>): Mem0Settings | null {
  const apiKey = env.MEM0_API_KEY?.trim() || env.OWN_DESK_AGENT_STORE_MEM0_API_KEY?.trim();
  if (!apiKey) return null;
  const raw = env.OWN_DESK_AGENT_STORE_MEM0_BASE_URL?.trim() || 'https://api.mem0.ai';
  try {
    const url = new URL(raw);
    // The key goes only to Mem0's own API.
    if (url.protocol !== 'https:' || url.hostname !== 'api.mem0.ai' ||
        url.username || url.password || url.search || url.hash) return null;
    return { apiKey, baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}` };
  } catch {
    return null;
  }
}

export function mem0AddRequest(
  settings: Mem0Settings, ownerId: string, fact: string, messageId: string
): Mem0Request {
  return {
    url: `${settings.baseUrl}/v3/memories/add/`,
    headers: {
      Authorization: `Token ${settings.apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: {
      messages: [{ role: 'user', content: fact }],
      user_id: cleanId(ownerId) || 'studio-owner',
      agent_id: mem0AgentId,
      app_id: mem0AppId,
      infer: false,
      metadata: { kind: 'fact', source: 'chat', message_id: messageId }
    }
  };
}

export function mem0SearchRequest(
  settings: Mem0Settings, ownerId: string, query: string
): Mem0Request | null {
  const text = query.replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!text) return null;
  return {
    url: `${settings.baseUrl}/v3/memories/search/`,
    headers: {
      Authorization: `Token ${settings.apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: {
      query: text,
      top_k: mem0FactLimit,
      filters: {
        AND: [
          { user_id: cleanId(ownerId) || 'studio-owner' },
          { agent_id: mem0AgentId },
          { app_id: mem0AppId }
        ]
      }
    }
  };
}

interface Mem0Match { id: string | null; text: string; score: number | null; kind: string | null }

const normalFact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function readMem0Matches(data: unknown): Mem0Match[] {
  const list = Array.isArray(data) ? data
    : data && typeof data === 'object' && Array.isArray((data as { results?: unknown }).results)
      ? (data as { results: unknown[] }).results
      : [];
  const out: Mem0Match[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const metadata = row.metadata && typeof row.metadata === 'object'
      ? row.metadata as Record<string, unknown> : null;
    const nested = row.data && typeof row.data === 'object'
      ? (row.data as { memory?: unknown }).memory : undefined;
    const text = typeof row.memory === 'string' ? row.memory : typeof nested === 'string' ? nested : '';
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!clean) continue;
    out.push({
      id: typeof row.id === 'string' ? row.id : null,
      text: clean,
      score: typeof row.score === 'number' ? row.score : null,
      kind: metadata && typeof metadata.kind === 'string' ? metadata.kind : null
    });
  }
  return out;
}

/** Keeps only strong, fact-shaped hits and removes repeats. */
export function readMem0Facts(data: unknown): string[] {
  const out: string[] = [];
  for (const match of readMem0Matches(data)) {
    if (match.kind && match.kind !== 'fact') continue;
    if (match.score !== null && match.score < mem0MinScore) continue;
    if (!out.some((fact) => fact.toLowerCase() === match.text.toLowerCase())) out.push(match.text);
    if (out.length >= mem0FactLimit) break;
  }
  return out;
}

/** The Mem0 id of this exact fact, if the owner already has it. */
export function mem0FactId(data: unknown, fact: string): string | null {
  const wanted = normalFact(fact);
  if (!wanted) return null;
  for (const match of readMem0Matches(data)) {
    if (match.kind && match.kind !== 'fact') continue;
    if (match.id && normalFact(match.text) === wanted) return match.id;
  }
  return null;
}

export function readMem0Add(data: unknown): { ok: boolean; id: string | null } {
  const row = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const results = Array.isArray(row.results) ? row.results : [];
  const first = results[0] && typeof results[0] === 'object' ? results[0] as Record<string, unknown> : null;
  return {
    ok: row.status !== 'FAILED',
    id: first && typeof first.id === 'string' ? first.id : null
  };
}

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** Relevant facts for this message. A failure tells the caller to use the local journal. */
export async function recallFacts(
  settings: Mem0Settings, ownerId: string, query: string, fetcher: Fetcher = fetch
): Promise<{ ok: boolean; facts: string[] }> {
  const request = mem0SearchRequest(settings, ownerId, query);
  if (!request) return { ok: true, facts: [] };
  try {
    const response = await fetcher(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return { ok: false, facts: [] };
    return { ok: true, facts: readMem0Facts(await response.json()) };
  } catch {
    return { ok: false, facts: [] };
  }
}

/**
 * Stores one fact verbatim. `infer: false` keeps the text exact and immediate.
 * It checks for the same fact first, so a repeat is never added twice.
 */
export async function saveFact(
  settings: Mem0Settings, ownerId: string, fact: string, messageId: string, fetcher: Fetcher = fetch
): Promise<{ ok: boolean; id: string | null }> {
  const search = mem0SearchRequest(settings, ownerId, fact);
  if (!search) return { ok: false, id: null };
  try {
    const response = await fetcher(search.url, {
      method: 'POST',
      headers: search.headers,
      body: JSON.stringify(search.body),
      signal: AbortSignal.timeout(4000)
    });
    // If the check fails, keep the fact pending instead of risking a copy.
    if (!response.ok) return { ok: false, id: null };
    const existing = mem0FactId(await response.json(), fact);
    if (existing) return { ok: true, id: existing };
  } catch {
    return { ok: false, id: null };
  }
  const request = mem0AddRequest(settings, ownerId, fact, messageId);
  try {
    const response = await fetcher(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return { ok: false, id: null };
    return readMem0Add(await response.json());
  } catch {
    return { ok: false, id: null };
  }
}
