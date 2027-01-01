import 'server-only';
import { Pool } from 'pg';
import { studioSupabaseSettings } from './config';
import { systemClient } from './supabase';
import type { Enquiry, EnquirySummary } from './studio';
import { enquiryScanLimit, type EnquirySource } from './enquiry-ingestion';
import { createFeedCache, ENQUIRY_FEED_LIMITS } from './enquiry-feed-cache.ts';
import { textSearchFilters } from './search-target';

let pool: Pool | undefined;

// PERF-03: the external website feed is optional. Cache a good answer briefly
// and fall back to it when the bridge is slow or down.
const latestEnquiries = createFeedCache<EnquiryFeedRow[]>({
  ttlMs: ENQUIRY_FEED_LIMITS.cacheTtlMs,
  staleMs: ENQUIRY_FEED_LIMITS.staleMs
});
const latestFollowupSources = createFeedCache<EnquiryFollowupRow[]>({
  ttlMs: ENQUIRY_FEED_LIMITS.cacheTtlMs,
  staleMs: ENQUIRY_FEED_LIMITS.staleMs
});

export function clearEnquiryFeedCache() {
  latestEnquiries.clear();
  latestFollowupSources.clear();
}

function sourcePool() {
  const connectionString = process.env.OWN_SOURCE_DATABASE_URL;
  if (!connectionString) return undefined;
  if (!pool) {
    const parsed = new URL(connectionString);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') throw new Error('Invalid enquiry feed URL');
    // pg treats SSL query parameters as overrides. Keep certificate checks in force.
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.startsWith('ssl') || key === 'uselibpqcompat') parsed.searchParams.delete(key);
    }
    pool = new Pool({
      connectionString: parsed.href,
      ssl: { rejectUnauthorized: true, ...(process.env.OWN_SOURCE_CA_CERT ? { ca: process.env.OWN_SOURCE_CA_CERT } : {}) },
      max: 2,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: ENQUIRY_FEED_LIMITS.connectTimeoutMs,
      query_timeout: ENQUIRY_FEED_LIMITS.queryTimeoutMs,
      statement_timeout: ENQUIRY_FEED_LIMITS.statementTimeoutMs
    });
    // Idle client failures remain contained. Each request reports query failure.
    pool.on('error', () => {});
  }
  return pool;
}

/** True when the restricted bridge or the Desk's own enquiry snapshots can supply enquiries. */
export function enquiryFeedConfigured() {
  const { url, secretKey } = studioSupabaseSettings();
  return Boolean(process.env.OWN_SOURCE_DATABASE_URL || (url && secretKey));
}

const snapshotConfigured = () => {
  const { url, secretKey } = studioSupabaseSettings();
  return Boolean(url && secretKey);
};

export interface EnquiryFeedRow extends EnquirySummary {
  brief?: string | null;
}

async function snapshotEnquiries(): Promise<EnquiryFeedRow[]> {
  const { data, error } = await systemClient().from('studio_enquiry_feed')
    .select('id,reference,contact_name,email,enquiry_type,status,received_at,brief,source,utm_source,utm_medium,utm_campaign,utm_content,utm_term,referrer')
    .order('received_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false }).limit(50);
  if (error) throw new Error('Enquiry feed unavailable');
  return (data ?? []) as EnquiryFeedRow[];
}

export async function getEnquiries(): Promise<EnquiryFeedRow[]> {
  return latestEnquiries.read(async () => {
    const db = sourcePool();
    if (!db) return snapshotConfigured() ? snapshotEnquiries() : [];
    // GR-08: source fields are optional on the website bridge view.
    const { rows } = await db.query<EnquiryFeedRow>(`
      select id, reference, contact_name, email, enquiry_type, status, received_at::text, brief,
        nullif(btrim(to_jsonb(enquiry_feed)->>'source'), '') as source,
        nullif(btrim(to_jsonb(enquiry_feed)->>'utm_source'), '') as utm_source,
        nullif(btrim(to_jsonb(enquiry_feed)->>'utm_medium'), '') as utm_medium,
        nullif(btrim(to_jsonb(enquiry_feed)->>'utm_campaign'), '') as utm_campaign,
        nullif(btrim(to_jsonb(enquiry_feed)->>'utm_content'), '') as utm_content,
        nullif(btrim(to_jsonb(enquiry_feed)->>'utm_term'), '') as utm_term,
        nullif(btrim(to_jsonb(enquiry_feed)->>'referrer'), '') as referrer
      from own_studio_bridge.enquiry_feed
      order by enquiry_feed.received_at desc nulls last, id desc limit 50
    `);
    return rows;
  });
}

/** Search the already-authorized feed, before capping matches. The caller authenticates membership. */
export async function searchEnquiries(term: string): Promise<EnquirySummary[]> {
  const source = sourcePool();
  if (!source) {
    if (!snapshotConfigured()) return [];
    const { data, error } = await systemClient().from('studio_enquiry_feed')
      .select('id,reference,contact_name,email,enquiry_type,status,received_at,source,utm_source,utm_medium,utm_campaign,utm_content,utm_term,referrer')
      .or(textSearchFilters(term, ['contact_name','reference','email','enquiry_type','status']))
      .order('received_at', { ascending: false, nullsFirst: false }).limit(50);
    if (error) throw new Error('Enquiry history unavailable');
    return (data ?? []) as EnquirySummary[];
  }
  const { rows } = await source.query<EnquirySummary>(`
    select id, reference, contact_name, email, enquiry_type, status, received_at::text
    from own_studio_bridge.enquiry_feed
    where contact_name ilike $1 or reference ilike $1 or email ilike $1 or enquiry_type ilike $1 or status ilike $1
    order by enquiry_feed.received_at desc nulls last, id desc limit 50
  `, ['%' + term.replace(/[\\%_]/g, '\\$&') + '%']);
  return rows;
}

export function enquiryLeadSource(): EnquirySource {
  return process.env.OWN_SOURCE_DATABASE_URL ? 'bridge' : 'snapshot';
}

/** Sweep an immutable, unique key so null, backdated and tied dates are not skipped. */
export async function getEnquiryLeadPage(after: string | null): Promise<EnquirySummary[]> {
  const source = sourcePool();
  if (!source) {
    let query = systemClient().from('studio_enquiry_feed')
      .select('id,reference,contact_name,enquiry_type,received_at,source,utm_source,utm_medium,utm_campaign,utm_content,utm_term,referrer')
      .order('id', { ascending: true }).limit(enquiryScanLimit + 1);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error('Enquiry snapshot backlog unavailable');
    return (data ?? []).map((row) => ({ ...row, email: null, status: null }));
  }
  const { rows } = await source.query<EnquirySummary>(`
    select id, reference, contact_name, enquiry_type, received_at::text,
      null::text as email, null::text as status,
      nullif(btrim(to_jsonb(enquiry_feed)->>'source'), '') as source,
      nullif(btrim(to_jsonb(enquiry_feed)->>'utm_source'), '') as utm_source,
      nullif(btrim(to_jsonb(enquiry_feed)->>'utm_medium'), '') as utm_medium,
      nullif(btrim(to_jsonb(enquiry_feed)->>'utm_campaign'), '') as utm_campaign,
      nullif(btrim(to_jsonb(enquiry_feed)->>'utm_content'), '') as utm_content,
      nullif(btrim(to_jsonb(enquiry_feed)->>'utm_term'), '') as utm_term,
      nullif(btrim(to_jsonb(enquiry_feed)->>'referrer'), '') as referrer
    from own_studio_bridge.enquiry_feed
    where ($1::uuid is null or id > $1::uuid)
    order by id asc limit $2
  `, [after, enquiryScanLimit + 1]);
  return rows;
}

export interface EnquiryFollowupRow {
  id: string;
  contact_name: string | null;
  email: string | null;
  enquiry_type: string | null;
  brief: string | null;
  received_at: string | null;
}

async function loadEnquiryFollowupSources(): Promise<EnquiryFollowupRow[]> {
  const db = sourcePool();
  if (!db) {
    if (!snapshotConfigured()) return [];
    const { data, error } = await systemClient().from('studio_enquiry_feed')
      .select('id,contact_name,email,enquiry_type,brief,received_at')
      .order('received_at', { ascending: false, nullsFirst: false }).limit(100);
    if (error) throw new Error('Enquiry follow-up sources unavailable');
    return (data ?? []) as EnquiryFollowupRow[];
  }
  const { rows } = await db.query<EnquiryFollowupRow>(`
    select id, contact_name, email, enquiry_type, brief, received_at::text
    from own_studio_bridge.enquiry_feed
    order by received_at desc nulls last, id desc limit 100
  `);
  return rows;
}

/**
 * The feed rows that the follow-up rules need. Page renders share a brief
 * cache and keep a recent value when the bridge fails. The scheduled run is
 * strict: it reads fresh and throws so a missing feed is visible.
 */
export async function getEnquiryFollowupSources(strict = false): Promise<EnquiryFollowupRow[]> {
  if (strict) return loadEnquiryFollowupSources();
  try {
    return await latestFollowupSources.read(loadEnquiryFollowupSources);
  } catch {
    return [];
  }
}

export async function getEnquiry(id: string): Promise<Enquiry | null> {
  const db = sourcePool();
  if (!db) {
    if (!snapshotConfigured()) return null;
    const { data, error } = await systemClient().from('studio_enquiry_feed')
      .select('id,reference,contact_name,email,phone,enquiry_type,brief,status,received_at,company,account_status,account_match')
      .eq('id', id).maybeSingle();
    if (error) throw new Error('Enquiry feed unavailable');
    return (data as Enquiry | null) ?? null;
  }
  const { rows } = await db.query<Enquiry>(`
    select id, reference, contact_name, email, phone, enquiry_type, brief,
      status, received_at::text, company, account_status, account_match
    from own_studio_bridge.enquiry_feed where id = $1::uuid
  `, [id]);
  return rows[0] ?? null;
}
