import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { studioSupabaseSettings } from './config';

export async function sessionClient() {
  const store = await cookies();
  const { url, publishableKey } = studioSupabaseSettings();
  return createServerClient(url!, publishableKey!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (updates) => {
        try {
          for (const { name, value, options } of updates) store.set(name, value, { ...options, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
        } catch {
          // The request proxy refreshes cookies before rendering Server Components.
        }
      }
    }
  });
}

export function systemClient() {
  const { url, secretKey } = studioSupabaseSettings();
  return createClient(url!, secretKey!, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
}
