import { readRows } from './reads.ts';
import {
  recheckResponse, upsertResponse, type ResponseEvent, type ResponseObligation, type ResponseState
} from './f03-response.ts';

export interface ResponseDeadlineAlert {
  enquiryId: string;
  threshold: '60m' | 'breach';
  eventKey: string;
}

export interface ResponseObligationRow {
  id: string;
  enquiry_id: string;
  followup_id?: string | null;
  received_at: string;
  due_at: string | null;
  assignee?: string | null;
  calendar_id?: string | null;
  calendar_version?: number | null;
  urgent?: boolean | null;
  state: ResponseState;
  acknowledged_at?: string | null;
  first_response_at?: string | null;
  evidence_ref?: string | null;
  exclusion_reason?: string | null;
  revision?: number | null;
  notified_due_soon_at?: string | null;
  notified_breached_at?: string | null;
}

export interface RefreshResponsesResult {
  created: number;
  updated: number;
  failed: number;
  alerts: ResponseDeadlineAlert[];
}

/** Map a stored obligation row to the pure F03 model, keeping persisted alert flags. */
export function obligationFromRow(row: ResponseObligationRow): ResponseObligation {
  const enquiryId = String(row.enquiry_id);
  return {
    id: String(row.id), enquiryId, receiptRef: `enquiry:${enquiryId}`,
    receivedAt: String(row.received_at), dueAt: row.due_at ? String(row.due_at) : null,
    assignee: row.assignee ? String(row.assignee) : null,
    calendarId: String(row.calendar_id ?? 'london-09-17'), calendarVersion: Number(row.calendar_version ?? 1),
    urgent: Boolean(row.urgent),
    acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
    firstResponseAt: row.first_response_at ? String(row.first_response_at) : null,
    evidenceRef: row.evidence_ref ? String(row.evidence_ref) : null,
    exclusionReason: row.exclusion_reason ? String(row.exclusion_reason) : null,
    state: row.state ?? 'open', snoozedUntil: null, revision: Number(row.revision ?? 1),
    notifications: { dueSoon: Boolean(row.notified_due_soon_at), breached: Boolean(row.notified_breached_at) },
    linkedFollowupId: row.followup_id ? String(row.followup_id) : null
  };
}

const thresholds: Array<{ event: ResponseEvent['name']; threshold: ResponseDeadlineAlert['threshold'] }> = [
  { event: 'response.due_soon', threshold: '60m' },
  { event: 'response.breached', threshold: 'breach' }
];

async function emitThresholdAlerts(
  db: { from: (table: string) => any },
  enquiryId: string,
  events: ResponseEvent[]
): Promise<{ alerts: ResponseDeadlineAlert[]; failed: number }> {
  const alerts: ResponseDeadlineAlert[] = [];
  let failed = 0;
  for (const item of thresholds) {
    if (!events.some((event) => event.name === item.event && event.threshold === item.threshold)) continue;
    const eventKey = `response:${enquiryId}:${item.threshold}`;
    const { error } = await db.from('studio_notifications').upsert({
      event_key: eventKey, kind: 'response_alert', payload: { threshold: item.threshold, enquiry_id: enquiryId }
    }, { onConflict: 'event_key', ignoreDuplicates: true });
    if (error) failed += 1;
    else alerts.push({ enquiryId, threshold: item.threshold, eventKey });
  }
  return { alerts, failed };
}

/**
 * Scheduled F03 pass: add obligations for new enquiries, then re-evaluate every
 * live obligation so a deadline advances to breached and each threshold alerts
 * once. Returns counts only; alerts are stored in studio_notifications.
 */
export async function refreshResponseObligations(
  db: { from: (table: string) => any },
  now: string | Date = new Date()
): Promise<RefreshResponsesResult> {
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new Error('Response deadline clock is invalid');
  const nowIso = nowDate.toISOString();
  let created = 0;
  let updated = 0;
  let failed = 0;
  const alerts: ResponseDeadlineAlert[] = [];

  const feedResult = await db.from('studio_enquiry_feed')
    .select('id,received_at').not('received_at', 'is', null)
    .order('received_at', { ascending: false }).limit(50);
  const feed = readRows<{ id: string; received_at: string }>(feedResult, 50);
  if (feed.unavailable) failed += 1;
  if (!feed.unavailable && feed.rows.length) {
    const ids = feed.rows.map((row) => row.id);
    const existingResult = await db.from('studio_response_obligation').select('*').in('enquiry_id', ids);
    const existingRead = readRows<ResponseObligationRow>(existingResult, ids.length + 1);
    if (existingRead.unavailable || existingRead.capped) failed += 1;
    const existingIds = new Set(existingRead.rows.map((row) => String(row.enquiry_id)));
    for (const row of feed.rows) {
      if (existingIds.has(row.id)) continue;
      const result = upsertResponse(row.id, `cron:${row.id}`, 'london-09-17', { receivedAt: row.received_at, now: nowIso });
      if (!result.ok || !result.obligation?.dueAt) { failed += 1; continue; }
      const obligation = result.obligation;
      const emitted = await emitThresholdAlerts(db, row.id, result.events);
      alerts.push(...emitted.alerts);
      failed += emitted.failed;
      const { error } = await db.from('studio_response_obligation').insert({
        enquiry_id: row.id, received_at: obligation.receivedAt, due_at: obligation.dueAt,
        assignee: obligation.assignee, calendar_id: obligation.calendarId, calendar_version: obligation.calendarVersion,
        urgent: obligation.urgent, state: obligation.state, acknowledged_at: obligation.acknowledgedAt,
        first_response_at: obligation.firstResponseAt, evidence_ref: obligation.evidenceRef,
        exclusion_reason: obligation.exclusionReason, revision: obligation.revision,
        notified_due_soon_at: emitted.alerts.some((alert) => alert.threshold === '60m') ? nowIso : null,
        notified_breached_at: emitted.alerts.some((alert) => alert.threshold === 'breach') ? nowIso : null
      });
      if (error) { failed += 1; continue; }
      created += 1;
    }
  }

  const liveResult = await db.from('studio_response_obligation').select('*')
    .in('state', ['open', 'acknowledged', 'breached']).order('due_at', { ascending: true }).limit(500);
  const live = readRows<ResponseObligationRow>(liveResult, 500);
  if (live.unavailable || live.capped) failed += 1;
  for (const row of live.rows) {
    const existing = obligationFromRow(row);
    if (existing.exclusionReason || existing.firstResponseAt) continue;
    const result = recheckResponse(existing, nowIso);
    if (!result.ok || !result.obligation) { failed += 1; continue; }
    const obligation = result.obligation;
    const emitted = await emitThresholdAlerts(db, existing.enquiryId, result.events);
    alerts.push(...emitted.alerts);
    failed += emitted.failed;
    // Persist an alert timestamp only after its notification row was written, so a
    // failed alert is retried on the next scheduled pass.
    const notifiedDueSoonAt = emitted.alerts.some((alert) => alert.threshold === '60m')
      ? nowIso : row.notified_due_soon_at ?? null;
    const notifiedBreachedAt = emitted.alerts.some((alert) => alert.threshold === 'breach')
      ? nowIso : row.notified_breached_at ?? null;
    const { error } = await db.from('studio_response_obligation').update({
      due_at: obligation.dueAt, assignee: obligation.assignee, calendar_id: obligation.calendarId,
      calendar_version: obligation.calendarVersion, urgent: obligation.urgent, state: obligation.state,
      acknowledged_at: obligation.acknowledgedAt, first_response_at: obligation.firstResponseAt,
      evidence_ref: obligation.evidenceRef, exclusion_reason: obligation.exclusionReason,
      revision: obligation.revision, notified_due_soon_at: notifiedDueSoonAt,
      notified_breached_at: notifiedBreachedAt, updated_at: nowIso
    }).eq('id', row.id);
    if (error) { failed += 1; continue; }
    const changed = obligation.state !== row.state || obligation.dueAt !== row.due_at
      || notifiedDueSoonAt !== (row.notified_due_soon_at ?? null)
      || notifiedBreachedAt !== (row.notified_breached_at ?? null);
    if (changed) updated += 1;
  }
  return { created, updated, failed, alerts };
}
