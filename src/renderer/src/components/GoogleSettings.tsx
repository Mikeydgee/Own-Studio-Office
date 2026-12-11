import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { PixelButton } from './PixelButton';
import { Disclosure, MiniButton } from './triggers/ui';
import { LineGlyph, StatePill, connectionLine, lineHead, lineName } from './ConnectionLine';
import { InfoTip } from './InfoTip';
import { useHarnessConfig } from '@/hooks/useHarnessConfig';
import { useStore } from '@/store/store';
import { GOOGLE_SERVICES, type GoogleAccount, type GoogleService } from '@shared/google';
import { hint } from './fieldText';

/**
 * Settings > Connections > Google (docs/designs/google-workspace.md, section 9).
 * One button, Sign in with Google, which finishes in the owner's browser. Each
 * signed in account is a row: its address, the services it allowed, Allow for
 * one it didn't, Sign in again when it needs you, and Remove. A build without
 * the Google key shows the row as unavailable. Who may use an account is on
 * each member's Access tab.
 */
export function GoogleSettings({ focus, onAvailable }: { focus?: { seq: number }; onAvailable?: (available: boolean) => void } = {}) {
  const { t } = useTranslation();
  const config = useHarnessConfig();
  const agents = useStore((s) => s.agents);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const listId = useId();
  // Unfold by itself once, when an account needs the owner (as Mailboxes).
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current || !config) return;
    decided.current = true;
    if ((config.google ?? []).some((a) => a.status === 'needs-attention')) setOpen(true);
  }, [config]);

  useEffect(() => {
    let live = true;
    window.cth.googleGet().then((r) => { if (live) { setAvailable(r.available); onAvailable?.(r.available); } }, () => { if (live) { setAvailable(false); onAvailable?.(false); } });
    return () => { live = false; };
  }, []);
  // Michael's [Settings, Connections, Google] link lands here.
  useEffect(() => { if (!focus) return; setOpen(true); titleRef.current?.focus(); }, [focus?.seq]);

  if (!config) return null;
  const accounts: GoogleAccount[] = config.google ?? [];
  const needs = accounts.filter((x) => x.status === 'needs-attention').length;
  const nameOf = (id: string): string => agents.find((a) => a.id === id)?.name ?? id;
  const holders = (accountId: string): string[] =>
    Object.entries(config.agentCapabilities ?? {}).filter(([, c]) => c?.google?.[accountId] && Object.values(c.google[accountId]).some(Boolean)).map(([id]) => nameOf(id));
  const words = (s: GoogleService): string => t(`google.${s}`);

  const signIn = async (services?: GoogleService[], hintEmail?: string): Promise<void> => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await window.cth.googleSignIn(services, hintEmail);
      if (!res.ok && !res.cancelled) setError(res.reason);
    } catch {
      setError(t('capabilities.saveFailed'));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string): Promise<void> => {
    setConfirming(null);
    try {
      const res = await window.cth.googleRemove(id);
      if (!res.ok) setError(t('capabilities.saveFailed'));
      else if (res.keptElsewhere) setNote(t('google.keptElsewhere'));
      else if (!res.revoked) setNote(t('google.notRevoked'));
    } catch { setError(t('capabilities.saveFailed')); }
  };

  return (
    <div style={connectionLine}>
      <div style={lineHead}>
        <button ref={titleRef} type="button" aria-expanded={open} aria-controls={listId} disabled={!accounts.length} onClick={() => setOpen((o) => !o)} style={foldButton}>
          <Disclosure open={open && accounts.length > 0} />
          <LineGlyph kind="google" />
          <span style={lineName}>{t('google.title')}</span>
        </button>
        {available === false
          ? <StatePill state="off">{t('google.notInBuild')}</StatePill>
          : needs > 0
            ? <StatePill state="needs">{t('mailboxes.statusNeeds')}</StatePill>
            : accounts.length > 0 && <StatePill state="ok">{t('mailboxes.statusConnected')}</StatePill>}
        {accounts.length > 0 && (
          <span style={{ ...hint, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: '0 1 auto' }}>
            {accounts.length === 1 ? `${accounts[0].email} · ${accounts[0].services.map(words).join(', ') || t('google.noneAllowed')}` : t('google.accounts', { count: accounts.length })}
          </span>
        )}
        <InfoTip label={t('google.title')} text={available === false ? t('google.unavailableTip') : `${t('google.intro')} ${t('google.introTip')}`} />
        <span style={{ flex: 1 }} />
        {available && busy && (
          <>
            <span style={hint} role="status">{t('google.signingIn')}</span>
            <PixelButton variant="secondary" size="sm" onClick={() => { void window.cth.googleReopen().catch(() => undefined); }}>
              {t('google.reopen')}
            </PixelButton>
          </>
        )}
        {available && !busy && (
          <PixelButton variant={accounts.length ? 'ghost' : 'secondary'} size="sm" onClick={() => { void signIn(); }}>
            {accounts.length ? t('google.addAnother') : t('google.signIn')}
          </PixelButton>
        )}
      </div>
      <div id={listId} hidden={!open || !accounts.length} style={{ display: open && accounts.length ? 'flex' : 'none', flexDirection: 'column', gap: 8 }}>
      {accounts.map((a) => {
        const needsYou = a.status === 'needs-attention';
        const missing = GOOGLE_SERVICES.filter((s) => !a.services.includes(s));
        const who = holders(a.id);
        return (
          <div key={a.id} data-google-account={a.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {available === false
                ? <StatePill state="off">{t('google.kept')}</StatePill>
                : <StatePill state={needsYou ? 'needs' : 'ok'}>{needsYou ? t('mailboxes.statusNeeds') : t('mailboxes.statusConnected')}</StatePill>}
              <span style={{ fontSize: 13, color: 'var(--cth-ink-900)', opacity: available === false ? 0.6 : 1 }}>{a.email}</span>
              <span style={hint}>{a.services.length ? a.services.map(words).join(', ') : t('google.noneAllowed')}</span>
              <span style={{ flex: 1 }} />
              {available && needsYou && <PixelButton variant="secondary" size="sm" disabled={busy} onClick={() => { void signIn(undefined, a.email); }}>{t('google.signInAgain')}</PixelButton>}
              {available && !needsYou && missing.map((s) => (
                <PixelButton key={s} variant="ghost" size="sm" disabled={busy} onClick={() => { void signIn([...a.services, s], a.email); }}>{t('google.allowMore', { service: words(s) })}</PixelButton>
              ))}
              {confirming !== a.id && <PixelButton variant="ghost" size="sm" onClick={() => setConfirming(a.id)}>{t('google.remove')}</PixelButton>}
            </div>
            {needsYou && a.statusReason && <div style={alertLine}>! {a.statusReason}</div>}
            {confirming === a.id && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13 }}>{t('google.removeSure', { email: a.email })}{who.length ? ` ${t('google.removeAffects', { names: who.join(', ') })}` : ''}</span>
                <MiniButton tone="destructive" autoFocus onClick={() => { void remove(a.id); }}>{t('google.removeConfirm')}</MiniButton>
                <MiniButton onClick={() => setConfirming(null)}>{t('google.cancel')}</MiniButton>
              </div>
            )}
          </div>
        );
      })}
      {available === false && accounts.length > 0 && <div style={hint}>{t('google.keptNote')}</div>}
      </div>
      {error && <div role="alert" style={alertLine}>! {error}</div>}
      {note && <div role="status" style={hint}>{note}</div>}
    </div>
  );
}

const alertLine: CSSProperties = { fontSize: 13, lineHeight: '18px', color: 'var(--cth-ink-900)' };
const foldButton: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', border: 'none', background: 'transparent',
  cursor: 'pointer', textAlign: 'start', fontFamily: 'var(--cth-font-ui)', color: 'var(--cth-ink-900)'
};
