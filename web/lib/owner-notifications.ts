import { brandedMail } from './brand-mail.ts';
import 'server-only';
import { outboundConfigured, studioFromAddress } from './config';
import { noticeLabel, noticeUrl, type NoticePayload } from './notice-target.ts';
import { claimOwnerNotification, recordOwnerNotification, type OwnerNoticeKind } from './owner-notification-dispatch';
import { resendSendingToken } from './resend-sending';
import { isEmail } from './studio';
import { systemClient } from './supabase';
import { ownerNoticeCopy as sharedOwnerNoticeCopy, type OwnerNoticePayload } from './owner-notice-copy.ts';

export type { OwnerNoticePayload };

/** Copy for notice kinds added on this branch on top of the shared copy table. */
const branchNotes = {
  outcome_failed: ['A chat task note could not be posted', 'The outcome of a chat task could not be added to the chat. Open the task to check it.']
} as const;

export function ownerNoticeCopy(kind: string, payload: OwnerNoticePayload) {
  if (kind === 'outcome_failed') return branchNotes.outcome_failed;
  if (kind === 'security_alert') {
    return ['Studio Desk security alert', 'Several session or passkey checks failed. Open Security to review access.'] as const;
  }
  if (kind === 'response_alert') {
    return payload.threshold === 'breach'
      ? ['Enquiry response deadline needs attention', 'A website enquiry passed its response deadline without a reply. Open the enquiry and respond today.'] as const
      : ['Enquiry response deadline needs attention', 'A website enquiry response deadline is due within the hour. Open the enquiry to reply in time.'] as const;
  }
  return sharedOwnerNoticeCopy(kind, payload);
}

export function ownerNotificationConfigured() {
  return outboundConfigured() && isEmail((process.env.STUDIO_OWNER_NOTIFICATION_EMAIL ?? '').trim());
}

/** Error kinds stay in the Desk and never send an owner email. */
export const ownerAlertKinds = ['task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'response_alert'] as const;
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
