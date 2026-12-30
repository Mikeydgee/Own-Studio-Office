'use client';

import { useState, type FormEvent } from 'react';
import { formatBookingDate } from '../../lib/booking';
import {
  WEBHOOK_BACKOFF_SECONDS, WEBHOOK_DELIVERY_HEADER, WEBHOOK_EVENT_HEADER, WEBHOOK_EVENT_NAMES,
  WEBHOOK_EVENTS, WEBHOOK_MAX_ATTEMPTS, WEBHOOK_MAX_TOTAL_ATTEMPTS, WEBHOOK_PAYLOAD_EXAMPLE, WEBHOOK_PAYLOAD_VERSION,
  WEBHOOK_SIGNATURE_HEADER, WEBHOOK_SIGNATURE_V2_HEADER, WEBHOOK_TIMESTAMP_HEADER, WEBHOOK_VERSION_HEADER,
  webhookAttemptStatus, webhookEventLabel, webhookStatusTone, type WebhookAttemptRow,
  type WebhookDeliveryRow, type WebhookEndpointRow, type WebhookEventName
} from '../../lib/webhook-events';
import {
  createWebhookEndpoint, deleteWebhookEndpoint, replayWebhookDelivery, retryWebhookDelivery,
  rotateWebhookSecret, setWebhookEnabled, testWebhookEndpoint, updateWebhookEndpoint,
  type WebhookFormState, type WebhookReplayState, type WebhookRetryState, type WebhookTestState
} from './webhook-actions';
import { IntegrationsDialog } from './modal';
import { SecretReveal } from './secret-reveal';
import { usePreservedFormAction } from './form-action';

const emptyState: WebhookFormState = {};
const emptyReplayState: WebhookReplayState = {};
const emptyRetryState: WebhookRetryState = {};
const emptyTestState: WebhookTestState = {};

export function WebhookSettings({ endpoints, attempts, deliveries, unavailable, historyDeferred = false, baseUrlConfigured, card }: {
  endpoints: WebhookEndpointRow[];
  attempts: WebhookAttemptRow[];
  deliveries: WebhookDeliveryRow[];
  unavailable: boolean;
  historyDeferred?: boolean;
  baseUrlConfigured: boolean;
  card?: import('../../lib/integrations-view').IntegrationCard;
}) {
  const createForm = usePreservedFormAction(createWebhookEndpoint, emptyState);
  const rotateForm = usePreservedFormAction(rotateWebhookSecret, emptyState);
  const replayForm = usePreservedFormAction(replayWebhookDelivery, emptyReplayState);
  const retryForm = usePreservedFormAction(retryWebhookDelivery, emptyRetryState);
  const updateForm = usePreservedFormAction(updateWebhookEndpoint, emptyState);
  const testForm = usePreservedFormAction(testWebhookEndpoint, emptyTestState);
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState(false);
  const [modal, setModal] = useState<{ kind: 'test' | 'rotate' | 'delete'; endpoint: WebhookEndpointRow } | null>(null);
  const [modalTried, setModalTried] = useState(false);
  const createState = createForm.state;
  const rotateState = rotateForm.state;
  const replayState = replayForm.state;
  const retryState = retryForm.state;
  const updateState = updateForm.state;
  const testState = testForm.state;
  const creating = createForm.pending;
  const rotating = rotateForm.pending;
  const replaying = replayForm.pending;
  const retrying = retryForm.pending;
  const updating = updateForm.pending;
  const testing = testForm.pending;
  const openModal = (kind: 'test' | 'rotate' | 'delete', endpoint: WebhookEndpointRow) => {
    setModalTried(false);
    setModal({ kind, endpoint });
  };
  const closeModal = () => { if (!testing && !rotating) setModal(null); };
  const submitCreate = (event: FormEvent<HTMLFormElement>) => { setCreated(true); createForm.submit(event); };
  const submitRotate = (event: FormEvent<HTMLFormElement>) => { setModalTried(true); rotateForm.submit(event); };
  const submitTest = (event: FormEvent<HTMLFormElement>) => { setModalTried(true); testForm.submit(event); };

  return <section className="panel integration webhook-panel ix-doc-card" id="card-webhooks" aria-labelledby="webhooks-title">
    <header className="webhook-heading">
      <div>
        <p className="eyebrow">Outbound webhooks</p>
        <h2 id="webhooks-title">Send booking events to another tool.</h2>
        <p>Each active endpoint receives one signed JSON request for every event it subscribes to. The scheduled worker retries a failed delivery, and the delivery log shows every attempt. Send a test to prove the wiring now; the real booking delivery still runs in the worker, so a slow receiver never delays the booking action.</p>
      </div>
      <span className="status" data-status={unavailable ? 'failed' : endpoints.length ? 'done' : 'queued'}>
        {unavailable ? 'Unavailable' : endpoints.length ? `${endpoints.length} endpoint${endpoints.length === 1 ? '' : 's'}` : 'No endpoints'}
      </span>
    </header>

    <p className="ix-next"><strong>Next step:</strong> {card?.nextStep ?? (unavailable ? 'Apply migration 20261212390000_webhook_retry.sql and refresh.' : endpoints.length ? 'Send a test from an endpoint, or retry a failed delivery below.' : 'Add a webhook endpoint to start sending signed events.')}</p>
    {unavailable && <p className="notice" role="alert">Webhooks are unavailable. Apply migrations through <code>20261212390000_webhook_retry.sql</code> and refresh.</p>}
    {!unavailable && card && card.links.length > 0 && <p className="ix-links">{card.links.map((link) => <a key={link.href} className="text-link" href={link.href}>{link.label}</a>)}</p>}
    {!baseUrlConfigured && <p className="notice notice--quiet" role="status">No public Desk base URL is set. Webhook delivery does not need one; payloads carry booking data only.</p>}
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
      <h3>Inbound events</h3>
      <p>An endpoint subscribed to <strong>Inbound event</strong> (<code>integration.event</code>) receives each event posted through the API. The sender type and payload sit under <code>data</code>. Route on <code>data.type</code>; the event id matches the received event in the Booking API section.</p>
      <pre className="webhook-example">{`{
  "version": "2026-12-12",
  "id": "event-uuid",
  "event": "integration.event",
  "occurred_at": "2026-12-12T11:00:00.000Z",
  "data": {
    "type": "order.created",
    "payload": { "order_id": "A-1001", "total": 249 }
  }
}`}</pre>
      <h3>Request headers</h3>
      <dl className="webhook-headers">
        <div><dt><code>{WEBHOOK_EVENT_HEADER}</code></dt><dd>The event name.</dd></div>
        <div><dt><code>{WEBHOOK_DELIVERY_HEADER}</code></dt><dd>A stable delivery id. Use it to de-duplicate retries.</dd></div>
        <div><dt><code>{WEBHOOK_TIMESTAMP_HEADER}</code></dt><dd>Unix time in seconds fixed when the delivery was created. A retry reuses it.</dd></div>
        <div><dt><code>{WEBHOOK_SIGNATURE_V2_HEADER}</code></dt><dd><code>sha256=&lt;hex&gt;</code> over the version, timestamp, event name, delivery id and raw body. Use this header.</dd></div>
        <div><dt><code>{WEBHOOK_SIGNATURE_HEADER}</code></dt><dd>The legacy signature over the timestamp, a dot and the raw body. It stays for older receivers.</dd></div>
        <div><dt><code>{WEBHOOK_VERSION_HEADER}</code></dt><dd><code>{WEBHOOK_PAYLOAD_VERSION}</code></dd></div>
      </dl>
      <h3>Verify a request</h3>
      <pre className="webhook-example">{`import { createHmac, timingSafeEqual } from "node:crypto";

const signed = ["v2", timestamp, eventName, deliveryId, rawBody].join("\\n");
const expected = createHmac("sha256", secret).update(signed).digest("hex");
const received = signatureHeader.replace(/^sha256=/, "");
const ok = timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(received, "hex"));`}</pre>
      <p>Use the event name and delivery id from the headers you received. The raw body contains the event id. Treat the body as raw bytes; do not reserialise it before checking the signature. Reject a timestamp outside your accepted window. The signed timestamp is fixed when the delivery is created, so a legitimate retry carries the original timestamp.</p>
      <p>The worker reads the endpoint secret when each attempt starts. Rotation therefore changes the signature for the next attempt, <strong>including a retry of a delivery that was queued before the rotation</strong>. Update the receiver before you rotate. The old secret stops working at that point. The secret is shown once at creation and once at rotation; store it then. No page or API response shows it again.</p>
      <p>A non-2xx reply, a network error and a timeout are retried automatically. There are at most {WEBHOOK_MAX_ATTEMPTS} automatic attempts. Retry waits are {WEBHOOK_BACKOFF_SECONDS.join(', ')} seconds. A failed delivery has <strong>Retry once</strong>, which queues one more attempt with the same body and signed timestamp; its signature uses the endpoint's current secret, up to {WEBHOOK_MAX_TOTAL_ATTEMPTS} attempts in total. A paused or deleted endpoint receives no new request; past attempts stay for audit.</p>
      <p>A replay sends the same event id and signed body again as a new delivery row, with the same signed timestamp. De-duplicate on the event id when a replay is intentional. The original failed delivery and its attempts stay unchanged. Replay is owner-only and accepts a failed delivery once.</p>
      <h3>Test delivery</h3>
      <p><strong>Send test</strong> creates one <code>webhook.test</code> event through the same headers and signature. It shows the receiver result at once and adds the attempt to the delivery history below. A test is never retried automatically, so it stops at one attempt. If it fails, <strong>Retry once</strong> can queue one more attempt.</p>
    </details>

    {!unavailable && <div className="ix-card-actions">
      <button type="button" className="button" onClick={() => { setCreated(false); setCreateOpen(true); }} aria-haspopup="dialog">Add webhook</button>
    </div>}
    {!unavailable && <IntegrationsDialog open={createOpen} onClose={() => { if (!creating) { setCreateOpen(false); setCreated(false); } }} title="Add a webhook endpoint" wide
      intro={<p>Each active endpoint receives one signed request for every chosen event. The signing secret is shown once after you add it.</p>}>
      <form onSubmit={submitCreate} className="stack webhook-create">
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
      {createState.message && <p role={createState.status === 'error' ? 'alert' : 'status'} className={createState.status === 'error' ? 'notice' : 'muted'}>
        {createState.message}
      </p>}
      {created && createState.secret && <SecretReveal value={createState.secret} kind="webhook" heading="New signing secret" />}
      <div className="ix-dialog-actions">
        <button className="button" disabled={creating}>{creating ? 'Adding webhook…' : 'Add webhook'}</button>
        <button type="button" className="button secondary" onClick={() => { setCreateOpen(false); setCreated(false); }} disabled={creating}>{createState.secret ? 'Done' : 'Cancel'}</button>
      </div>
      </form>
    </IntegrationsDialog>}

    {!unavailable && endpoints.length === 0 && <p className="empty">No webhook endpoints yet. Add one above. The Desk sends nothing until you do.</p>}
    {!unavailable && endpoints.length > 0 && <div className="webhook-endpoint-list">
      {endpoints.map((endpoint) => <article className="webhook-endpoint" key={endpoint.id}>
        <header>
          <div>
            <strong>{endpoint.label}</strong>
            <small><code>{endpoint.url}</code></small>
            <small className="muted">Signed · HMAC-SHA256 · secret rotated {formatBookingDate(endpoint.secret_rotated_at)}</small>
          </div>
          <div className="webhook-endpoint-badges">
            <span className="status" data-status="done">Signed</span>
            <span className="status" data-status={endpoint.enabled ? 'done' : 'attention'}>{endpoint.enabled ? 'Active' : 'Paused'}</span>
          </div>
        </header>
        <p className="webhook-events">{endpoint.events.map((name) => <span key={name}>{WEBHOOK_EVENTS[name as WebhookEventName]?.label ?? name}</span>)}</p>
        <p className="muted webhook-last">
          {endpoint.last_status
            ? `Last attempt ${webhookAttemptStatus[endpoint.last_status] ?? endpoint.last_status}${endpoint.last_response_code ? ` · HTTP ${endpoint.last_response_code}` : ''}${endpoint.last_attempt_at ? ` · ${formatBookingDate(endpoint.last_attempt_at)}` : ''}`
            : 'No delivery attempt yet.'}
        </p>
        <div className="project-buttons">
          <button type="button" className="button secondary" onClick={() => openModal('test', endpoint)} aria-haspopup="dialog">Send test…</button>
          <form action={setWebhookEnabled}>
            <input type="hidden" name="endpoint" value={endpoint.id} />
            <input type="hidden" name="enabled" value={endpoint.enabled ? 'false' : 'true'} />
            <button className="button secondary" aria-label={`${endpoint.enabled ? 'Pause' : 'Resume'} ${endpoint.label}`}>{endpoint.enabled ? 'Pause' : 'Resume'}</button>
          </form>
          <button type="button" className="button secondary" onClick={() => openModal('rotate', endpoint)} aria-haspopup="dialog">Rotate secret…</button>
          <button type="button" className="button secondary" onClick={() => openModal('delete', endpoint)} aria-haspopup="dialog">Delete…</button>
        </div>
        <details className="webhook-edit">
          <summary>Edit endpoint and event subscriptions</summary>
          <form onSubmit={updateForm.submit} className="stack">
            <input type="hidden" name="endpoint" value={endpoint.id} />
            <div className="form-grid">
              <label>Endpoint name<input name="label" defaultValue={endpoint.label} maxLength={80} required autoComplete="off" /></label>
              <label>Endpoint URL<input name="url" type="url" defaultValue={endpoint.url} maxLength={2048} required autoComplete="off" spellCheck={false} /></label>
            </div>
            <fieldset>
              <legend>Events</legend>
              <div className="webhook-checks">
                {WEBHOOK_EVENT_NAMES.map((name) => <label className="checkbox" key={name}>
                  <input type="checkbox" name="events" value={name} defaultChecked={endpoint.events.includes(name)} />
                  <span><strong>{WEBHOOK_EVENTS[name].label}</strong><small>{WEBHOOK_EVENTS[name].detail}</small></span>
                </label>)}
              </div>
            </fieldset>
            <button className="button secondary" disabled={updating}>{updating ? 'Saving…' : 'Save endpoint'}</button>
            {updateState.endpointId === endpoint.id && updateState.message && <p
              role={updateState.status === 'error' ? 'alert' : 'status'}
              className={updateState.status === 'error' ? 'notice' : 'muted'}>
              {updateState.message}
            </p>}
          </form>
        </details>
        <div className="webhook-delivery-block">
          <div className="panel-heading"><div><p className="eyebrow">Delivery history</p><h4>Recent deliveries</h4></div><span className="muted">Newest first</span></div>
          {historyDeferred
            ? <p className="muted">Delivery history is loaded on demand. <a className="text-link" href="/integrations?section=developers#group-developers">Load webhook history</a></p>
            : deliveries.filter((delivery) => delivery.endpoint_id === endpoint.id).length
            ? <ul className="webhook-deliveries">
              {deliveries.filter((delivery) => delivery.endpoint_id === endpoint.id).slice(0, 8).map((delivery) => <li key={delivery.delivery_id}>
                <div>
                  <strong>{webhookEventLabel(delivery.event_name)}</strong>
                  <small>
                    Attempts {delivery.attempts} of {delivery.attempt_limit}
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
                {delivery.status === 'failed'
                  ? <div className="webhook-delivery-actions">
                    <form onSubmit={retryForm.submit}>
                      <input type="hidden" name="delivery" value={delivery.delivery_id} />
                      <button className="button secondary" disabled={retrying}>{retrying ? 'Queuing…' : 'Retry once'}</button>
                    </form>
                    {!delivery.replay_id && <form onSubmit={replayForm.submit}>
                      <input type="hidden" name="delivery" value={delivery.delivery_id} />
                      <button className="button secondary" disabled={replaying}>{replaying ? 'Replaying…' : 'Replay as new delivery'}</button>
                    </form>}
                  </div>
                  : delivery.replay_id ? <small className="muted">Replay queued</small> : null}
                {retryState.deliveryId === delivery.delivery_id && retryState.message && <small
                  role={retryState.status === 'error' ? 'alert' : 'status'}
                  className={retryState.status === 'error' ? 'notice' : 'muted'}>
                  {retryState.message}
                </small>}
              </li>)}
            </ul>
            : <p className="muted">No deliveries for this endpoint yet.</p>}
        </div>
      </article>)}
    </div>}

    {!unavailable && <div className="webhook-attempts-block">
      <div className="panel-heading"><div><p className="eyebrow">Audit</p><h3>Recent delivery attempts</h3></div><span className="muted">Newest first</span></div>
      {historyDeferred
        ? <p className="muted">Delivery attempts are loaded on demand. <a className="text-link" href="/integrations?section=developers#group-developers">Load webhook history</a></p>
        : attempts.length ? <ul className="webhook-attempts">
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

    <IntegrationsDialog open={modal?.kind === 'test'} onClose={closeModal} title="Send a test delivery"
      intro={modal ? <p>This sends one <code>webhook.test</code> event to <strong>{modal.endpoint.label}</strong> (<code>{modal.endpoint.url}</code>) with the same headers and signature as a real delivery. It is never retried automatically. It does not touch bookings or client email.</p> : undefined}>
      {modal && <form onSubmit={submitTest} className="stack">
        <input type="hidden" name="endpoint" value={modal.endpoint.id} />
        {modalTried && testState.endpointId === modal.endpoint.id && testState.message && <p
          role={testState.status === 'error' ? 'alert' : 'status'}
          className={testState.status === 'success' ? 'security-notice' : 'notice'}>
          {testState.message}
        </p>}
        <div className="ix-dialog-actions">
          <button className="button" disabled={testing}>{testing ? 'Sending test…' : 'Send test delivery'}</button>
          <button type="button" className="button secondary" onClick={closeModal} disabled={testing}>Close</button>
        </div>
      </form>}
    </IntegrationsDialog>

    <IntegrationsDialog open={modal?.kind === 'rotate'} onClose={closeModal} title="Rotate signing secret"
      intro={modal ? <p>Rotating replaces the signing secret for <strong>{modal.endpoint.label}</strong>. The next attempt, including a retry of a delivery already queued, is signed with the new secret. Update the receiver first; the old secret stops working at once.</p> : undefined}>
      {modal && <form onSubmit={submitRotate} className="stack">
        <input type="hidden" name="endpoint" value={modal.endpoint.id} />
        {modalTried && rotateState.endpointId === modal.endpoint.id && rotateState.status === 'error' && rotateState.message && <p className="notice" role="alert">{rotateState.message}</p>}
        {modalTried && rotateState.endpointId === modal.endpoint.id && rotateState.secret &&
          <SecretReveal value={rotateState.secret} kind="webhook" heading="New signing secret" message={rotateState.message} />}
        <div className="ix-dialog-actions">
          <button className="button" disabled={rotating}>{rotating ? 'Rotating…' : modalTried && rotateState.secret ? 'Rotate again' : 'Rotate signing secret'}</button>
          <button type="button" className="button secondary" onClick={closeModal} disabled={rotating}>{modalTried && rotateState.secret ? 'Done' : 'Cancel'}</button>
        </div>
      </form>}
    </IntegrationsDialog>

    <IntegrationsDialog open={modal?.kind === 'delete'} onClose={closeModal} title="Delete this webhook endpoint?"
      intro={modal ? <p><strong>{modal.endpoint.label}</strong> stops receiving new events. Past deliveries and attempts stay for audit. This cannot be undone.</p> : undefined}>
      {modal && <form action={deleteWebhookEndpoint} className="stack">
        <input type="hidden" name="endpoint" value={modal.endpoint.id} />
        <div className="ix-dialog-actions">
          <button className="button">Delete endpoint</button>
          <button type="button" className="button secondary" onClick={closeModal}>Cancel</button>
        </div>
      </form>}
    </IntegrationsDialog>
  </section>;
}
