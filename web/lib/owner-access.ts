export interface AccessMember {
  user_id: string;
  role: string;
  enabled: boolean;
}

/** Mirrors the database rules so the UI can explain a refused action. */
export function canDisableMember(target: AccessMember, actorId: string, members: AccessMember[]) {
  if (target.user_id === actorId) return { ok: false, reason: 'You cannot disable your own account.' } as const;
  if (!target.enabled) return { ok: false, reason: 'This member is already disabled.' } as const;
  const enabledOwners = members.filter((member) => member.enabled && member.role === 'owner');
  if (target.role === 'owner' && enabledOwners.length <= 1) {
    return { ok: false, reason: 'The last enabled owner cannot be disabled.' } as const;
  }
  return { ok: true, reason: '' } as const;
}

export const accessNotices: Record<string, { text: string; error?: boolean }> = {
  sessions: { text: 'All sessions for that member are signed out.' },
  disabled: { text: 'The member is disabled and all their sessions are signed out.' },
  enabled: { text: 'The member can sign in again.' },
  refused: { text: 'That change is not allowed for this member.', error: true },
  passkey: { text: 'The passkey was removed from that member.' },
  missing: { text: 'That member or passkey was not found.', error: true },
  unavailable: { text: 'Access review is unavailable. Apply migration 20261216120000_owner_access.sql and try again.', error: true }
};
