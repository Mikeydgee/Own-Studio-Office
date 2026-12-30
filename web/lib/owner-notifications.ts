import { brandedMail } from './brand-mail.ts';
import 'server-only';
import { outboundConfigured, studioFromAddress } from './config';
import { noticeLabel, noticeUrl, type NoticePayload } from './notice-target.ts';
import { claimOwnerNotification, recordOwnerNotification, type OwnerNoticeKind } from './owner-notification-dispatch';
import { resendSendingToken } from './resend-sending';
import { isEmail } from './studio';
import { systemClient } from './supabase';

const notes = {
  task_review: ['A Studio Desk item needs review', 'Work is ready for review in Studio Desk.'],
  task_failed: ['A Studio Desk draft needs attention', 'Drafting failed after three attempts. Open Studio Desk to review the item manually.'],
  worker_failed: ['Studio Desk processing needs attention', 'Three scheduled runs failed consecutively. Open Integrations to check the worker.'],
  usage_near_cap: ['Studio Desk is approaching its model limit', 'This month’s confirmed model usage has reached 80% of the token budget.'],
  usage_cap: ['Studio Desk model budget reached', 'The monthly token budget cannot admit more drafting work. Tasks can still be reviewed manually.'],
  mail_attention: ['An approved email needs attention', 'Check the email status in Studio Desk and verify delivery in Resend before sending again.'],
  site_preview: ['An own.site preview is ready', 'Open own.site in Studio Desk to view and test the website change before approving it.'],
  new_enquiry: ['New website enquiry', 'A new enquiry has arrived. Reply today to keep the lead warm.'],
  weekly_brief: ['Your studio brief for this week', 'Open the brief for the week ahead.'],
  security_alert: ['Studio Desk security alert', 'Several session or passkey checks failed. Open Security to review access.'],
  outcome_failed: ['A chat task note could not be posted', 'The outcome of a chat task could not be added to the chat. Open the task to check it.']
} as const;

export interface OwnerNoticePayload extends NoticePayload {
  source?: string;
  action?: string;
  error?: string;
  decisions?: number;
  due?: number;
  name?: string;
  reference?: string;
  enquiries?: number;
  questions?: number;
  followups?: number;
  won?: number;
  lost?: number;
  pipeline?: string;
  focus?: string;
  threshold?: string;
}

export function ownerNoticeCopy(kind: string, payload: OwnerNoticePayload) {
  if (kind === 'daily_summary') {
    return ['Studio Desk morning summary', `${Number(payload.decisions)} open decisions. ${Number(payload.due)} items due today or overdue.`] as const;
  }
  if (kind === 'new_enquiry') {
    const name = payload.name?.trim() || 'A visitor';
    const reference = payload.reference?.trim();
    return ['New website enquiry', `${name} sent a new enquiry${reference ? ` (${reference})` : ''}. Reply today to keep the lead warm.`] as const;
  }
  if (kind === 'response_alert') {
    const urgent = payload.threshold === 'breach';
    return ['Enquiry response deadline needs attention',
      urgent
        ? 'A website enquiry passed its response deadline without a reply. Open the enquiry and respond today.'
        : 'A website enquiry response deadline is due within the hour. Open the enquiry to reply in time.'] as const;
  }
  if (kind === 'weekly_brief') {
    const focus = payload.focus?.trim();
    return ['Your studio brief for this week',
      `${Number(payload.enquiries ?? 0)} new enquiries. ${Number(payload.questions ?? 0)} customer questions waiting. `
      + `${Number(payload.followups ?? 0)} customers to follow up. ${Number(payload.won ?? 0)} won and `
      + `${Number(payload.lost ?? 0)} lost this week.${payload.pipeline ? ` Possible work: ${payload.pipeline}.` : ''}`
      + `${focus ? ` Focus: ${focus}` : ''}`] as const;
  }
  return notes[kind as keyof typeof notes];
}

export function ownerNotificationConfigured() {
  return outboundConfigured() && isEmail((process.env.STUDIO_OWNER_NOTIFICATION_EMAIL ?? '').trim());
}

/** Error kinds stay in the Desk and never send an owner email. */
export const ownerAlertKinds = ['task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap'] as const;
export type OwnerAlertKind = (typeof ownerAlertKinds)[number];

export function isOwnerAlertKind(kind: string): kind is OwnerAlertKind {
  return (ownerAlertKinds as readonly string[]).includes(kind);
}

export function ownerAlertCopy(kind: string, payload: OwnerNoticePayload) {
  if (kind === 'security_alert') {
    const action = typeof payload.action === 'string' ? payload.action.replace(/[^a-z_]/gi, '').slice(0, 40) : 'security';
    return ['Studio Desk security alert', `Repeated ${action} failures were recorded. Open Security to review access. No tokens or addresses are stored in this alert.`] as const;
  }
  return ownerNoticeCopy(kind, payload) ?? ['Studio Desk alert', 'Open Studio Desk to review this alert.'] as const;
}

function studioLink(kind: string, payload: NoticePayload, eventKey?: string | null) {
  const url = noticeUrl(process.env.STUDIO_DESK_URL ?? '', kind, payload, eventKey);
  return url ? `\n\n${noticeLabel(kind)}: ${url}` : '';
}

export async function sendOwnerNudge(onlyKind?: OwnerNoticeKind) {
  if (!ownerNotificationConfigured()) return false;
  const db = systemClient();
  const destination = process.env.STUDIO_OWNER_NOTIFICATION_EMAIL!.trim().toLowerCase();
  const notice = await claimOwnerNotification(db, destination, onlyKind);
  if (!notice) return false;

  const [subject, text] = ownerNoticeCopy(notice.kind, notice.payload);
  const message = `Hello John,\n\n${text}${studioLink(notice.kind, notice.payload, notice.event_key)}`;
  let response: Response;
  try {
    const bearer = await resendSendingToken();
    if (!bearer) throw new Error('Resend bearer unavailable');
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
        'idempotency-key': `studio-notice/${notice.id}`
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ from: studioFromAddress(), to: [destination], ...brandedMail(subject, message) })
    });
  } catch {
    throw new Error('Owner notification delivery failed');
  }
  const permanent = response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status);
  if (!response.ok && !permanent) throw new Error('Owner notification delivery deferred');
  await recordOwnerNotification(db, notice, response.ok);
  if (!response.ok) throw new Error('Owner notification needs attention');
  return true;
}
