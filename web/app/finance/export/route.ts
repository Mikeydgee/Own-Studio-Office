import { exportExpenseCsv, readExpenseCsvPage } from '../../../lib/finance-export';
import { londonToday } from '../../../lib/growth';
import { recordSessionTouch } from '../../../lib/session-touch';
import { sessionClient } from '../../../lib/supabase';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const db = await sessionClient();
  return exportExpenseCsv(request, {
    today: londonToday(),
    readClaims: async () => {
      const { data, error } = await db.auth.getClaims();
      if (error) return null;
      return data?.claims ?? null;
    },
    readActiveSession: async () => {
      const { data, error } = await db.rpc('studio_auth_session_active');
      if (error) throw new Error('Expense export session could not be checked');
      return data === true;
    },
    readEnabledRole: async (user) => {
      const { data, error } = await db.from('studio_members').select('role')
        .eq('user_id', user).eq('enabled', true).maybeSingle();
      if (error) throw new Error('Expense export owner could not be checked');
      return data?.role ?? null;
    },
    touchSession: () => recordSessionTouch(db),
    readPage: (scope) => readExpenseCsvPage(db, scope)
  });
}
