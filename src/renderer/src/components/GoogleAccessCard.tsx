import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { Agent } from '@/store/store';
import { useStore } from '@/store/store';
import { useHarnessConfig } from '@/hooks/useHarnessConfig';
import { GOOGLE_SERVICES, type GoogleLevel, type GoogleService } from '@shared/google';
import { TriggerCard } from './triggers/ui';
import { InfoTip } from './InfoTip';
import { hint } from './fieldText';

/**
 * Google on a member's Access tab (docs/designs/google-workspace.md, G8): for
 * each signed in account, Calendar and Drive at Off, Read only or Can change.
 * Off for every hire until the owner sets it (new hires start restricted).
 */
export function GoogleAccessCard({ agent, name }: { agent: Agent; name: string }) {
  const { t } = useTranslation();
  const config = useHarnessConfig();
  const [failed, setFailed] = useState(false);
  const pendingReason = useStore((s) => s.pendingRestart[agent.id]?.reason);
  if (!config) return null;
  // Google tools reach Claude members only for now (design G7, Claude first).
  const onClaude = (agent.provider ?? 'claude') === 'claude';
  const accounts = config.google ?? [];
  const grants = config.agentCapabilities?.[agent.id]?.google ?? {};

  const set = async (accountId: string, service: GoogleService, level: GoogleLevel | null): Promise<void> => {
    setFailed(false);
    try {
      const res = await window.cth.googleSetCapability(agent.id, accountId, service, level);
      if (!res.ok) { setFailed(true); return; }
      if (res.restartNeeded && agent.ptyId && onClaude) useStore.getState().setPendingRestart(agent.id, { at: Date.now(), reason: 'google' });
      const stillHas = level !== null || Object.entries(grants).some(([id, g]) => Object.entries(g ?? {}).some(([s, l]) => l && !(id === accountId && s === service)));
      if (!stillHas && useStore.getState().pendingRestart[agent.id]?.reason === 'google') useStore.getState().setPendingRestart(agent.id, undefined);
    } catch { setFailed(true); }
  };

  return (
    <div data-google-group>
      <TriggerCard title={t('google.access')} blurb={t('google.accessBlurb')}>
        {!onClaude && <div style={hint}>{t('google.claudeOnly', { name })}</div>}
        {!accounts.length && <div style={hint}>{t('google.accessNone')}</div>}
        {accounts.map((a) => (
          <div key={a.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--cth-ink-900)' }}>{a.email}</div>
            {GOOGLE_SERVICES.map((s) => {
              const allowed = a.services.includes(s);
              const level = grants[a.id]?.[s] ?? '';
              const label = t('google.levelLabel', { service: t(`google.${s}`), email: a.email });
              return (
                <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, minWidth: 72 }}>{t(`google.${s}`)}</span>
                  <select className="cth-input" aria-label={label} value={level} disabled={!allowed && !level}
                    onChange={(e) => { const v = e.target.value; void set(a.id, s, v === 'read' || v === 'change' ? v : null); }} style={select}>
                    <option value="">{t('google.off')}</option>
                    <option value="read">{t('google.read')}</option>
                    <option value="change">{t('google.change')}</option>
                  </select>
                  {!allowed && <InfoTip label={label} text={t('google.notAllowedTip')} />}
                </div>
              );
            })}
          </div>
        ))}
        {failed && <div role="alert" style={{ fontSize: 13, color: 'var(--cth-ink-900)' }}>! {t('capabilities.saveFailed')}</div>}
        {pendingReason === 'google' && <div role="status" style={hint}>{t('google.restart', { name })}</div>}
      </TriggerCard>
    </div>
  );
}

const select: CSSProperties = { height: 28, padding: '0 8px', fontFamily: 'var(--cth-font-ui)', fontSize: 13, color: 'var(--cth-ink)', background: 'var(--cth-card)', border: '1px solid var(--cth-line-input)' };
