import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { PixelButton } from './PixelButton';
import { MiniButton } from './triggers/ui';
import { InfoTip } from './InfoTip';
import { OpenFailed, WhatsAppSetupSteps } from './WhatsAppSetupSteps';
import { useHarnessConfig } from '@/hooks/useHarnessConfig';
import { useStore } from '@/store/store';
import { pickableMembers, whatsappHolder } from '@shared/whatsapp';
import { hint } from './fieldText';
import { LineGlyph, StatePill, connectionLine, lineHead, lineName } from './ConnectionLine';

/**
 * Settings > Connections > WhatsApp (docs/designs/whatsapp-channel.md,
 * docs/designs/whatsapp-setup-review.md). Not connected: one line with Connect
 * WhatsApp, which unfolds the four Bird steps in place (step 4 holds the key
 * field). Connected: the number, who checks it (or a picker when nobody does),
 * the status, then Change key or Remove. The key is tested before it is saved
 * and never shown again.
 */
export function WhatsAppSettings({ focus }: { focus?: { seq: number } } = {}) {
  const { t } = useTranslation();
  const config = useHarnessConfig();
  const agents = useStore((s) => s.agents);
  const pendingRestart = useStore((s) => s.pendingRestart);
  const [key, setKey] = useState('');
  const [editing, setEditing] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  const [announce, setAnnounce] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [giving, setGiving] = useState(false);
  const [pickMsg, setPickMsg] = useState<string | null>(null);
  const stepsId = useId();
  const pickId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const pickRef = useRef<HTMLSelectElement>(null);
  const justConnected = useRef(false);
  const acct = config?.whatsapp;

  const focusFirstStep = (): void => {
    setTimeout(() => rootRef.current?.querySelector<HTMLElement>(`[id="${stepsId}"] button`)?.focus(), 0);
  };
  // Michael's [Connect WhatsApp](dbm:settings/connections/whatsapp) opens the steps.
  useEffect(() => {
    if (!focus || acct) return;
    setUnfolded(true);
    focusFirstStep();
  }, [focus?.seq]);
  // After Connect the form is gone: the picker (or the title) takes the focus.
  useEffect(() => {
    if (!acct || !justConnected.current) return;
    justConnected.current = false;
    setTimeout(() => (pickRef.current ?? titleRef.current)?.focus(), 0);
  }, [acct?.id]);

  if (!config) return null;
  const holderId = whatsappHolder(config.agentCapabilities);
  const nameOf = (id: string): string => agents.find((a) => a.id === id)?.name ?? id;
  const holder = holderId ? nameOf(holderId) : null;
  const needsYou = acct?.status === 'needs-attention';
  const showPicker = !!acct && !needsYou && !holderId;
  const members = showPicker ? pickableMembers(agents) : [];
  const restarting = holderId && pendingRestart[holderId]?.reason === 'whatsapp' ? holder : null;

  const open = (url: string): void => {
    setOpenFailed(null);
    const failed = (): void => { console.warn('[whatsapp] open page failed'); setOpenFailed(url); };
    window.cth.openExternal(url).then((r) => { if (!r?.ok) failed(); }, failed);
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.cth.whatsappSave(key);
      if (res.ok) {
        if (!acct) { justConnected.current = true; setAnnounce(t('whatsapp.connectedNow')); }
        setKey(''); setEditing(false); setUnfolded(false);
      } else setError(res.reason);
    } catch {
      setError(t('capabilities.saveFailed'));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (): Promise<void> => {
    setConfirming(false);
    try { if (!(await window.cth.whatsappRemove()).ok) setError(t('capabilities.saveFailed')); } catch { setError(t('capabilities.saveFailed')); }
  };
  // The same grant as the Access card (WhatsAppAccessCard), restart included.
  const give = async (): Promise<void> => {
    const agent = agents.find((a) => a.id === pick);
    if (!agent || giving) return;
    setGiving(true);
    setPickMsg(null);
    try {
      const res = await window.cth.whatsappSetCapability(agent.id, true);
      if (res.ok) {
        if (res.restartNeeded && agent.ptyId) useStore.getState().setPendingRestart(agent.id, { at: Date.now(), reason: 'whatsapp' });
        setPick('');
      } else if (res.heldBy) setPickMsg(t('whatsapp.heldBy', { holder: nameOf(res.heldBy) }));
      else setPickMsg(res.reason ?? t('capabilities.saveFailed'));
    } catch {
      setPickMsg(t('capabilities.saveFailed'));
    } finally {
      setGiving(false);
    }
  };

  const errorLine = error && <div role="alert" style={alertLine}>! {error}</div>;
  const keyForm = (
    <form onSubmit={(e) => { e.preventDefault(); if (key.trim() && !busy) void save(); }} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <input
        className="cth-input" type="password" autoComplete="off" spellCheck={false} autoFocus={editing}
        value={key} onChange={(e) => { setKey(e.target.value); setError(null); }} disabled={busy}
        placeholder="bk_us1_…" aria-label={t('whatsapp.keyLabel')} style={field}
      />
      <PixelButton type="submit" variant="primary" size="sm" disabled={busy || !key.trim()}>{busy ? t('whatsapp.testing') : t('whatsapp.connect')}</PixelButton>
      {acct && <PixelButton variant="ghost" size="sm" disabled={busy} onClick={() => { setEditing(false); setKey(''); setError(null); }}>{t('whatsapp.cancel')}</PixelButton>}
    </form>
  );

  return (
    <div ref={rootRef} style={connectionLine}>
      <div style={lineHead}>
        <span aria-hidden="true" style={{ width: 16 }} />
        <LineGlyph kind="whatsapp" />
        <span ref={titleRef} tabIndex={-1} style={lineName}>{t('whatsapp.title')}</span>
        {acct
          ? <span style={{ ...badge, ...(needsYou ? needsBadge : okBadge) }}><Dot color={needsYou ? 'var(--cth-coral)' : 'var(--cth-mint)'} />{needsYou ? t('mailboxes.statusNeeds') : t('mailboxes.statusConnected')}</span>
          : <StatePill state="off">{t('whatsapp.notConnected')}</StatePill>}
        <InfoTip label={t('whatsapp.title')} text={`${t('whatsapp.intro')} ${t('whatsapp.costs')}`} />
        <span style={{ flex: 1 }} />
        {!acct && (
          <PixelButton variant="secondary" size="sm" ariaExpanded={unfolded} ariaControls={stepsId}
            onClick={() => { const next = !unfolded; setUnfolded(next); if (next) focusFirstStep(); }}>
            {t('whatsapp.open')}
          </PixelButton>
        )}
        {acct && !editing && (
          <>
            <PixelButton variant={needsYou ? 'secondary' : 'ghost'} size="sm" onClick={() => setEditing(true)}>{needsYou ? t('mailboxes.fix') : t('whatsapp.changeKey')}</PixelButton>
            {!confirming && <PixelButton variant="ghost" size="sm" onClick={() => setConfirming(true)}>{t('mailboxes.remove')}</PixelButton>}
          </>
        )}
      </div>
      <div role="status" className="cth-sr-only">{announce}</div>
      {acct && (
        <div style={hint}>
          {acct.businessNumber ? t('whatsapp.number', { number: `⁨${acct.businessNumber}⁩` }) : t('whatsapp.numberSoon')}
          {holder ? <>{' · '}{t('whatsapp.checkedBy', { name: holder })}</> : !showPicker && <>{' · '}{t('whatsapp.checkedByNobody')}</>}
        </div>
      )}
      {restarting && <div role="status" style={hint}>{t('whatsapp.pickedRestart', { name: restarting })}</div>}
      {needsYou && acct?.statusReason && <div style={alertLine}>! {acct.statusReason}</div>}
      {confirming && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13 }}>{t('whatsapp.removeSure')}{holder ? ` ${t('whatsapp.removeAffects', { name: holder })}` : ''}</span>
          <MiniButton tone="destructive" autoFocus onClick={() => { void remove(); }}>{t('mailboxes.removeIt')}</MiniButton>
          <MiniButton onClick={() => setConfirming(false)}>{t('mailboxes.keep')}</MiniButton>
        </div>
      )}
      {showPicker && (
        <WhatsAppHolderPicker
          id={pickId} selectRef={pickRef} members={members} pick={pick} setPick={(v) => { setPick(v); setPickMsg(null); }}
          giving={giving} give={() => { void give(); }} message={pickMsg}
        />
      )}
      {!acct && unfolded && (
        <WhatsAppSetupSteps id={stepsId} open={open} keyField={<>{keyForm}{errorLine}</>} />
      )}
      {acct && editing && <>{keyForm}{errorLine}</>}
      {!acct && !unfolded && errorLine}
      {acct && !editing && errorLine}
      {openFailed && <OpenFailed url={openFailed} />}
    </div>
  );
}

/** Who checks WhatsApp, when nobody does yet: no one is chosen for the owner
 *  (new hires start restricted), and Give it is the Access card's grant. */
function WhatsAppHolderPicker({ id, selectRef, members, pick, setPick, giving, give, message }: {
  id: string;
  selectRef: React.RefObject<HTMLSelectElement>;
  members: { id: string; name: string; description?: string }[];
  pick: string;
  setPick: (v: string) => void;
  giving: boolean;
  give: () => void;
  message: string | null;
}) {
  const { t } = useTranslation();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label htmlFor={id} style={{ fontSize: 13, fontWeight: 600, lineHeight: '18px', color: 'var(--cth-ink)' }}>{t('whatsapp.pickerLabel')}</label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <select id={id} ref={selectRef} className="cth-input" value={pick} onChange={(e) => setPick(e.target.value)} disabled={giving} style={select}>
          <option value="">{t('whatsapp.pickerNone')}</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.description ? `${m.name} (${m.description})` : m.name}</option>)}
        </select>
        <PixelButton variant="primary" size="sm" disabled={!pick || giving} onClick={give}>{giving ? t('whatsapp.giving') : t('whatsapp.giveIt')}</PixelButton>
      </div>
      {message && <div role="alert" style={alertLine}>! {message}</div>}
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return <span aria-hidden="true" style={{ width: 8, height: 8, background: color, display: 'inline-block' }} />;
}

const field: CSSProperties = { flex: 1, minWidth: 200, padding: '6px 8px', fontFamily: 'var(--cth-font-mono, monospace)', fontSize: 13 };
const select: CSSProperties = { flex: 1, minWidth: 200, height: 28, padding: '0 8px', fontFamily: 'var(--cth-font-ui)', fontSize: 13, color: 'var(--cth-ink)', background: 'var(--cth-card)', border: '1px solid var(--cth-line-input)', borderRadius: 'var(--cth-r-sm)' };
const alertLine: CSSProperties = { fontSize: 13, lineHeight: '18px', color: 'var(--cth-ink-900)' };
const badge: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, lineHeight: '20px', padding: '0 6px', flexShrink: 0 };
const okBadge: CSSProperties = { background: 'var(--cth-mint-light)', color: 'var(--cth-ink-900)' };
const needsBadge: CSSProperties = { background: 'var(--cth-coral-light)', color: 'var(--cth-ink-900)' };
