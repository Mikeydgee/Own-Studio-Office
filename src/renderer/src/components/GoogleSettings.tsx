import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { PixelButton } from './PixelButton';
import { MiniButton } from './triggers/ui';
import { InfoTip } from './InfoTip';
import { useHarnessConfig } from '@/hooks/useHarnessConfig';
import { useStore } from '@/store/store';
import { GOOGLE_SERVICES, type GoogleAccount, type GoogleService } from '@shared/google';
import { groupName, hint, panelStyle } from './fieldText';

/**
 * Settings > Connections > Google (docs/designs/google-workspace.md, section 9).
 * One button, Sign in with Google, which finishes in the owner's browser. Each
 * signed in account is a row: its address, the services it allowed, Allow for
 * one it didn't, Sign in again when it needs you, and Remove. A build without
 * the Google key shows the row as unavailable. Who may use an account is on
 * each member's Access tab.
 */
export function GoogleSettings({ focus }: { focus?: { seq: number } } = {}) {
  const { t } = useTranslation();
  const config = useHarnessConfig();
  const agents = useStore((s) => s.agents);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const titleRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let live = true;
    window.cth.googleGet().then((r) => { if (live) setAvailable(r.available); }, () => { if (live) setAvailable(false); });
    return () => { live = false; };
  }, []);
  // Michael's [Settings, Connections, Google] link lands here.
  useEffect(() => { if (focus) titleRef.current?.focus(); }, [focus?.seq]);

  if (!config) return null;
  const accounts: GoogleAccount[] = config.google ?? [];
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
      else if (!res.revoked) setNote(t('google.notRevoked'));
    } catch { setError(t('capabilities.saveFailed')); }
  };

  return (
    <div style={{ ...panelStyle, gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span ref={titleRef} tabIndex={-1} style={groupName}>{t('google.title')}</span>
        {available === false
          ? <><span style={hint}>{t('google.unavailable')}</span><InfoTip label={t('google.title')} text={t('google.unavailableTip')} /></>
          : <InfoTip label={t('google.title')} text={`${t('google.intro')} ${t('google.introTip')}`} />}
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
      {accounts.map((a) => {
        const needsYou = a.status === 'needs-attention';
        const missing = GOOGLE_SERVICES.filter((s) => !a.services.includes(s));
        const who = holders(a.id);
        return (
          <div key={a.id} data-google-account={a.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ ...badge, ...(needsYou ? needsBadge : okBadge) }}><Dot color={needsYou ? 'var(--cth-coral)' : 'var(--cth-mint)'} />{needsYou ? t('mailboxes.statusNeeds') : t('mailboxes.statusConnected')}</span>
              <span style={{ fontSize: 13, color: 'var(--cth-ink-900)' }}>{a.email}</span>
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
      {error && <div role="alert" style={alertLine}>! {error}</div>}
      {note && <div role="status" style={hint}>{note}</div>}
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return <span aria-hidden="true" style={{ width: 8, height: 8, background: color, display: 'inline-block' }} />;
}

const alertLine: CSSProperties = { fontSize: 13, lineHeight: '18px', color: 'var(--cth-ink-900)' };
const badge: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, lineHeight: '20px', padding: '0 6px', flexShrink: 0 };
const okBadge: CSSProperties = { background: 'var(--cth-mint-light)', color: 'var(--cth-ink-900)' };
const needsBadge: CSSProperties = { background: 'var(--cth-coral-light)', color: 'var(--cth-ink-900)' };
