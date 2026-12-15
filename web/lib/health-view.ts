export interface HealthDiagnostics {
  worker: boolean;
  chat: boolean;
  files: boolean;
}

/** Public callers learn only whether the Desk is up. Authorised callers get detail. */
export function healthBody(ok: boolean, diagnostics: HealthDiagnostics, authorized: boolean) {
  if (!authorized) return { ok };
  return { ok, ...diagnostics };
}
