'use client';

import { useState } from 'react';
import { suppressionConfirm } from '../../lib/integrations-view';
import { clearMailSuppression } from '../mail-actions';
import { mailRetryNoticeOk, mailRetryNotices } from '../../lib/mail-retry';
import { IntegrationsDialog } from './modal';

export interface SuppressionRow {
  address: string;
  reason: string;
  detail: string | null;
  updated_at: string;
}

const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
const when = (value: string) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? stamp.format(date) : 'time not recorded';
};

export function SuppressionList({ rows, unavailable, notice, card }: {
  rows: SuppressionRow[]; unavailable: boolean; notice?: string; card?: import('../../lib/integrations-view').IntegrationCard;
}) {
  const [target, setTarget] = useState<SuppressionRow | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = suppressionConfirm(target?.address ?? '', target?.reason ?? 'bounced');
  const message = notice && mailRetryNotices[notice] ? mailRetryNotices[notice] : null;
  const status = unavailable ? 'unavailable' : rows.length ? 'connected' : 'off';
  return <section className="panel integration ix-card" id="suppressions" aria-labelledby="suppressions-title">
    <div className="integration-head">
      <span className="status" data-status={unavailable ? 'failed' : rows.length ? 'done' : 'queued'}>
        {unavailable ? 'Unavailable' : rows.length ? `${rows.length} suppressed` : 'None suppressed'}
      </span>
    </div>
    <h2 id="suppressions-title">Suppressed addresses</h2>
    <p>These addresses are held before the next provider request after a bounce or spam complaint. Remove an entry only after the address is fixed.</p>
    <p className="ix-next"><strong>Next step:</strong> {unavailable ? 'Apply migration 20261212210000_mail_delivery.sql and refresh.' : rows.length ? 'Check the address is fixed, then remove its suppression.' : 'Nothing to do. A new bounce or complaint appears here automatically.'}</p>
    {message && <p role={notice && mailRetryNoticeOk(notice) ? 'status' : 'alert'} className={notice && mailRetryNoticeOk(notice) ? 'security-notice' : 'notice'}>{message}</p>}
    {unavailable && <p role="alert" className="notice">The suppression list is unavailable. Apply migration <code>20261212210000_mail_delivery.sql</code> and refresh.</p>}
    {!unavailable && rows.length === 0 && <p className="empty">No address is suppressed. Approved email can reach every recipient.</p>}
    {!unavailable && rows.length > 0 && <ul className="quote-document-list ix-suppression-list">
      {rows.map((row) => <li key={row.address}>
        <div>
          <strong>{row.address}</strong>
          <small>{row.reason === 'complained' ? 'Spam complaint' : 'Bounced'}{row.detail ? ` · ${row.detail}` : ''}</small>
          <small className="muted">{when(row.updated_at)}</small>
        </div>
        <button type="button" className="button secondary" onClick={() => setTarget(row)} aria-haspopup="dialog">Remove…</button>
      </li>)}
    </ul>}
    {card && card.links.length > 0 && <p className="ix-links">
      {card.links.map((link) => <a key={link.href} className="text-link" href={link.href}>{link.label}</a>)}
    </p>}
    <IntegrationsDialog
      open={Boolean(target)}
      onClose={() => { if (!busy) setTarget(null); }}
      title={confirm.title}
      intro={<p>{confirm.body}</p>}
    >
      <form action={clearMailSuppression} onSubmit={() => setBusy(true)} className="stack">
        <input type="hidden" name="address" value={target?.address ?? ''} />
        <div className="ix-dialog-actions">
          <button className="button" disabled={busy}>{busy ? 'Removing…' : confirm.confirmLabel}</button>
          <button type="button" className="button secondary" onClick={() => setTarget(null)} disabled={busy}>Keep suppression</button>
        </div>
      </form>
    </IntegrationsDialog>
  </section>;
}
