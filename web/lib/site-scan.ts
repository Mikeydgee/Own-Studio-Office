import 'server-only';
import { collectOwnSiteFindings } from './site-audit';
import { systemClient } from './supabase';

export async function runOwnSiteScan() {
  const db = systemClient();
  const { data: scan, error } = await db.rpc('studio_claim_site_scan');
  if (error) throw new Error('The site scan could not start');
  if (!scan) return 'recent';
  const findings = await collectOwnSiteFindings().catch(() => null);
  const { data: saved, error: finishError } = await db.rpc('studio_finish_site_scan', { scan, findings });
  if (!saved || finishError) throw new Error('The site scan could not record its result');
  return findings ? 'scanned' : 'scan-unavailable';
}
