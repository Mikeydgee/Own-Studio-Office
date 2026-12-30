import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { DESK_THEME_COOKIE, resolveDeskTheme } from './daybook/desk-theme';
import { AuthFrame } from './auth-frame';

export { Wordmark } from './auth-frame';

/**
 * The public and client page frame. Kept in its own module so sign-in,
 * booking, client and Q&A routes never load the signed-in workspace shell or
 * its client modules.
 */
export async function AuthShell({ layout = 'sheet', children }: { layout?: 'sheet' | 'page'; children: ReactNode }) {
  const theme = resolveDeskTheme((await cookies()).get(DESK_THEME_COOKIE)?.value);
  return <AuthFrame theme={theme} layout={layout}>{children}</AuthFrame>;
}
