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
