import 'server-only';
import { Pool } from 'pg';
import { studioSupabaseSettings } from './config';
import { systemClient } from './supabase';
import type { Enquiry, EnquirySummary } from './studio';

let pool: Pool | undefined;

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
      connectionTimeoutMillis: 5_000,
      query_timeout: 6_000,
      statement_timeout: 5_000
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
    .select('id,reference,contact_name,email,enquiry_type,status,received_at,brief')
    .order('received_at', { ascending: false, nullsFirst: false }).limit(50);
  if (error) throw new Error('Enquiry feed unavailable');
  return (data ?? []) as EnquiryFeedRow[];
}

export async function getEnquiries(): Promise<EnquiryFeedRow[]> {
  const db = sourcePool();
  if (!db) return snapshotConfigured() ? snapshotEnquiries() : [];
  const { rows } = await db.query<EnquiryFeedRow>(`
    select id, reference, contact_name, email, enquiry_type, status, received_at::text, brief
    from own_studio_bridge.enquiry_feed
    order by enquiry_feed.received_at desc nulls last, id desc limit 50
  `);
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

/** The feed rows that the follow-up rules need. A feed outage makes no entries. */
export async function getEnquiryFollowupSources(): Promise<EnquiryFollowupRow[]> {
  const db = sourcePool();
  if (!db) {
    if (!snapshotConfigured()) return [];
    try {
      const { data, error } = await systemClient().from('studio_enquiry_feed')
        .select('id,contact_name,email,enquiry_type,brief,received_at')
        .order('received_at', { ascending: false, nullsFirst: false }).limit(100);
      if (error) return [];
      return (data ?? []) as EnquiryFollowupRow[];
    } catch {
      return [];
    }
  }
  try {
    const { rows } = await db.query<EnquiryFollowupRow>(`
      select id, contact_name, email, enquiry_type, brief, received_at::text
      from own_studio_bridge.enquiry_feed
      order by received_at desc nulls last, id desc limit 100
    `);
    return rows;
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
