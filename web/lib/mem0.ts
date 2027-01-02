/**
 * Mem0 memory for the whole desk.
 *
 * Every agent writes one clean fact per task or reply with `infer: false`, so
 * Mem0 stores it verbatim. A fact records the writer, area, subject and
 * approval state. Search is scoped to the owner and the app, not to one agent,
 * so every agent can read the shared memory.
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

export interface Mem0Context {
  agent: string;
  area: string;
  subject: string | null;
  subjectId: string | null;
  approval: string;
  source: string;
  sourceId: string | null;
}

export interface Mem0Memory {
  text: string;
  agent: string;
  area: string;
  subject: string | null;
  subjectId: string | null;
  approval: string;
  score: number | null;
}

export const mem0DefaultAgent = 'michael';
export const mem0AppId = 'own-studio-desk';
export const mem0FactLimit = 8;
export const mem0MinScore = 0.3;

const cleanId = (value: string) => value.trim().slice(0, 100);
const cleanAgent = (value: string | undefined) =>
  value && /^[a-z]{2,40}$/.test(value) ? value : mem0DefaultAgent;
const cleanLabel = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
const cleanArea = (value: string | undefined) =>
  value === 'customer' || value === 'document' || value === 'process' || value === 'automation'
    ? value : 'general';
const cleanApproval = (value: string | undefined) =>
  value === 'pending' || value === 'approved' || value === 'declined' ? value : 'none';
const cleanSource = (value: string | undefined) =>
  value === 'chat' || value === 'task' || value === 'handoff' || value === 'document' || value === 'approval'
    ? value : 'manual';
const cleanUuid = (value: string | null | undefined) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;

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
  settings: Mem0Settings, ownerId: string, fact: string, reference: string, context?: Mem0Context
): Mem0Request {
  const agent = cleanAgent(context?.agent);
  const area = cleanArea(context?.area);
  const approval = cleanApproval(context?.approval);
  const source = cleanSource(context?.source);
  const subject = context?.subject ? cleanLabel(context.subject) : null;
  const subjectId = cleanUuid(context?.subjectId);
  const sourceId = cleanUuid(context?.sourceId);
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
      agent_id: agent,
      app_id: mem0AppId,
      infer: false,
      metadata: {
        kind: 'fact',
        source,
        agent,
        area,
        approval,
        ...(subject ? { subject } : {}),
        ...(subjectId ? { subject_id: subjectId } : {}),
        ...(sourceId ? { source_id: sourceId } : {}),
        message_id: cleanId(reference)
      }
    }
  };
}

export function mem0SearchRequest(
  settings: Mem0Settings, ownerId: string, query: string, limit = mem0FactLimit
): Mem0Request | null {
  const text = query.replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!text) return null;
  const topK = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 50) : mem0FactLimit;
  return {
    url: `${settings.baseUrl}/v3/memories/search/`,
    headers: {
      Authorization: `Token ${settings.apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: {
      query: text,
      top_k: topK,
      // No agent filter: every agent can read the shared desk memory.
      filters: {
        AND: [
          { user_id: cleanId(ownerId) || 'studio-owner' },
          { app_id: mem0AppId }
        ]
      }
    }
  };
}

/** Removes one memory from Mem0 by its id. */
export function mem0DeleteRequest(settings: Mem0Settings, memoryId: string): Mem0Request | null {
  const id = memoryId.trim();
  if (!/^[A-Za-z0-9-]{1,100}$/.test(id)) return null;
  return {
    url: `${settings.baseUrl}/v1/memories/${encodeURIComponent(id)}/`,
    headers: {
      Authorization: `Token ${settings.apiKey}`,
      Accept: 'application/json'
    },
    body: {}
  };
}

interface Mem0Match {
  id: string | null;
  text: string;
  score: number | null;
  kind: string | null;
  agent: string | null;
  area: string | null;
  subject: string | null;
  subjectId: string | null;
  approval: string | null;
}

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
    const pick = (key: string) =>
      metadata && typeof metadata[key] === 'string' ? metadata[key] as string : null;
    const nested = row.data && typeof row.data === 'object'
      ? (row.data as { memory?: unknown }).memory : undefined;
    const text = typeof row.memory === 'string' ? row.memory : typeof nested === 'string' ? nested : '';
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!clean) continue;
    out.push({
      id: typeof row.id === 'string' ? row.id : null,
      text: clean,
      score: typeof row.score === 'number' ? row.score : null,
      kind: pick('kind'),
      agent: pick('agent') ?? (typeof row.agent_id === 'string' ? row.agent_id : null),
      area: pick('area'),
      subject: pick('subject'),
      subjectId: pick('subject_id'),
      approval: pick('approval')
    });
  }
  return out;
}

/** Strong, fact-shaped hits with their desk context, without repeats. */
export function readMem0Hits(data: unknown, limit = mem0FactLimit): Mem0Memory[] {
  const out: Mem0Memory[] = [];
  for (const match of readMem0Matches(data)) {
    if (match.kind && match.kind !== 'fact') continue;
    if (match.score !== null && match.score < mem0MinScore) continue;
    if (out.some((item) => item.text.toLowerCase() === match.text.toLowerCase())) continue;
    out.push({
      text: match.text,
      agent: match.agent && /^[a-z]{2,40}$/.test(match.agent) ? match.agent : mem0DefaultAgent,
      area: match.area === 'customer' || match.area === 'document' ||
        match.area === 'process' || match.area === 'automation' ? match.area : 'general',
      subject: match.subject,
      subjectId: match.subjectId,
      approval: match.approval === 'pending' || match.approval === 'approved' ||
        match.approval === 'declined' ? match.approval : 'none',
      score: match.score
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** The Mem0 id of this exact fact, if the desk already has it. */
export function mem0FactId(data: unknown, fact: string): string | null {
  const wanted = fact.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!wanted) return null;
  for (const match of readMem0Matches(data)) {
    if (match.kind && match.kind !== 'fact') continue;
    if (match.id && match.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === wanted) return match.id;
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

/** Relevant facts from every agent. A failure tells the caller to use the journal. */
export async function recallFacts(
  settings: Mem0Settings, ownerId: string, query: string, fetcher: Fetcher = fetch,
  options: { limit?: number } = {}
): Promise<{ ok: boolean; facts: Mem0Memory[] }> {
  const request = mem0SearchRequest(settings, ownerId, query, options.limit);
  if (!request) return { ok: true, facts: [] };
  try {
    const response = await fetcher(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return { ok: false, facts: [] };
    return { ok: true, facts: readMem0Hits(await response.json(), options.limit) };
  } catch {
    return { ok: false, facts: [] };
  }
}

/**
 * Stores one fact verbatim. `infer: false` keeps the text exact and immediate.
 * It checks for the same fact first, so a repeat is never added twice.
 */
export async function saveFact(
  settings: Mem0Settings, ownerId: string, fact: string, reference: string,
  context?: Mem0Context, fetcher: Fetcher = fetch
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
  const request = mem0AddRequest(settings, ownerId, fact, reference, context);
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

/** Deletes one fact from Mem0. A fact that is already gone counts as deleted. */
export async function deleteFact(
  settings: Mem0Settings, memoryId: string, fetcher: Fetcher = fetch
): Promise<{ ok: boolean }> {
  const request = mem0DeleteRequest(settings, memoryId);
  if (!request) return { ok: false };
  try {
    const response = await fetcher(request.url, {
      method: 'DELETE',
      headers: request.headers,
      signal: AbortSignal.timeout(4000)
    });
    return { ok: response.ok || response.status === 404 };
  } catch {
    return { ok: false };
  }
}
