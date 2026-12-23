'use client';

import { useActionState } from 'react';
import { formatBookingDate } from '../../lib/booking';
import { apiStatusLabel, apiStatusTone, type ApiActivityRow, type ApiTokenRow } from '../../lib/api-tokens';
import { MAIL_API_SCOPES, MAIL_API_SCOPE_NAMES, type MailApiScope } from '../../lib/mail-api';
import { ConfirmSubmit } from '../confirm-submit';
import {
  createMailApiToken, revokeMailApiToken, rotateMailApiToken, type MailTokenFormState
} from './mail-api-actions';

const emptyState: MailTokenFormState = {};
const mailScopes = MAIL_API_SCOPE_NAMES as MailApiScope[];
const isMailToken = (token: ApiTokenRow) => token.scopes.some((scope) => scope === 'mail:read' || scope === 'mail:retry');

function TokenSecret({ state }: { state: MailTokenFormState }) {
  if (!state.token) return null;
  return <div className="api-token-secret" role="status">
    <strong>New mail API token</strong>
    <code>{state.token}</code>
    <p>{state.message}</p>
  </div>;
}

/**
 * BQ-24 / SEC-06: owner controls for mail API tokens. Tokens are hashed,
 * scoped, expire after 90 days and can be revoked or rotated immediately.
 */
export function MailApiSettings({ tokens, activity, unavailable }: {
  tokens: ApiTokenRow[];
  activity: ApiActivityRow[];
  unavailable: boolean;
}) {
  const [createState, createAction, creating] = useActionState(createMailApiToken, emptyState);
  const [rotateState, rotateAction, rotating] = useActionState(rotateMailApiToken, emptyState);
  const mailTokens = tokens.filter(isMailToken);
  const mailActivity = activity.filter((row) => row.route.startsWith('/api/v1/mail/'));
  const now = Date.now();

  return <section className="panel integration api-token-panel">
    <header className="webhook-heading">
      <div>
        <p className="eyebrow">Mail API</p>
        <h2>Read the approved email queue and retry one message.</h2>
        <p>Owner-issued bearer tokens call <code>/api/v1/mail/queue</code> and <code>/api/v1/mail/queue/&#123;id&#125;/retry</code>. Each token has an explicit scope, a one-minute rate window and an audit row for every request. Rotate a token to replace it: the old token stops working at once. The legacy <code>STUDIO_MAIL_API_TOKEN</code> secret still works when set, with the same limits.</p>
      </div>
      <span className="status" data-status={unavailable ? 'failed' : mailTokens.length ? 'done' : 'queued'}>
        {unavailable ? 'Unavailable' : mailTokens.length ? `${mailTokens.length} token${mailTokens.length === 1 ? '' : 's'}` : 'No tokens'}
      </span>
    </header>

    {unavailable && <p className="notice" role="alert">The mail API tokens are unavailable. Apply migration <code>20261223040200_mail_api_scopes.sql</code> and refresh.</p>}

    <details className="integration-settings api-docs">
      <summary>Mail API scopes, limits and errors</summary>
      <div className="api-scope-list">{mailScopes.map((scope) => <div key={scope}>
        <code>{scope}</code><span>{MAIL_API_SCOPES[scope].detail}</span>
      </div>)}</div>
      <p><code>GET /api/v1/mail/queue?status=attention&amp;limit=20</code> needs <code>mail:read</code>. <code>POST /api/v1/mail/queue/&#123;id&#125;/retry</code> needs <code>mail:retry</code> and accepts an optional <code>Idempotency-Key</code>.</p>
      <p>Limits are 120 requests per minute per token and 30 per minute per address. Responses carry <code>x-ratelimit-limit</code>, <code>x-ratelimit-remaining</code> and <code>x-ratelimit-reset</code>, plus <code>x-ip-ratelimit-*</code> for the address window. Over-limit requests return <code>429 rate_limited</code> with <code>retry-after</code>. A missing, unknown, revoked or expired token returns the same neutral <code>401</code>.</p>
    </details>

    {!unavailable && <form action={createAction} className="stack api-token-create">
      <label>Token name<input name="name" maxLength={80} required placeholder="Queue monitor" autoComplete="off" /></label>
      <fieldset>
        <legend>Scopes</legend>
        <div className="webhook-checks">
          {mailScopes.map((scope) => <label className="checkbox" key={scope}>
            <input type="checkbox" name="scopes" value={scope} defaultChecked />
            <span><strong>{MAIL_API_SCOPES[scope].label}</strong><small>{MAIL_API_SCOPES[scope].detail} <code>{scope}</code></small></span>
          </label>)}
        </div>
      </fieldset>
      <button className="button" disabled={creating}>{creating ? 'Creating token…' : 'Create mail token'}</button>
      {createState.message && <p role={createState.status === 'error' ? 'alert' : 'status'} className={createState.status === 'error' ? 'notice' : 'muted'}>
        {createState.message}
      </p>}
      <TokenSecret state={createState} />
    </form>}

    {!unavailable && rotateState.message && <p role={rotateState.status === 'error' ? 'alert' : 'status'} className={rotateState.status === 'error' ? 'notice' : 'muted'}>
      {rotateState.message}
    </p>}
    {!unavailable && rotateState.token && <TokenSecret state={rotateState} />}

    {!unavailable && mailTokens.length === 0 && <p className="empty">No mail API tokens yet. Create one above. The legacy environment token is unchanged.</p>}
    {!unavailable && mailTokens.length > 0 && <div className="api-token-list">
      {mailTokens.map((token) => {
        const expired = Date.parse(token.expires_at) <= now;
        const revoked = Boolean(token.revoked_at);
        return <article className="api-token-row" key={token.id}>
          <header>
            <div><strong>{token.name}</strong><small>Created {formatBookingDate(token.created_at)}</small></div>
            <span className="status" data-status={revoked || expired ? 'failed' : 'done'}>
              {revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}
            </span>
          </header>
          <p className="api-token-scopes">{token.scopes.map((scope) => <span key={scope}>{scope}</span>)}</p>
          <p className="muted api-token-meta">
            Last used {token.last_used_at ? formatBookingDate(token.last_used_at) : 'never'} · Expires {formatBookingDate(token.expires_at)}
            {revoked && token.revoked_at ? ` · Revoked ${formatBookingDate(token.revoked_at)}` : ''}
          </p>
          {!revoked && <div className="project-buttons">
            <form action={rotateAction}>
              <input type="hidden" name="token" value={token.id} />
              <input type="hidden" name="name" value={token.name} />
              {token.scopes.filter((scope): scope is MailApiScope => scope === 'mail:read' || scope === 'mail:retry')
                .map((scope) => <input key={scope} type="hidden" name="scopes" value={scope} />)}
              <ConfirmSubmit
                label="Rotate token"
                question={`Rotate ${token.name}? The old token stops working at once.`}
                confirmLabel={rotating ? 'Rotating…' : 'Rotate and show new token'}
                disabled={rotating}
              />
            </form>
            <form action={revokeMailApiToken}>
              <input type="hidden" name="token" value={token.id} />
              <ConfirmSubmit
                label="Revoke token"
                question={`Revoke ${token.name}? Tools using this token stop at once.`}
                confirmLabel="Revoke token"
              />
            </form>
          </div>}
        </article>;
      })}
    </div>}

    {!unavailable && <div className="webhook-attempts-block">
      <div className="panel-heading"><div><p className="eyebrow">Audit</p><h3>Recent mail API activity</h3></div><span className="muted">Newest first</span></div>
      {mailActivity.length ? <ul className="api-activity-list">
        {mailActivity.map((row) => <li key={row.id}>
          <div>
            <strong>{row.method} {row.route}</strong>
            <small>{row.token_name ?? `Legacy environment token${row.token_hint ? ` · ${row.token_hint}…` : ''}`}</small>
          </div>
          <span className="status" data-status={apiStatusTone(row.status)}>{apiStatusLabel(row.status)}</span>
          <time dateTime={row.created_at}>{formatBookingDate(row.created_at)}</time>
        </li>)}
      </ul> : <p className="muted">No mail API requests yet.</p>}
    </div>}
  </section>;
}
