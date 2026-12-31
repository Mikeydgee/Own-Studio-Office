type GetHeader = (name: string) => string | null | undefined;
type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

function decodePlace(value: string | null | undefined) {
  const raw = value ?? '';
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/**
 * Select the fields stored for a session. Location headers are trusted only
 * when the request runs on Vercel, because other hosts pass client headers
 * through unchanged.
 */
export function sessionTouchPayload(get: GetHeader, onVercel: boolean) {
  const forwarded = get('x-forwarded-for')?.split(',')[0]?.trim();
  const place = (name: string) => onVercel ? decodePlace(get(name)) : '';
  return {
    p_user_agent: get('user-agent') ?? '',
    p_ip: forwarded || get('x-real-ip') || '',
    p_city: place('x-vercel-ip-city'),
    p_region: place('x-vercel-ip-country-region'),
    p_country: place('x-vercel-ip-country')
  };
}

/** Record session details. The SQL function throttles writes to once per 60 seconds. */
export async function recordSessionTouch(db: RpcClient) {
  try {
    const { headers } = await import('next/headers');
    const incoming = await headers();
    await db.rpc('studio_auth_session_touch', sessionTouchPayload(
      (name) => incoming.get(name),
      process.env.VERCEL === '1'
    ));
  } catch {
    // Session details are optional. Access still needs a live Auth session.
  }
}
