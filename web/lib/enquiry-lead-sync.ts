import 'server-only';
import { enquiryLeadSource, getEnquiries, getEnquiryLeadPage } from './enquiries';
import { planEnquiryIngestion } from './enquiry-ingestion';
import { londonToday } from './growth';
import { systemClient } from './supabase';

/**
 * The scheduled worker is the sole writer. Recent rows stay quick to discover,
 * while a durable bounded sweep catches any imports beyond the newest 50.
 * Leads, notices and the compare-and-swap cursor commit in one transaction.
 */
export async function syncEnquiryLeads(today = londonToday()) {
  const db = systemClient();
  const source = enquiryLeadSource();
  const { data: cursor, error: cursorError } = await db.from('studio_enquiry_sync_state')
    .select('after_id,revision').eq('source', source).single();
  if (cursorError || !cursor) throw new Error('Enquiry sync cursor unavailable');
  const [latest, page] = await Promise.all([getEnquiries(), getEnquiryLeadPage(cursor.after_id)]);
  const plan = planEnquiryIngestion(latest, page);
  const { data, error } = await db.rpc('studio_ingest_enquiry_leads', {
    p_source: source,
    p_revision: cursor.revision,
    p_next_id: plan.next,
    p_rows: plan.rows,
    p_due_on: today
  });
  if (error || (data !== null && (!Number.isSafeInteger(data) || data < 0))) {
    throw new Error('Enquiry lead transaction failed');
  }
  // A concurrent worker won this scan and left a newer position intact.
  if (data === null) return { added: 0, scanned: 0, scanRemaining: null };
  return { added: data as number, scanned: plan.scanned, scanRemaining: plan.remaining };
}
