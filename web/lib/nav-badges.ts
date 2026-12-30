import 'server-only';
import { cache } from 'react';
import { sessionClient } from './supabase.ts';

/** Counts by menu key. Missing keys read as zero. */
export type NavBadges = Record<string, number>;

const empty: NavBadges = {};

/** One read per request, even when several parts of the shell ask. */
export const loadNavBadges = cache(async (): Promise<NavBadges> => {
  try {
    const db = await sessionClient();
    const { data, error } = await db.rpc('studio_nav_counts');
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return empty;
    const badges: NavBadges = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      const count = typeof value === 'number' ? Math.floor(value) : 0;
      if (count > 0) badges[key] = count;
    }
    return badges;
  } catch {
    return empty;
  }
});
