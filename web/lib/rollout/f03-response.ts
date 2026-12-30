import {
  addDays, englandWalesHolidays, isEnglandWorkingDay, isIsoDate, isIsoDateTime,
  londonParts, londonWallTimeToUtc, safeText, workingDayOnOrAfter
} from './shared.ts';

export interface ResponseCalendar {
  id?: string;
  version?: number;
  startHour?: number;
  endHour?: number;
  nextDayHour?: number;
  holidays?: string[];
  timezone?: string;
}

export type ResponseState = 'open' | 'acknowledged' | 'responded' | 'breached' | 'excluded';
export type ResponseEventName = 'response.due' | 'response.due_soon' | 'response.breached' | 'response.acknowledged'
  | 'response.responded' | 'response.reopened' | 'response.excluded' | 'response.duplicate_receipt' | 'response.snoozed';

export interface ResponseEvent {
  name: ResponseEventName;
  at: string;
  threshold?: '60m' | 'breach';
}

export interface ResponseObligation {
  id: string;
  enquiryId: string;
  receiptRef: string;
  receivedAt: string;
  dueAt: string | null;
  assignee: string | null;
  calendarId: string;
  calendarVersion: number;
  urgent: boolean;
  acknowledgedAt: string | null;
  firstResponseAt: string | null;
  evidenceRef: string | null;
  exclusionReason: string | null;
  state: ResponseState;
  snoozedUntil: string | null;
  revision: number;
  manualTriage?: boolean;
  warnings?: string[];
  notifications?: { dueSoon: boolean; breached: boolean };
  linkedFollowupId?: string | null;
}

export interface DeadlineResult {
  ok: boolean;
  dueAt: string | null;
  urgent: boolean;
  calendarId: string;
  calendarVersion: number;
  reason?: string;
  manualTriage?: boolean;
}

const calendarDefaults = {
  id: 'london-09-17', version: 1, startHour: 9, endHour: 17, nextDayHour: 10
};

function calendarConfig(calendar?: ResponseCalendar | null) {
  if (calendar === null) return null;
  const startHour = Number.isInteger(calendar?.startHour) ? calendar!.startHour! : calendarDefaults.startHour;
  const endHour = Number.isInteger(calendar?.endHour) ? calendar!.endHour! : calendarDefaults.endHour;
  const nextDayHour = Number.isInteger(calendar?.nextDayHour) ? calendar!.nextDayHour! : calendarDefaults.nextDayHour;
  if (startHour < 0 || endHour > 24 || startHour >= endHour || nextDayHour < 0 || nextDayHour > 24) return null;
  const holidays = new Set([...englandWalesHolidays, ...(calendar?.holidays ?? []).filter(isIsoDate)]);
  return {
    id: safeText(calendar?.id, 80) ?? calendarDefaults.id,
    version: Number.isInteger(calendar?.version) && calendar!.version! > 0 ? calendar!.version! : calendarDefaults.version,
    startHour, endHour, nextDayHour, holidays
  };
}

/** Compute the response deadline for one verified receipt. */
export function deadlineForEnquiry(receivedAt: string, calendar?: ResponseCalendar | null): DeadlineResult {
  if (!isIsoDateTime(receivedAt)) {
    return { ok: false, dueAt: null, urgent: true, calendarId: calendarDefaults.id, calendarVersion: calendarDefaults.version, reason: 'received_at_invalid' };
  }
  const config = calendarConfig(calendar);
  if (!config) {
    return { ok: false, dueAt: null, urgent: true, calendarId: safeText(calendar?.id, 80) ?? 'missing', calendarVersion: 0, reason: 'calendar_missing', manualTriage: true };
  }
  const local = londonParts(receivedAt);
  const urgent = local.hour > 16 || (local.hour === 16 && local.minute > 0);
  const working = isEnglandWorkingDay(local.date, config.holidays);
  let dueDate = local.date;
  let dueHour = config.endHour;
  let dueMinute = 0;

  if (!working) {
    dueDate = workingDayOnOrAfter(addDays(local.date, 1), config.holidays);
    dueHour = config.nextDayHour;
  } else if (local.hour < config.startHour) {
    // Arrived before opening on a working day: respond by 10:00 the same day.
    dueHour = config.nextDayHour;
  } else if (local.hour >= config.endHour) {
    dueDate = workingDayOnOrAfter(addDays(local.date, 1), config.holidays);
    dueHour = config.nextDayHour;
  }
  const dueAt = londonWallTimeToUtc(dueDate, dueHour, dueMinute);
  return { ok: true, dueAt, urgent, calendarId: config.id, calendarVersion: config.version };
}

export interface ResponseContext {
  receivedAt?: string;
  now?: string | Date;
  calendar?: ResponseCalendar | null;
  existing?: Partial<ResponseObligation> | null;
  assignee?: string | null;
  acknowledged?: boolean;
  firstResponse?: { at?: string; evidenceRef?: string; qualifying?: boolean; channel?: string } | null;
  call?: { at?: string; evidenceRef?: string } | null;
  deliveryFailed?: boolean;
  excludedReason?: string | null;
  snoozeUntil?: string | null;
  linkedFollowupId?: string | null;
  routineRemindersDue?: number;
  dryRun?: boolean;
  /** Re-run the clock for an existing obligation (scheduled deadline pass). */
  reevaluate?: boolean;
}

export interface ResponseResult {
  ok: boolean;
  blocked?: string;
  duplicate: boolean;
  unchanged: boolean;
  obligation: ResponseObligation | null;
  events: ResponseEvent[];
  warnings: string[];
  dryRun: boolean;
  routineRemindersDue: number;
}

/**
 * Create or refresh the single response obligation for an enquiry.
 * Idempotent by enquiry + receipt reference; a changed receipt for the same
 * enquiry never creates a second obligation.
 */
export function upsertResponse(
  enquiryId: string,
  receiptRef: string,
  calendarId: string,
  context: ResponseContext = {}
): ResponseResult {
  const cleanEnquiry = safeText(enquiryId, 120);
  const cleanReceipt = safeText(receiptRef, 160);
  const nowDate = context.now === undefined ? new Date() : new Date(context.now);
  const warnings: string[] = [];
  const empty = (blocked: string): ResponseResult => ({
    ok: false, blocked, duplicate: false, unchanged: true, obligation: null, events: [], warnings, dryRun: Boolean(context.dryRun), routineRemindersDue: context.routineRemindersDue ?? 0
  });
  if (!cleanEnquiry) return empty('enquiry_invalid');
  if (!cleanReceipt) return empty('receipt_ref_invalid');
  if (!Number.isFinite(nowDate.getTime())) return empty('now_invalid');
  const nowIso = nowDate.toISOString();
  const existing = context.existing ?? null;
  const reevaluate = context.reevaluate === true;

  if (existing && existing.receiptRef === cleanReceipt && !reevaluate) {
    return {
      ok: true, duplicate: true, unchanged: true, obligation: { ...(existing as ResponseObligation) },
      events: [], warnings, dryRun: Boolean(context.dryRun), routineRemindersDue: context.routineRemindersDue ?? 0
    };
  }

  const receivedAt = context.receivedAt ?? existing?.receivedAt;
  if (!receivedAt || !isIsoDateTime(receivedAt)) return empty('received_at_invalid');

  const calendar = context.calendar === undefined ? undefined : context.calendar;
  const deadline = deadlineForEnquiry(receivedAt, calendar);
  if (!deadline.ok) {
    if (deadline.reason === 'calendar_missing') {
      warnings.push('The response calendar is missing. Triage this enquiry manually and urgently.');
      const manual: ResponseObligation = {
        id: existing?.id ?? `response:${cleanEnquiry}`,
        enquiryId: cleanEnquiry,
        receiptRef: cleanReceipt,
        receivedAt,
        dueAt: existing?.dueAt ?? null,
        assignee: context.assignee ?? existing?.assignee ?? null,
        calendarId: safeText(calendarId, 80) ?? deadline.calendarId,
        calendarVersion: deadline.calendarVersion,
        urgent: true,
        acknowledgedAt: existing?.acknowledgedAt ?? null,
        firstResponseAt: existing?.firstResponseAt ?? null,
        evidenceRef: existing?.evidenceRef ?? null,
        exclusionReason: existing?.exclusionReason ?? null,
        state: existing?.state ?? 'open',
        snoozedUntil: existing?.snoozedUntil ?? null,
        revision: (existing?.revision ?? 0) + 1,
        manualTriage: true,
        warnings,
        notifications: existing?.notifications ?? { dueSoon: false, breached: false },
        linkedFollowupId: existing?.linkedFollowupId ?? context.linkedFollowupId ?? null
      };
      return {
        ok: true, duplicate: Boolean(existing), unchanged: false, obligation: manual,
        events: existing ? [] : [{ name: 'response.due', at: nowIso }],
        warnings, dryRun: Boolean(context.dryRun), routineRemindersDue: context.routineRemindersDue ?? 0
      };
    }
    return empty(deadline.reason ?? 'deadline_unavailable');
  }

  const events: ResponseEvent[] = [];
  const hasUpdate = Boolean(context.deliveryFailed || context.acknowledged || context.firstResponse || context.call
    || context.excludedReason || context.snoozeUntil || context.reevaluate);
  const duplicate = Boolean(existing);
  if (existing && !hasUpdate && !reevaluate) {
    // A different receipt for the same enquiry is a duplicate intake. Preserve
    // the first obligation and its original timestamp/deadline.
    const preserved: ResponseObligation = {
      ...(existing as ResponseObligation),
      notifications: existing.notifications ?? { dueSoon: false, breached: false },
      warnings: existing.warnings ?? []
    };
    events.push({ name: 'response.duplicate_receipt', at: nowIso });
    return {
      ok: true, duplicate: true, unchanged: true, obligation: preserved, events,
      warnings, dryRun: Boolean(context.dryRun), routineRemindersDue: context.routineRemindersDue ?? 0
    };
  }

  const notifications = existing?.notifications ?? { dueSoon: false, breached: false };
  let acknowledgedAt: string | null = existing?.acknowledgedAt ?? null;
  let firstResponseAt: string | null = existing?.firstResponseAt ?? null;
  let evidenceRef: string | null = existing?.evidenceRef ?? null;
  let exclusionReason: string | null = existing?.exclusionReason ?? null;
  let snoozedUntil: string | null = existing?.snoozedUntil ?? null;
  let reopened = false;

  const excluded = context.excludedReason ? safeText(context.excludedReason, 80) : null;
  if (excluded) exclusionReason = excluded;

  if (context.acknowledged && !acknowledgedAt) {
    acknowledgedAt = nowIso;
    events.push({ name: 'response.acknowledged', at: nowIso });
  }
  const call = context.call;
  if (call && (isIsoDateTime(call.at) || call.at === undefined) && safeText(call.evidenceRef, 200)) {
    firstResponseAt = isIsoDateTime(call.at) ? call.at : nowIso;
    evidenceRef = safeText(call.evidenceRef, 200);
    events.push({ name: 'response.responded', at: firstResponseAt });
  }
  const response = context.firstResponse;
  if (response) {
    const qualifying = response.qualifying !== false;
    const at = isIsoDateTime(response.at) ? response.at : nowIso;
    const ref = safeText(response.evidenceRef, 200);
    if (qualifying && ref) {
      if (!firstResponseAt) events.push({ name: 'response.responded', at });
      firstResponseAt = at;
      evidenceRef = ref;
    } else if (qualifying && !ref) {
      warnings.push('A response without delivery or conversation evidence does not stop the clock.');
    }
  }
  if (context.deliveryFailed) {
    if (firstResponseAt) {
      firstResponseAt = null;
      evidenceRef = null;
      reopened = true;
      events.push({ name: 'response.reopened', at: nowIso });
    } else {
      warnings.push('Delivery failed. The response clock remains open.');
    }
  }
  const requestedSnooze = isIsoDate(context.snoozeUntil) ? context.snoozeUntil : null;
  if (context.snoozeUntil !== undefined && !requestedSnooze) warnings.push('The snooze date is invalid and was not applied.');
  if (requestedSnooze) {
    snoozedUntil = requestedSnooze;
    events.push({ name: 'response.snoozed', at: nowIso });
    if (deadline.dueAt && `${requestedSnooze}T23:59:59Z` > deadline.dueAt) {
      warnings.push('The snooze crosses the response deadline. The original target is unchanged.');
    }
  }

  const nowMs = nowDate.getTime();
  const dueMs = Date.parse(deadline.dueAt!);
  const breached = nowMs > dueMs;
  const state: ResponseState = exclusionReason ? 'excluded'
    : firstResponseAt ? 'responded'
      : breached ? 'breached'
        : acknowledgedAt ? 'acknowledged' : 'open';

  events.unshift({ name: 'response.due', at: nowIso });
  if (!exclusionReason && !firstResponseAt) {
    const remaining = dueMs - nowMs;
    if (remaining > 0 && remaining <= 3_600_000 && !notifications.dueSoon) {
      notifications.dueSoon = true;
      events.push({ name: 'response.due_soon', at: nowIso, threshold: '60m' });
    }
    if (breached && !notifications.breached) {
      notifications.breached = true;
      events.push({ name: 'response.breached', at: nowIso, threshold: 'breach' });
    }
  }
  if (exclusionReason) events.push({ name: 'response.excluded', at: nowIso });
  if (reopened) {
    // Reopen keeps threshold events available for the reopened clock.
    notifications.breached = breached;
  }

  const obligation: ResponseObligation = {
    id: existing?.id ?? googleLikeId(cleanEnquiry),
    enquiryId: cleanEnquiry,
    receiptRef: cleanReceipt,
    receivedAt,
    dueAt: existing?.dueAt ?? deadline.dueAt,
    assignee: context.assignee ?? existing?.assignee ?? null,
    calendarId: existing?.calendarId ?? safeText(calendarId, 80) ?? deadline.calendarId,
    calendarVersion: existing?.calendarVersion ?? deadline.calendarVersion,
    urgent: existing?.urgent ?? deadline.urgent,
    acknowledgedAt,
    firstResponseAt,
    evidenceRef,
    exclusionReason,
    state,
    snoozedUntil,
    revision: (existing?.revision ?? 0) + 1,
    manualTriage: false,
    warnings,
    notifications,
    linkedFollowupId: context.linkedFollowupId ?? existing?.linkedFollowupId ?? null
  };
  return {
    ok: true, duplicate: false, unchanged: false, obligation, events: dedupeEvents(events), warnings,
    dryRun: Boolean(context.dryRun), routineRemindersDue: context.routineRemindersDue ?? 0
  };
}

/** Re-evaluate an existing obligation against a new clock, keeping prior alert flags. */
export function recheckResponse(existing: ResponseObligation, now: string | Date): ResponseResult {
  return upsertResponse(existing.enquiryId, existing.receiptRef, existing.calendarId, {
    existing, receivedAt: existing.receivedAt, now, reevaluate: true
  });
}

function googleLikeId(seed: string): string {
  // Deterministic UUID-shaped local id, derived from the enquiry id.
  let hash = 0n;
  for (const char of seed) hash = (hash * 131n + BigInt(char.charCodeAt(0))) & ((1n << 128n) - 1n);
  const hex = hash.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function dedupeEvents(events: ResponseEvent[]): ResponseEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    const key = event.name;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Urgent replies sort first by deadline, then received time, then id. */
export function sortResponseObligations(rows: ResponseObligation[]): ResponseObligation[] {
  return [...rows].sort((a, b) => {
    if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    const deadline = (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999');
    if (deadline) return deadline;
    const received = a.receivedAt.localeCompare(b.receivedAt);
    if (received) return received;
    return a.enquiryId.localeCompare(b.enquiryId);
  });
}

/** Short acknowledgement: known service, one useful question, next step. */
export function acknowledgementDraft(input: { contactName?: string | null; service?: string | null; question?: string | null }): string {
  const name = safeText(input.contactName, 80)?.split(/\s+/)[0] ?? 'there';
  const service = safeText(input.service, 80) ?? 'your project';
  const question = safeText(input.question, 200) ?? 'Which rooms are in scope, and what is your ideal completion date?';
  return `Hello ${name},\n\nThank you for your enquiry about ${service}. I have your note and will review it personally.\n\nOne useful question for now: ${question}\n\nNext step: I will confirm the right next meeting or site visit after reviewing your details. I will not promise a date or fee before that check.\n\nWith best wishes,\nOwn. Interior Design`;
}

export function isResponseUrgent(receivedAt: string): boolean {
  if (!isIsoDateTime(receivedAt)) return true;
  const local = londonParts(receivedAt);
  return local.hour > 16 || (local.hour === 16 && local.minute > 0);
}
