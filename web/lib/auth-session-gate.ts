export interface SessionCheckClient {
  rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }>;
}

export interface SessionCheckHooks {
  onError?: (error: unknown) => Promise<unknown> | unknown;
  onDenied?: () => Promise<unknown> | unknown;
}

async function runHook<T>(hook: ((value: T) => Promise<unknown> | unknown) | undefined, value: T) {
  if (!hook) return;
  try {
    await hook(value);
  } catch {
    // Logging must never change the fail-closed session result.
  }
}

/**
 * Check the live Auth session. Missing or malformed claims, RPC errors,
 * exceptions and any result other than true deny access.
 */
export async function checkSessionActive(
  db: SessionCheckClient,
  sessionId: unknown,
  hooks: SessionCheckHooks = {}
): Promise<boolean> {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return false;
  try {
    const { data, error } = await db.rpc('studio_auth_session_active');
    if (error) {
      await runHook(hooks.onError, error);
      return false;
    }
    if (data === true) return true;
    if (data === false) {
      await runHook(hooks.onDenied, undefined);
      return false;
    }
    await runHook(hooks.onError, new Error('Session check returned no decision'));
    return false;
  } catch (error) {
    await runHook(hooks.onError, error);
    return false;
  }
}
