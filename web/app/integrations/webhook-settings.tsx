'use client';

import { useActionState } from 'react';
import { formatBookingDate } from '../../lib/booking';
import {
  WEBHOOK_BACKOFF_SECONDS, WEBHOOK_DELIVERY_HEADER, WEBHOOK_EVENT_HEADER, WEBHOOK_EVENT_NAMES,
  WEBHOOK_EVENTS, WEBHOOK_MAX_ATTEMPTS, WEBHOOK_PAYLOAD_EXAMPLE, WEBHOOK_PAYLOAD_VERSION,
  WEBHOOK_SIGNATURE_HEADER, WEBHOOK_TIMESTAMP_HEADER, WEBHOOK_VERSION_HEADER,
  webhookAttemptStatus, webhookEventLabel, webhookStatusTone, type WebhookAttemptRow,
  type WebhookDeliveryRow, type WebhookEndpointRow, type WebhookEventName
} from '../../lib/webhook-events';
import {
  createWebhookEndpoint, deleteWebhookEndpoint, replayWebhookDelivery, rotateWebhookSecret,
  setWebhookEnabled, testWebhookEndpoint, type WebhookFormState, type WebhookReplayState,
  type WebhookTestState
} from './webhook-actions';

const emptyState: WebhookFormState = {};
const emptyReplayState: WebhookReplayState = {};
const emptyTestState: WebhookTestState = {};

function Secret({ state }: { state: WebhookFormState }) {
  if (!state.secret) return null;
  return <div className="webhook-secret" role="status">
    <strong>{state.status === 'rotated' ? 'New signing secret' : 'Signing secret'}</strong>
    <code>{state.secret}</code>
    <p>{state.message}</p>
  </div>;
}

export function WebhookSettings({ endpoints, attempts, deliveries, unavailable, baseUrlConfigured }: {
  endpoints: WebhookEndpointRow[];
  attempts: WebhookAttemptRow[];
  deliveries: WebhookDeliveryRow[];
  unavailable: boolean;
  baseUrlConfigured: boolean;
}) {
  const [createState, createAction, creating] = useActionState(createWebhookEndpoint, emptyState);
  const [rotateState, rotateAction, rotating] = useActionState(rotateWebhookSecret, emptyState);
  const [replayState, replayAction, replaying] = useActionState(replayWebhookDelivery, emptyReplayState);
  const [testState, testAction, testing] = useActionState(testWebhookEndpoint, emptyTestState);

  return <section className="panel integration webhook-panel">
    <header className="webhook-heading">
      <div>
        <p className="eyebrow">Outbound webhooks</p>
        <h2>Send booking events to another tool.</h2>
        <p>Each active endpoint receives one signed JSON request for every matching booking event. Send a test to prove the wiring now; the real booking delivery still runs in the scheduled worker, so a slow receiver never delays the booking action.</p>
      </div>
      <span className="status" data-status={unavailable ? 'failed' : endpoints.length ? 'done' : 'queued'}>
        {unavailable ? 'Unavailable' : endpoints.length ? `${endpoints.length} endpoint${endpoints.length === 1 ? '' : 's'}` : 'No endpoints'}
      </span>
    </header>

    {unavailable && <p className="notice" role="alert">Webhooks are unavailable. Apply migrations through <code>20261212370000_webhook_delivery_replay.sql</code> and refresh.</p>}
    {!baseUrlConfigured && <p className="notice" role="status">No public Desk base URL is set. Webhook delivery does not need one; payloads carry booking data only.</p>}
    {replayState.message && <p role={replayState.status === 'error' ? 'alert' : 'status'} className={replayState.status === 'error' ? 'notice' : 'muted'}>
      {replayState.message}
    </p>}

    <details className="integration-settings webhook-docs">
      <summary>Event names, payload and signature</summary>
      <p><strong>Version {WEBHOOK_PAYLOAD_VERSION}.</strong> The payload carries only safe booking fields. It never contains client name, email, phone, notes or payment data.</p>
      <div className="webhook-event-list">
        {WEBHOOK_EVENT_NAMES.map((name) => <div key={name}>
          <code>{name}</code><span>{WEBHOOK_EVENTS[name].detail}</span>
        </div>)}
      </div>
      <h3>Payload shape</h3>
      <pre className="webhook-example">{WEBHOOK_PAYLOAD_EXAMPLE}</pre>
      <p>Reschedule events add a <code>reschedule</code> object with <code>status</code>, <code>requested_starts_at</code>, <code>previous_starts_at</code> and <code>request_id</code>. Other events use <code>null</code>.</p>
      <h3>Request headers</h3>
      <dl className="webhook-headers">
        <div><dt><code>{WEBHOOK_EVENT_HEADER}</code></dt><dd>The event name.</dd></div>
        <div><dt><code>{WEBHOOK_DELIVERY_HEADER}</code></dt><dd>A stable delivery id. Use it to de-duplicate retries.</dd></div>
        <div><dt><code>{WEBHOOK_TIMESTAMP_HEADER}</code></dt><dd>Unix time in seconds when the request was signed.</dd></div>
        <div><dt><code>{WEBHOOK_SIGNATURE_HEADER}</code></dt><dd><code>sha256=&lt;hex&gt;</code> over the timestamp, a dot and the raw body.</dd></div>
        <div><dt><code>{WEBHOOK_VERSION_HEADER}</code></dt><dd><code>{WEBHOOK_PAYLOAD_VERSION}</code></dd></div>
      </dl>
      <h3>Verify a request</h3>
      <pre className="webhook-example">{`signed = timestamp + "." + rawRequestBody
expected = hex(HMAC-SHA256(secret, signed))
X-Studio-Signature must equal "sha256=" + expected`}</pre>
      <p>Reject a timestamp older than five minutes. Treat the request body as raw bytes; do not reserialise it before checking the signature. Retries use the same delivery id. There are at most {WEBHOOK_MAX_ATTEMPTS} attempts. Retry waits are {WEBHOOK_BACKOFF_SECONDS.join(', ')} seconds. A paused or deleted endpoint receives no new request; past attempts stay for audit.</p>
      <p>A replay sends the same event id and signed body again with a new delivery id. De-duplicate on the event id in the payload when a replay is intentional. The original failed delivery and its attempts stay unchanged. Replay is owner-only and accepts a failed delivery once.</p>
      <h3>Test delivery</h3>
      <p><strong>Send test</strong> creates one <code>webhook.test</code> event through the same headers and signature. It shows the receiver result at once and adds the attempt to the delivery history below. A test is never retried, so its delivery stops at one attempt.</p>
    </details>

    {!unavailable && <form action={createAction} className="stack webhook-create">
      <div className="form-grid">
        <label>Endpoint name<input name="label" maxLength={80} required placeholder="Client operations" autoComplete="off" /></label>
        <label>Endpoint URL<input name="url" type="url" maxLength={2048} required placeholder="https://example.com/hooks/studio" autoComplete="off" spellCheck={false} /></label>
      </div>
      <fieldset>
        <legend>Events</legend>
        <div className="webhook-checks">
          {WEBHOOK_EVENT_NAMES.map((name) => <label className="checkbox" key={name}>
            <input type="checkbox" name="events" value={name} defaultChecked />
            <span><strong>{WEBHOOK_EVENTS[name].label}</strong><small>{WEBHOOK_EVENTS[name].detail}</small></span>
          </label>)}
        </div>
      </fieldset>
      <button className="button" disabled={creating}>{creating ? 'Adding webhook…' : 'Add webhook'}</button>
      {createState.message && <p role={createState.status === 'error' ? 'alert' : 'status'} className={createState.status === 'error' ? 'notice' : 'muted'}>
        {createState.message}
      </p>}
      <Secret state={createState} />
    </form>}

    {!unavailable && endpoints.length === 0 && <p className="empty">No webhook endpoints yet. Add one above. The Desk sends nothing until you do.</p>}
    {!unavailable && endpoints.length > 0 && <div className="webhook-endpoint-list">
      {endpoints.map((endpoint) => <article className="webhook-endpoint" key={endpoint.id}>
        <header>
          <div>
            <strong>{endpoint.label}</strong>
            <small><code>{endpoint.url}</code></small>
          </div>
          <span className="status" data-status={endpoint.enabled ? 'done' : 'attention'}>{endpoint.enabled ? 'Active' : 'Paused'}</span>
        </header>
        <p className="webhook-events">{endpoint.events.map((name) => <span key={name}>{WEBHOOK_EVENTS[name as WebhookEventName]?.label ?? name}</span>)}</p>
        <p className="muted webhook-last">
          {endpoint.last_status
            ? `Last attempt ${webhookAttemptStatus[endpoint.last_status] ?? endpoint.last_status}${endpoint.last_response_code ? ` · HTTP ${endpoint.last_response_code}` : ''}${endpoint.last_attempt_at ? ` · ${formatBookingDate(endpoint.last_attempt_at)}` : ''}`
            : 'No delivery attempt yet.'}
        </p>
        <div className="project-buttons">
          <form action={testAction}>
            <input type="hidden" name="endpoint" value={endpoint.id} />
            <button className="button secondary" disabled={testing}>{testing ? 'Sending test…' : 'Send test'}</button>
          </form>
          <form action={setWebhookEnabled}>
            <input type="hidden" name="endpoint" value={endpoint.id} />
            <input type="hidden" name="enabled" value={endpoint.enabled ? 'false' : 'true'} />
            <button className="button secondary">{endpoint.enabled ? 'Pause' : 'Resume'}</button>
          </form>
          <form action={rotateAction}>
            <input type="hidden" name="endpoint" value={endpoint.id} />
            <button className="button secondary" disabled={rotating}>{rotating ? 'Rotating…' : 'Rotate secret'}</button>
          </form>
          <form action={deleteWebhookEndpoint}>
            <input type="hidden" name="endpoint" value={endpoint.id} />
            <button className="button secondary">Delete</button>
          </form>
        </div>
        {rotateState.endpointId === endpoint.id && <Secret state={rotateState} />}
        {testState.endpointId === endpoint.id && testState.message && <p
          role={testState.status === 'error' ? 'alert' : 'status'}
          className={testState.status === 'success' ? 'muted' : 'notice'}>
          {testState.message}
        </p>}
        <div className="webhook-delivery-block">
          <div className="panel-heading"><div><p className="eyebrow">Delivery history</p><h4>Recent deliveries</h4></div><span className="muted">Newest first</span></div>
          {deliveries.filter((delivery) => delivery.endpoint_id === endpoint.id).length
            ? <ul className="webhook-deliveries">
              {deliveries.filter((delivery) => delivery.endpoint_id === endpoint.id).slice(0, 8).map((delivery) => <li key={delivery.delivery_id}>
                <div>
                  <strong>{webhookEventLabel(delivery.event_name)}</strong>
                  <small>
                    Attempt {delivery.attempts}/{WEBHOOK_MAX_ATTEMPTS}
                    {delivery.last_response_code ? ` · HTTP ${delivery.last_response_code}` : ''}
                    {delivery.replay_of ? ` · Replay of ${delivery.replay_of.slice(0, 8)}…` : ''}
                  </small>
                  <small className="muted">Delivery {delivery.delivery_id.slice(0, 8)}… · Event {delivery.event_id.slice(0, 8)}…</small>
                  {delivery.last_error && <small className="muted">{delivery.last_error}</small>}
                  <small className="muted">{formatBookingDate(delivery.updated_at)}</small>
                </div>
                <span className="status" data-status={webhookStatusTone(delivery.status)}>
                  {webhookAttemptStatus[delivery.status] ?? delivery.status}
                </span>
                {delivery.status === 'failed' && !delivery.replay_id
                  ? <form action={replayAction}>
                    <input type="hidden" name="delivery" value={delivery.delivery_id} />
                    <button className="button secondary" disabled={replaying}>{replaying ? 'Replaying…' : 'Replay failed delivery'}</button>
                  </form>
                  : delivery.replay_id ? <small className="muted">Replay queued</small> : null}
              </li>)}
            </ul>
            : <p className="muted">No deliveries for this endpoint yet.</p>}
        </div>
      </article>)}
    </div>}

    {!unavailable && <div className="webhook-attempts-block">
      <div className="panel-heading"><div><p className="eyebrow">Audit</p><h3>Recent delivery attempts</h3></div><span className="muted">Newest first</span></div>
      {attempts.length ? <ul className="webhook-attempts">
        {attempts.map((attempt) => <li key={attempt.attempt_id}>
          <div>
            <strong>{webhookEventLabel(attempt.event_name)}</strong>
            <small>{attempt.endpoint_label} · attempt {attempt.attempt}{attempt.response_code ? ` · HTTP ${attempt.response_code}` : ''}</small>
            {attempt.error && <small className="muted">{attempt.error}</small>}
          </div>
          <span className="status" data-status={webhookStatusTone(attempt.status)}>{webhookAttemptStatus[attempt.status] ?? attempt.status}</span>
          <time dateTime={attempt.started_at}>{formatBookingDate(attempt.started_at)}</time>
        </li>)}
      </ul> : <p className="muted">No delivery attempts yet.</p>}
    </div>}
  </section>;
}
