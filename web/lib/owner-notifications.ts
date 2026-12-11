import 'server-only';
import { outboundConfigured } from './config';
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
  site_preview: ['An own.site preview is ready', 'Open own.site in Studio Desk to view and test the website change before approving it.']
} as const;

export function ownerNoticeCopy(kind: string, payload: { decisions?: number; due?: number }) {
  return kind === 'daily_summary'
    ? ['Studio Desk morning summary', `${Number(payload.decisions)} open decisions. ${Number(payload.due)} items due today or overdue.`] as const
    : notes[kind as keyof typeof notes];
}

export function ownerNotificationConfigured() {
  return outboundConfigured() && isEmail((process.env.STUDIO_OWNER_NOTIFICATION_EMAIL ?? '').trim());
}

function studioLink(kind: string) {
  try {
    const url = new URL(process.env.STUDIO_DESK_URL ?? '');
    if (kind === 'site_preview') url.pathname = '/own.site';
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? `\n\nOpen Studio Desk: ${url.href}` : '';
  } catch {
    return '';
  }
}

export async function sendOwnerNudge(onlyKind?: 'site_preview') {
  if (!ownerNotificationConfigured()) return false;
  const db = systemClient();
  const destination = process.env.STUDIO_OWNER_NOTIFICATION_EMAIL!.trim().toLowerCase();
  const { data, error } = await db.rpc('studio_claim_notification', { destination, ...(onlyKind ? { only_kind: onlyKind } : {}) });
  if (error) throw new Error('Owner notification claim failed');
  const notice = data?.[0];
  if (!notice) return false;

  const [subject, text] = ownerNoticeCopy(notice.kind, notice.payload);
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
      body: JSON.stringify({ from: process.env.STUDIO_FROM_ADDRESS, to: [destination], subject, text: text + studioLink(notice.kind) })
    });
  } catch {
    throw new Error('Owner notification delivery failed');
  }
  const permanent = response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status);
  if (!response.ok && !permanent) throw new Error('Owner notification delivery deferred');
  const { error: saveError } = await db.from('studio_notifications').update({
    status: response.ok ? 'sent' : 'expired', claim_token: null, ...(response.ok ? { sent_at: new Date().toISOString() } : {})
  }).eq('id', notice.id).eq('claim_token', notice.claim_token);
  if (saveError) throw new Error('Owner notification result could not be saved');
  if (!response.ok) throw new Error('Owner notification needs attention');
  return true;
}
