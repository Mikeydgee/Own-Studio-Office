import 'server-only';
import { workerConfigured } from './config';
import { getEnquiries } from './enquiries';
import { londonToday } from './growth';
import { systemClient } from './supabase';

const clean = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');

/**
 * Every website enquiry becomes one lead, once. The source id is unique, so
 * repeated page loads, cron runs and a slow retry cannot make a second lead.
 * A lead John marks as "not a lead" stays out of the sync.
 */
export async function syncEnquiryLeads(today = londonToday()) {
  if (!workerConfigured()) return 0;
  try {
    const enquiries = await getEnquiries();
    if (!enquiries.length) return 0;
    const db = systemClient();
    const [existing, skips] = await Promise.all([
      db.from('studio_opportunities').select('source_enquiry_id')
        .not('source_enquiry_id', 'is', null).limit(1000),
      db.from('studio_enquiry_lead_skips').select('enquiry_id').limit(1000)
    ]);
    if (existing.error || skips.error) return 0;
    const seen = new Set((existing.data ?? []).map((row) => row.source_enquiry_id as string));
    const skipped = new Set((skips.data ?? []).map((row) => row.enquiry_id as string));

    let added = 0;
    for (const enquiry of enquiries) {
      if (seen.has(enquiry.id) || skipped.has(enquiry.id)) continue;
      const name = clean(enquiry.contact_name) || 'Website enquiry';
      const type = clean(enquiry.enquiry_type);
      const reference = clean(enquiry.reference);
      const leadName = `${name}${type ? ` · ${type}` : ''}`.slice(0, 120);
      const received = enquiry.received_at?.slice(0, 10);
      const sourceNote = `Website enquiry${reference ? ` ${reference}` : ''}${received ? ` · ${received}` : ''}`.slice(0, 200);
      const nextStep = `Reply to the ${type ? `${type.toLowerCase()} ` : ''}enquiry`.slice(0, 300);

      const { error } = await db.from('studio_opportunities').insert({
        name: leadName,
        channel: 'website',
        stage: 'new',
        value_pence: null,
        contact_name: name.slice(0, 120),
        source_note: sourceNote,
        next_step: nextStep,
        next_on: today,
        source_enquiry_id: enquiry.id
      });
      if (error) {
        // A concurrent sync may have inserted the same enquiry. That is safe.
        if (error.code === '23505') continue;
        continue;
      }
      added += 1;
      await db.from('studio_notifications').insert({
        event_key: `enquiry:${enquiry.id}`,
        kind: 'new_enquiry',
        payload: { name, reference }
      }).then(() => undefined, () => undefined);
    }
    return added;
  } catch {
    // A feed or database problem never stops the page or the worker.
    return 0;
  }
}
