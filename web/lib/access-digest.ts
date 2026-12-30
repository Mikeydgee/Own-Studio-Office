export interface AccessDigestMember {
  user_id: string;
  role: string;
  enabled: boolean;
  last_sign_in_at?: string | null;
}

export interface AccessDigestEvent {
  user_id: string;
  event: string;
  created_at: string;
}

export interface AccessDigestInput {
  members: AccessDigestMember[];
  events: AccessDigestEvent[];
  now?: Date;
}

/** Build the owner's weekly access summary. It stays empty when nothing needs attention. */
export function buildAccessDigest(input: AccessDigestInput) {
  const now = input.now ?? new Date();
  const thirtyDaysAgo = now.getTime() - 30 * 86_400_000;
  const enabled = input.members.filter((member) => member.enabled);
  const disabled = input.members.filter((member) => !member.enabled);
  const stale = enabled.filter((member) => {
    if (!member.last_sign_in_at) return true;
    const at = new Date(member.last_sign_in_at).getTime();
    return Number.isNaN(at) || at < thirtyDaysAgo;
  });
  const count = (event: string) => input.events.filter((row) => row.event === event).length;
  const added = count('passkey_added');
  const removed = count('passkey_removed');
  const revoked = count('session_revoked');
  const failed = count('sign_in_failed');
  const denied = count('session_denied');

  if (enabled.length === 0 && input.events.length === 0 && disabled.length === 0) {
    return { empty: true, subject: '', text: '' } as const;
  }
  if (input.events.length === 0 && stale.length === 0 && disabled.length === 0) {
    return { empty: true, subject: '', text: '' } as const;
  }

  const lines = [
    `${enabled.length} enabled ${enabled.length === 1 ? 'member' : 'members'}. ${disabled.length} disabled.`,
    `Passkeys added: ${added}. Passkeys removed: ${removed}.`,
    `Sessions signed out by a member: ${revoked}. Revoked sessions refused: ${denied}.`,
    `Failed sign-in attempts: ${failed}.`
  ];
  if (stale.length) lines.push(`${stale.length} enabled ${stale.length === 1 ? 'member has' : 'members have'} not signed in for 30 days.`);
  if (disabled.length) lines.push(`Disabled: ${disabled.map((member) => member.user_id.slice(0, 8)).join(', ')}.`);
  return {
    empty: false,
    subject: 'Studio Desk weekly access review',
    text: `${lines.join(' ')} Open Access review: /integrations/access`
  } as const;
}

/** Send one weekly digest per London week, once. Suppresses duplicates and empty weeks. */
export async function sendWeeklyAccessDigest(today: string, strict = false): Promise<boolean> {
  try {
    const [{ systemClient }, { resendSendingToken }, { studioFromAddress, studioDeskOrigin }, { brandedMail }, { isLondonMonday }] = await Promise.all([
      import('./supabase'), import('./resend-sending'), import('./config'), import('./brand-mail'), import('./brief')
    ]);
    if (!isLondonMonday(today)) return false;
    const db = systemClient();
    const [{ data: members, error: memberError }, { data: events, error: eventError }] = await Promise.all([
      db.from('studio_members').select('user_id,role,enabled').limit(500),
      db.from('studio_security_events').select('user_id,event,created_at')
        .gte('created_at', new Date(Date.now() - 7 * 86_400_000).toISOString()).limit(5000)
    ]);
    if (memberError || eventError) throw new Error('Access digest sources unavailable');
    const owner = (members ?? []).find((row: { role: string; enabled: boolean }) => row.role === 'owner' && row.enabled) as
      { user_id: string } | undefined;
    if (!owner) return false;
    const lastSignIn = new Map<string, string | null>();
    let email = '';
    try {
      const { data: users, error } = await db.auth.admin.listUsers({ page: 1, perPage: 200 });
      if (error) throw new Error('Access digest member lookup failed');
      for (const user of users?.users ?? []) {
        lastSignIn.set(user.id, user.last_sign_in_at ?? null);
        if (user.id === owner.user_id && typeof user.email === 'string') email = user.email.trim().toLowerCase();
      }
    } catch (error) {
      if (strict) throw error;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Access digest recipient unavailable');
    const digest = buildAccessDigest({
      members: (members ?? []).map((member: AccessDigestMember) => ({
        ...member,
        last_sign_in_at: lastSignIn.get(member.user_id) ?? null
      })),
      events: (events ?? []) as AccessDigestEvent[]
    });
    if (digest.empty) return false;
    const bearer = await resendSendingToken();
    if (!bearer) return false;
    const { data: claimed, error: claimError } = await db.rpc('studio_security_notify_claim', {
      p_user: owner.user_id, p_event: 'access_digest', p_bucket: `week:${today}`
    });
    if (claimError) throw new Error('Access digest could not be claimed');
    if (!claimed) return false;
    const origin = studioDeskOrigin();
    const link = origin ? `\n\nOpen Access review: ${origin}/integrations/access` : '';
    const summary = digest.text.replace(/\s*Open Access review: \/integrations\/access\s*$/, '');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ from: studioFromAddress(), to: [email], ...brandedMail(digest.subject, `Hello John,\n\n${summary}${link}`) })
    });
    if (!response.ok) throw new Error('Access digest delivery failed');
    return true;
  } catch (error) {
    if (strict) throw error;
    console.error('Studio Desk access digest could not be sent');
    return false;
  }
}
