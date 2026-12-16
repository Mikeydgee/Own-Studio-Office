import { formatPounds, shiftDate } from './growth.ts';
import type { AutomaticFollowup, Followup } from './followups.ts';

export interface CompletedProject {
  id: string;
  title: string;
  client_name: string | null;
  location: string | null;
  completed_on: string | null;
}

export interface EnquirySource {
  id: string;
  contact_name: string | null;
  email?: string | null;
  enquiry_type: string | null;
  brief: string | null;
  received_at?: string | null;
}

export interface EnquiryStatusRow {
  enquiry_id: string;
  status: string;
  status_changed_at: string;
  quote_pence?: number | null;
  quote_sent_on?: string | null;
  /** The newest queued or sent proposal for this enquiry, when one exists. */
  quote_version?: number | null;
  quote_valid_until?: string | null;
  quote_total_pence?: number | null;
}

export interface AutomaticFollowupRefresh {
  id: string;
  detail: string;
  due_on: string;
}

export interface FollowupSources {
  projects: CompletedProject[];
  enquiries: EnquirySource[];
  pipeline: EnquiryStatusRow[];
}

/** At most this many automatic entries can sit in today's due list. */
export const automaticFollowupLimit = 5;
export const checkInAfterDays = 42;
export const reviewAskAfterDays = 56;
export const quietAfterDays: Record<'brief_sent' | 'quoted', number> = {
  brief_sent: 3,
  quoted: 5
};

const automaticKey = (source: string, sourceId: string, reason: string) =>
  `${source}:${sourceId}:${reason}`;

const isAutomatic = (row: Followup) => row.source === 'project' || row.source === 'enquiry';

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', timeZone: 'Europe/London'
});

const londonDay = (value: string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
};

const plainDate = (value: string) => dayFormat.format(new Date(`${value.slice(0, 10)}T12:00:00Z`));

const shorten = (value: string, max: number) =>
  value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;

const daysBetween = (from: string, to: string) =>
  Math.max(0, Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000));

const cleanName = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');

const detailText = (value: string) => value.slice(0, 500);

/** The version named in a quiet-quote nudge, or null for an older entry. */
const quoteVersionInDetail = (detail: string) => {
  const match = detail.match(/\(version (\d{1,3})(?:,|\))/);
  return match ? Number(match[1]) : null;
};

function quietNudgeDetail(status: EnquiryStatusRow, countedFrom: string, today: string) {
  const waited = daysBetween(countedFrom, today);
  const brief = status.status === 'brief_sent';
  const pence = status.quote_total_pence ?? status.quote_pence;
  const quote = !brief && pence != null ? `The ${formatPounds(pence)} quote` : 'The quote';
  // Name the stored document so the nudge points at the file that was sent.
  const document = !brief && status.quote_version
    ? ` (version ${status.quote_version}${status.quote_valid_until ? `, valid until ${plainDate(status.quote_valid_until)}` : ''})`
    : '';
  return detailText(`${brief ? 'The brief' : `${quote}${document}`} went out on ${plainDate(countedFrom)}. There has been no reply for ${waited} days. ${brief ? 'A short nudge may help.' : 'A short call may help.'}`);
}

/**
 * Refresh open automatic quiet nudges in place when a newer quote version has
 * been queued. Closed, contacted and snoozed entries stay as they are, so a
 * dismissed nudge is never reopened.
 */
export function refreshAutomaticFollowups(
  sources: FollowupSources,
  existing: Followup[],
  today: string
): AutomaticFollowupRefresh[] {
  const pipeline = new Map(sources.pipeline.map((row) => [row.enquiry_id, row]));
  const updates: AutomaticFollowupRefresh[] = [];
  for (const row of existing) {
    if (row.source !== 'enquiry' || row.reason !== 'quiet' || row.status !== 'open' || !row.source_id) continue;
    const status = pipeline.get(row.source_id);
    if (!status || status.status !== 'quoted' || !status.quote_version) continue;
    const currentVersion = quoteVersionInDetail(row.detail);
    if (currentVersion !== null && status.quote_version <= currentVersion) continue;
    const countedFrom = status.quote_sent_on ? londonDay(status.quote_sent_on) : londonDay(status.status_changed_at);
    if (!countedFrom) continue;
    const detail = quietNudgeDetail(status, countedFrom, today);
    if (detail === row.detail) continue;
    updates.push({ id: row.id, detail, due_on: shiftDate(countedFrom, quietAfterDays.quoted) });
  }
  return updates;
}

/**
 * Plan the automatic follow-ups that are missing. The same input returns an
 * empty list, and a closed entry stays closed because its source key is kept.
 */
export function planAutomaticFollowups(
  sources: FollowupSources,
  existing: Followup[],
  today: string
): AutomaticFollowup[] {
  const seen = new Set(existing
    .filter((row) => row.source_id)
    .map((row) => automaticKey(row.source, row.source_id!, row.reason)));
  const candidates: AutomaticFollowup[] = [];

  for (const project of sources.projects) {
    if (!project.completed_on?.trim()) continue;
    const completedOn = project.completed_on.slice(0, 10);
    const title = cleanName(project.title) || 'Project';
    const location = cleanName(project.location);
    const name = cleanName(project.client_name) || title;
    const checkKey = automaticKey('project', project.id, 'check_in');
    if (!seen.has(checkKey)) {
      seen.add(checkKey);
      candidates.push({
        source: 'project',
        source_id: project.id,
        reason: 'check_in',
        customer_name: name.slice(0, 120),
        customer_email: null,
        detail: detailText(`The ${title}${location ? ` in ${location}` : ''} was finished on ${plainDate(completedOn)}. Ask how it is settling in, and whether anything needs a small fix.`),
        due_on: shiftDate(completedOn, checkInAfterDays)
      });
    }
    const reviewKey = automaticKey('project', project.id, 'referral');
    if (!seen.has(reviewKey)) {
      seen.add(reviewKey);
      candidates.push({
        source: 'project',
        source_id: project.id,
        reason: 'referral',
        customer_name: name.slice(0, 120),
        customer_email: null,
        detail: detailText(`The ${title}${location ? ` in ${location}` : ''} was finished on ${plainDate(completedOn)}. Only send this if the client seems happy: ask for a short review or a referral.`),
        due_on: shiftDate(completedOn, reviewAskAfterDays)
      });
    }
  }

  const pipeline = new Map(sources.pipeline.map((row) => [row.enquiry_id, row]));

  for (const enquiry of sources.enquiries) {
    const name = cleanName(enquiry.contact_name) || 'Website enquiry';
    const status = pipeline.get(enquiry.id);

    if (!status) {
      const key = automaticKey('enquiry', enquiry.id, 'reply');
      if (seen.has(key)) continue;
      seen.add(key);
      const type = cleanName(enquiry.enquiry_type).toLowerCase();
      const asked = cleanName(enquiry.brief).replace(/[.!?]+$/, '');
      candidates.push({
        source: 'enquiry',
        source_id: enquiry.id,
        reason: 'reply',
        customer_name: name.slice(0, 120),
        customer_email: null,
        detail: detailText(`New ${type ? `${type} ` : ''}enquiry from ${name}.${asked ? ` Asked about: ${shorten(asked, 170)}.` : ''} Reply today.`),
        due_on: today
      });
      continue;
    }

    if (!Object.hasOwn(quietAfterDays, status.status)) continue;
    const threshold = quietAfterDays[status.status as keyof typeof quietAfterDays];
    if (!threshold) continue;
    const changedOn = londonDay(status.status_changed_at);
    // A quote has its own sent date. Count from it when it exists, even if the
    // pipeline status moved later. Fall back to the status change date only
    // when the quote date is missing or invalid.
    const quoteOn = status.status === 'quoted' && status.quote_sent_on
      ? londonDay(status.quote_sent_on) : null;
    const countedFrom = quoteOn ?? changedOn;
    if (!countedFrom) continue;
    const dueOn = shiftDate(countedFrom, threshold);
    if (dueOn > today) continue;

    const key = automaticKey('enquiry', enquiry.id, 'quiet');
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      source: 'enquiry',
      source_id: enquiry.id,
      reason: 'quiet',
      customer_name: name.slice(0, 120),
      customer_email: null,
      detail: quietNudgeDetail(status, countedFrom, today),
      due_on: dueOn
    });
  }

  const sorted = candidates.sort((a, b) =>
    Number(b.reason === 'reply') - Number(a.reason === 'reply') ||
    a.due_on.localeCompare(b.due_on) || a.source.localeCompare(b.source) || a.source_id.localeCompare(b.source_id));
  const automaticToday = existing
    .filter((row) => isAutomatic(row) && row.status === 'open' && row.due_on <= today).length;

  let space = Math.max(0, automaticFollowupLimit - automaticToday);
  let overflow = 0;
  return sorted.map((row) => {
    if (row.due_on > today) return row;
    if (space > 0) {
      space -= 1;
      return row;
    }
    overflow += 1;
    return { ...row, due_on: shiftDate(today, overflow) };
  });
}
