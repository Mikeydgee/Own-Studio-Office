import { createHash } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';

/**
 * A deterministic live Auth session id for a test user. The shared RLS gate
 * (studio_private.project_staff) requires a real row in auth.sessions, so test
 * harnesses create one before assuming an authenticated identity.
 */
export function testSessionId(sub: string, explicit?: string | null) {
  if (explicit) return explicit;
  const digest = createHash('sha256').update(`desk-test-session:${sub}`).digest('hex');
  return `60000000-0000-4000-8000-${digest.slice(0, 12)}`;
}

/**
 * Create the test user (if absent) and a live session row before switching to
 * the authenticated role. Returns the session id to place in the JWT claims.
 * Must be called as the test superuser (the helper resets the role first).
 */
export async function ensureTestSession(
  db: PGlite,
  sub: string | null | undefined,
  explicit?: string | null
) {
  if (!sub) return null;
  const id = testSessionId(sub, explicit);
  await db.exec('reset role');
  await db.query('insert into auth.users(id) values ($1) on conflict (id) do nothing', [sub]);
  await db.query(
    'insert into auth.sessions(id,user_id) values ($1,$2) on conflict (id) do nothing',
    [id, sub]
  );
  return id;
}
