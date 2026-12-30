import { londonToday } from './growth.ts';

export const followupReasons = {
  reply: 'Waiting on a reply',
  check_in: 'Due a check-in',
  quiet: 'Went quiet',
  referral: 'Ask for a review'
} as const;

export type FollowupReason = keyof typeof followupReasons;
export const isFollowupReason = (value: string): value is FollowupReason => Object.hasOwn(followupReasons, value);

export const followupReasonWhy: Record<FollowupReason, string> = {
  reply: 'They are waiting for your reply.',
  check_in: 'A friendly check-in is due after a past job.',
  quiet: 'They asked, then went quiet. A gentle nudge may help.',
  referral: 'A happy client may be ready to leave a review.'
};

export const followupStatuses = {
  open: 'Due',
  contacted: 'Contacted',
  snoozed: 'Snoozed',
  closed: 'Closed'
} as const;

export type FollowupStatus = keyof typeof followupStatuses;

export const followupSourceLabels = {
  project: 'From a finished project',
  enquiry: 'From a new enquiry'
} as const;

export type AutomaticSource = keyof typeof followupSourceLabels;
export type FollowupSource = 'manual' | AutomaticSource;

export const followupSourceTag = (source: FollowupSource) =>
  source === 'manual' ? null : followupSourceLabels[source];

export const followupMessageStatuses = {
  none: 'No message',
  queued: 'Message queued',
  sent: 'Message sent',
  attention: 'Message needs attention'
} as const;

export type FollowupMessageStatus = keyof typeof followupMessageStatuses;

export interface Followup {
  id: string;
  customer_name: string;
  customer_email: string | null;
  reason: FollowupReason;
  detail: string;
  due_on: string;
  status: FollowupStatus;
  source: FollowupSource;
  source_id: string | null;
  last_contact_on: string | null;
  snoozed_until: string | null;
  closed_on: string | null;
  message_status?: FollowupMessageStatus;
  message_sent_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface NewFollowup {
  customer_name: string;
  customer_email: string | null;
  reason: FollowupReason;
  detail: string;
  due_on: string;
}

export interface AutomaticFollowup extends NewFollowup {
  source: AutomaticSource;
  source_id: string;
}

export interface FollowupBuckets {
  due: Followup[];
  upcoming: Followup[];
  contacted: Followup[];
  snoozed: Followup[];
  closed: Followup[];
}

export interface FollowupFigures {
  due: number;
  reply: number;
  checkIn: number;
  quiet: number;
  referral: number;
  contacted: number;
  snoozed: number;
  upcoming: number;
}

const dayNumber = (value: string, today: string) =>
  Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${value.slice(0, 10)}T12:00:00Z`)) / 86_400_000);

export function followupDate(value: string | null) {
  if (!value) return 'No date';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', timeZone: 'Europe/London'
  }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
}

export function followupWhen(value: string | null, today = londonToday()) {
  if (!value) return 'No date';
  const days = dayNumber(value, today);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return `${days} days ago`;
  if (days === -1) return 'Tomorrow';
  if (days < -1 && days > -7) return `In ${Math.abs(days)} days`;
  return followupDate(value);
}

export function followupDueText(dueOn: string, today = londonToday()) {
  const days = dayNumber(dueOn, today);
  if (days === 0) return 'Due today';
  if (days === 1) return '1 day overdue';
  if (days > 1) return `${days} days overdue`;
  if (days === -1) return 'Due tomorrow';
  return `Due in ${Math.abs(days)} days`;
}

export function followupContactedText(lastContactOn: string | null, today = londonToday()) {
  if (!lastContactOn) return 'Contacted';
  return `Contacted ${followupWhen(lastContactOn, today).toLowerCase()}`;
}

export function followupSnoozedText(snoozedUntil: string | null, today = londonToday()) {
  if (!snoozedUntil) return 'Snoozed';
  const days = -dayNumber(snoozedUntil, today);
  if (days === 0) return 'Back today';
  if (days === 1) return 'Back tomorrow';
  if (days > 1 && days < 14) return `Back in ${days} days`;
  return `Back on ${followupDate(snoozedUntil)}`;
}

export function followupDeliveryPending(row: Followup) {
  return row.status !== 'closed' && !row.message_sent_at
    && (row.message_status === 'queued' || row.message_status === 'attention');
}

export function followupBuckets(rows: Followup[], today = londonToday()): FollowupBuckets {
  const due = rows.filter((row) => row.status === 'open' && row.due_on <= today)
    .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.created_at.localeCompare(b.created_at));
  const upcoming = rows.filter((row) => row.status === 'open' && row.due_on > today)
    .sort((a, b) => a.due_on.localeCompare(b.due_on));
  const contacted = rows.filter((row) => row.status === 'contacted' && !followupDeliveryPending(row))
    .sort((a, b) => (b.last_contact_on ?? '').localeCompare(a.last_contact_on ?? '')
      || b.updated_at.localeCompare(a.updated_at));
  const snoozed = rows.filter((row) => row.status === 'snoozed')
    .sort((a, b) => (a.snoozed_until ?? '').localeCompare(b.snoozed_until ?? ''));
  const closed = rows.filter((row) => row.status === 'closed')
    .sort((a, b) => (b.closed_on ?? '').localeCompare(a.closed_on ?? ''));
  return { due, upcoming, contacted, snoozed, closed };
}

export function dueGroups(due: Followup[]) {
  return (Object.keys(followupReasons) as FollowupReason[]).map((reason) => ({
    reason,
    label: followupReasons[reason],
    why: followupReasonWhy[reason],
    items: due.filter((item) => item.reason === reason)
  }));
}

export function followupFigures(rows: Followup[], today = londonToday()): FollowupFigures {
  const due = rows.filter((row) => row.status === 'open' && row.due_on <= today);
  return {
    due: due.length,
    reply: due.filter((row) => row.reason === 'reply').length,
    checkIn: due.filter((row) => row.reason === 'check_in').length,
    quiet: due.filter((row) => row.reason === 'quiet').length,
    referral: due.filter((row) => row.reason === 'referral').length,
    contacted: rows.filter((row) => row.status === 'contacted' && !followupDeliveryPending(row)).length,
    snoozed: rows.filter((row) => row.status === 'snoozed').length,
    upcoming: rows.filter((row) => row.status === 'open' && row.due_on > today).length
  };
}

export const followupDueCount = (rows: Followup[], today = londonToday()) => followupFigures(rows, today).due;

export const isFollowupSnoozeDays = (value: number) => [7, 14, 30].includes(value);

export const isFollowupId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** A safe first draft. John edits every word before anything is queued. */
export function followupDraft(item: Followup) {
  const first = item.customer_name.trim().split(/\s+/)[0] || 'there';
  const studio = '\n\nJohn\nOwn. Interior Design';
  if (item.reason === 'check_in') {
    return {
      subject: 'A quick hello from Own.',
      body: `Hello ${first},\n\nI hope you are well. I wanted to check in after your project and see how everything is settling in. If anything needs a small adjustment, just reply and I will take a look.\n\nWith best wishes,${studio}`
    };
  }
  if (item.reason === 'referral') {
    return {
      subject: 'A small favour from Own.',
      body: `Hello ${first},\n\nI hope you are still enjoying the finished room. If you have a moment, a short review would help other people find the studio. A referral to a friend is welcome too, but only if the time is right.\n\nThank you,${studio}`
    };
  }
  if (item.reason === 'quiet') {
    return {
      subject: 'Following up from Own.',
      body: `Hello ${first},\n\nI wanted to follow up on my earlier message. I know this time of year is busy. If the project is still on your mind, reply with a good time for a short call and I will help.\n\nWith best wishes,${studio}`
    };
  }
  return {
    subject: 'Re: your enquiry to Own.',
    body: `Hello ${first},\n\nThank you for getting in touch. I wanted to reply to you personally and make sure you have what you need. If a short call would help, send me two times that suit you and I will confirm one.\n\nWith best wishes,${studio}`
  };
}

export function followupMessageText(item: Followup) {
  switch (item.message_status ?? 'none') {
    case 'queued': return 'A message is in the approved email queue.';
    case 'sent': return item.message_sent_at
      ? `A message was emailed ${followupWhen(item.message_sent_at, londonToday()).toLowerCase()}.`
      : 'A message was emailed to the customer.';
    case 'attention': return 'The message needs attention. Check the email queue before trying again.';
    default: return null;
  }
}

export type FollowupState = 'due' | 'upcoming' | 'snoozed' | 'contacted' | 'closed';

/** The section a follow-up belongs to today. */
export function followupStateOf(item: Followup, today = londonToday()): FollowupState {
  if (item.status === 'open') return item.due_on <= today ? 'due' : 'upcoming';
  return item.status;
}

export interface FollowupOrigin {
  automatic: boolean;
  label: string;
  detail: string;
}

/**
 * The plain-English line that says where an entry came from. Automatic entries
 * always name their rule so a review ask is not confused with a check-in.
 */
export function followupOrigin(item: Followup): FollowupOrigin {
  if (item.source === 'project') {
    if (item.reason === 'referral') {
      return {
        automatic: true,
        label: 'From a finished project · Review ask (eight weeks)',
        detail: 'Created automatically at 56 days (eight weeks) after a finished project. It is a second, separate entry from the six-week check-in.'
      };
    }
    if (item.reason === 'check_in') {
      return {
        automatic: true,
        label: 'From a finished project · Six-week check-in',
        detail: 'Created automatically when a project finished. The check-in is due six weeks (42 days) after the finish date.'
      };
    }
    return {
      automatic: true,
      label: 'From a finished project',
      detail: 'Created automatically from a finished project.'
    };
  }
  if (item.source === 'enquiry') {
    if (item.reason === 'reply') {
      return {
        automatic: true,
        label: 'From a new enquiry · Waiting for a reply',
        detail: 'Created automatically from a new enquiry with no reply yet. Won and Lost enquiries never make one.'
      };
    }
    if (item.reason === 'quiet' && followupQuoteLabel(item.detail)) {
      return {
        automatic: true,
        label: 'From a new enquiry · Quote follow-up',
        detail: 'Created automatically when a quote had no reply after five days. The named quote is the newest quote sent.'
      };
    }
    if (item.reason === 'quiet') {
      return {
        automatic: true,
        label: 'From a new enquiry · Brief follow-up',
        detail: 'Created automatically when a brief had no reply after three days.'
      };
    }
    return {
      automatic: true,
      label: 'From a new enquiry',
      detail: 'Created automatically from an enquiry.'
    };
  }
  return {
    automatic: false,
    label: 'Added manually',
    detail: 'Added by you. Automatic syncs never change or remove manual entries.'
  };
}

/**
 * A short label for the quote named in a quiet nudge, or null when the entry
 * is not about a quote. The detail text is written by the automatic rules.
 */
export function followupQuoteLabel(detail: string): string | null {
  const match = detail.match(/^The (?:£([\d,]+) )?quote(?: \(version (\d{1,3})(?:, valid until ([^)]+))?\))? went out\b/);
  if (!match) return null;
  const [, amount, version, validUntil] = match;
  return [
    amount ? `£${amount} quote` : 'Quote',
    version ? `version ${version}` : null,
    validUntil ? `valid until ${validUntil}` : null
  ].filter(Boolean).join(' · ');
}

/** The one next step for a follow-up in its current state. */
export function followupNextStep(item: Followup, state: FollowupState, today = londonToday()): string {
  if (state === 'due') {
    if (item.reason === 'check_in') return 'Send a short check-in, or mark as contacted if you already spoke.';
    if (item.reason === 'quiet') return 'Send a gentle nudge, or mark as contacted if you spoke.';
    if (item.reason === 'referral') return 'Ask for a short review, or mark as contacted if you spoke.';
    return 'Reply personally today, or mark as contacted if you spoke by phone.';
  }
  if (state === 'upcoming') {
    return `No action needed yet — ${followupDueText(item.due_on, today).toLowerCase()}. You can write early if you wish.`;
  }
  if (state === 'snoozed') {
    return `Back in the due list on ${followupDate(item.snoozed_until)}. Resume now if it cannot wait.`;
  }
  if (state === 'contacted') return 'No reply is needed automatically. Close the thread when you are done.';
  return 'Nothing to do. The thread is kept for your records.';
}

/** What happens to the entry without anyone touching it. */
export function followupAutomaticNext(item: Followup, state: FollowupState): string {
  if (state === 'due') return 'Stays in People waiting on you until you act. Nothing sends by itself.';
  if (state === 'upcoming') return `Moves to People waiting on you on ${followupDate(item.due_on)}.`;
  if (state === 'snoozed') return `Comes back to People waiting on you on ${followupDate(item.snoozed_until)}.`;
  if (state === 'contacted') return 'Stays in Recently contacted. No more automatic messages are created.';
  return 'Stays closed. Automatic entries never duplicate or reopen.';
}

/** The return date shown beside each snooze choice. */
export function followupSnoozeReturn(today: string, days: number): string {
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return followupDate(date.toISOString().slice(0, 10));
}

/** The project or enquiry that made an automatic entry, when there is one. */
export function followupRecordLink(item: Pick<Followup, 'source' | 'source_id'>, preview = false) {
  if (!item.source_id) return null;
  if (item.source === 'project') {
    return {
      href: preview ? '/preview?view=projects' : `/projects/${encodeURIComponent(item.source_id)}`,
      label: 'Open the project'
    };
  }
  if (item.source === 'enquiry') {
    return {
      href: preview ? '/preview?view=enquiries' : `/enquiries?enquiry=${encodeURIComponent(item.source_id)}`,
      label: 'Open the enquiry'
    };
  }
  return null;
}
