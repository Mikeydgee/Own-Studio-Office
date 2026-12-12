import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { studioSupabaseSettings } from './config.ts';

export async function sessionClient() {
  const { cookies } = await import('next/headers');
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
