/** Keeps a post-sign-in destination on this site. Anything else falls back to Today. */
const SITE = 'https://studio.invalid';

function sameSitePath(value: unknown): string {
  if (typeof value !== 'string') return '/';
  const raw = value.trim();
  if (!raw || raw.length > 2000 || raw[0] !== '/' || raw.startsWith('//')) return '/';
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return '/';
  let url: URL;
  try { url = new URL(raw, SITE); } catch { return '/'; }
  if (url.origin !== SITE || url.pathname.startsWith('//')) return '/';
  let decoded: string;
  try { decoded = decodeURIComponent(url.pathname); } catch { return '/'; }
  if (decoded.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(decoded)) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}

export function safeNextPath(value: unknown): string {
  const target = sameSitePath(value);
  const path = new URL(target, SITE).pathname;
  if (path === '/sign-in' || path.startsWith('/sign-in/') || path === '/mfa' || path.startsWith('/mfa/')) return '/';
  if (path === '/api' || path.startsWith('/api/')) return '/';
  return target;
}

/** The page a request asked for. The MFA step carries its own next target. */
export function requestedNext(value: unknown): string {
  const target = sameSitePath(value);
  const url = new URL(target, SITE);
  if (url.pathname === '/mfa') return safeNextPath(url.searchParams.get('next'));
  return safeNextPath(target);
}

export function normalizeSignInEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export function signInPath(next: unknown, status?: string, email?: unknown): string {
  const target = safeNextPath(next);
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  if (target !== '/') query.set('next', target);
  const cleanEmail = normalizeSignInEmail(email);
  if (cleanEmail) query.set('email', cleanEmail);
  const search = query.toString();
  return search ? `/sign-in?${search}` : '/sign-in';
}

export function mfaPath(next: unknown): string {
  const target = safeNextPath(next);
  return target === '/' ? '/mfa' : `/mfa?next=${encodeURIComponent(target)}`;
}

/** Adds the browser fragment to a validated next path without breaking off-site checks. */
export function withLocationHash(next: unknown, hash: unknown): string {
  const target = safeNextPath(next);
  if (typeof hash !== 'string' || !hash.startsWith('#') || hash.length < 2 || hash.length > 200) return target;
  if (target.includes('#') || /[\\\u0000-\u001f\u007f]/.test(hash)) return target;
  return `${target}${hash}`;
}
