export type SecurityNoticeEvent =
  | 'session_revoked'
  | 'sessions_revoked'
  | 'passkey_added'
  | 'passkey_renamed'
  | 'passkey_removed';

const londonStamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});

const subjects: Record<SecurityNoticeEvent, string> = {
  session_revoked: 'A Studio Desk session was signed out',
  sessions_revoked: 'Studio Desk sessions were signed out',
  passkey_added: 'A passkey was added to your Studio Desk account',
  passkey_renamed: 'A Studio Desk passkey was renamed',
  passkey_removed: 'A passkey was removed from your Studio Desk account'
};

/** Plain message for a credential or session change. Never includes secrets. */
export function securityNoticeCopy(
  event: SecurityNoticeEvent,
  detail: { count?: number; device?: string } = {},
  when = new Date()
): readonly [string, string] {
  const time = londonStamp.format(when);
  const device = detail.device ? ` Device: ${detail.device}.` : '';
  const count = event === 'sessions_revoked' && detail.count ? ` ${detail.count} sessions ended.` : '';
  return [
    subjects[event] ?? 'Studio Desk security notice',
    `This happened on ${time} (London time).${device}${count} If this was not you, sign in and review Security, change your authenticator, and tell the studio owner.`
  ] as const;
}

/** Five-minute dedupe window for repeated notices about the same event. */
export function noticeBucket(now = Date.now(), windowMs = 5 * 60_000) {
  return String(Math.floor(now / windowMs));
}

function cleanDevice(value: string | null | undefined) {
  return (value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/**
 * Send one plain email about a security change. A failed send never undoes
 * the security action and never throws to the caller.
 */
export async function sendSecurityNotice(input: {
  userId: string;
  email: string | null | undefined;
  event: SecurityNoticeEvent;
  count?: number;
  device?: string | null;
}): Promise<boolean> {
  try {
    const email = (input.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return false;
    const [{ systemClient }, { resendSendingToken }, { studioFromAddress, studioDeskOrigin }, { brandedMail }] = await Promise.all([
      import('./supabase'), import('./resend-sending'), import('./config'), import('./brand-mail')
    ]);
    const db = systemClient();
    const { data: claimed } = await db.rpc('studio_security_notify_claim', {
      p_user: input.userId,
      p_event: input.event,
      p_bucket: noticeBucket()
    });
    if (!claimed) return false;
    const bearer = await resendSendingToken();
    if (!bearer) return false;
    const [subject, text] = securityNoticeCopy(input.event, {
      count: input.count,
      device: cleanDevice(input.device)
    });
    const origin = studioDeskOrigin();
    const link = origin ? `\n\nOpen Security: ${origin}/security` : '';
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ from: studioFromAddress(), to: [email], ...brandedMail(subject, text + link) })
    });
    return response.ok;
  } catch {
    console.error('Studio Desk security notice could not be sent');
    return false;
  }
}
