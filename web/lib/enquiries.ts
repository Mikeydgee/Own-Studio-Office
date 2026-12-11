import 'server-only';
import { Pool } from 'pg';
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

export async function getEnquiries(): Promise<EnquirySummary[]> {
  const db = sourcePool();
  if (!db) return [];
  const { rows } = await db.query<EnquirySummary>(`
    select id, reference, contact_name, email, enquiry_type, status, received_at::text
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
  if (!db) return [];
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
  if (!db) return null;
  const { rows } = await db.query<Enquiry>(`
    select id, reference, contact_name, email, phone, enquiry_type, brief,
      status, received_at::text, company, account_status, account_match
    from own_studio_bridge.enquiry_feed where id = $1::uuid
  `, [id]);
  return rows[0] ?? null;
}
