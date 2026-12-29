import { briefPayload, type WeeklyBrief } from '../../lib/brief';
import { ownerNoticeCopy } from '../../lib/owner-notifications';

export interface BriefEmailPreview {
  recipient: string | null;
  subject: string;
  body: string;
}

/**
 * The exact owner email the notification worker sends for this brief,
 * including the Desk link it adds when STUDIO_DESK_URL is configured.
 */
export function briefEmailPreview(
  brief: WeeklyBrief, env: Record<string, string | undefined> = process.env
): BriefEmailPreview {
  const recipient = (env.STUDIO_OWNER_NOTIFICATION_EMAIL ?? '').trim().toLowerCase() || null;
  const [subject, text] = ownerNoticeCopy('weekly_brief', briefPayload(brief));
  let link = '';
  try {
    const url = new URL(env.STUDIO_DESK_URL ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      url.pathname = '/brief';
      link = `\n\nOpen Studio Desk: ${url.href}`;
    }
  } catch {
    link = '';
  }
  return { recipient, subject, body: text + link };
}
