export const SIGNIN_EMAIL_COOKIE = {
  staff: 'desk_signin_email',
  client: 'desk_client_signin_email'
} as const;

export const SIGNIN_EMAIL_MAX_AGE = 15 * 60;

/** Lower-case and validate an email carried between sign-in steps. */
export function normalizeSigninEmail(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim().toLowerCase();
  if (value.length < 3 || value.length > 254) return null;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) ? value : null;
}

export function signinEmailCookieOptions(production: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: production,
    path: '/',
    maxAge: SIGNIN_EMAIL_MAX_AGE
  };
}
