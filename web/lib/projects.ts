import 'server-only';
import { Pool } from 'pg';
import type { Project } from './studio';

let pool: Pool | undefined;

export async function getProjects(): Promise<Project[]> {
  const connectionString = process.env.OWN_SOURCE_DATABASE_URL;
  if (!connectionString) return [];
  if (!pool) {
    const parsed = new URL(connectionString);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') throw new Error('Invalid project feed URL');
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
  const { rows } = await pool.query<Project>(`
    select reference, lane, stage, updated_at::text
    from own_studio_bridge.project_feed
    order by project_feed.updated_at desc nulls last, reference asc limit 50
  `);
  return rows;
}
