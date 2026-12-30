'use client';

import { useState, type FormEvent } from 'react';
import { formatBookingDate } from '../../lib/booking';
import {
  API_SCOPES, API_SCOPE_NAMES, API_VERSION, apiStatusLabel, apiStatusTone,
  type ApiActivityRow, type ApiTokenRow, type ApiScope
} from '../../lib/api-tokens';
import type { InboundEventRow } from '../../lib/inbound-events';
import { WEBHOOK_EVENT_NAMES, WEBHOOK_EVENTS } from '../../lib/webhook-events';
import {
  createApiToken, redeliverInboundDelivery, revokeApiToken,
  type ApiDeliveryState, type ApiTokenFormState
} from './api-token-actions';
import { IntegrationsDialog } from './modal';
import { SecretReveal } from './secret-reveal';
import { usePreservedFormAction } from './form-action';

const emptyState: ApiTokenFormState = {};
const emptyDeliveryState: ApiDeliveryState = {};

export function ApiTokenSettings({ tokens, activity, events, unavailable, historyDeferred = false, apiBaseUrl, card }: {
  tokens: ApiTokenRow[];
  activity: ApiActivityRow[];
  events: InboundEventRow[];
  unavailable: boolean;
  historyDeferred?: boolean;
  apiBaseUrl: string | null;
  card?: import('../../lib/integrations-view').IntegrationCard;
}) {
  const createForm = usePreservedFormAction(createApiToken, emptyState);
  const redeliverForm = usePreservedFormAction(redeliverInboundDelivery, emptyDeliveryState);
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiTokenRow | null>(null);
  const state = createForm.state;
  const creating = createForm.pending;
  const redeliverState = redeliverForm.state;
  const redelivering = redeliverForm.pending;
  const submitCreate = (event: FormEvent<HTMLFormElement>) => { setCreated(true); createForm.submit(event); };
  const base = apiBaseUrl ?? 'https://<desk-domain>';
  const now = Date.now();

  return <section className="panel integration api-token-panel ix-doc-card" id="card-api" aria-labelledby="api-title">
    <header className="webhook-heading">
      <div>
        <p className="eyebrow">Booking API</p>
        <h2 id="api-title">Let another tool discover, read and change bookings.</h2>
        <p>Owner-issued bearer tokens call the versioned booking API. Every token has explicit scopes, updates its last-used time and can be revoked immediately. A key with <code>events:write</code> can push typed events that fan out to subscribed webhooks; a key with <code>events:read</code> can read them back with their deliveries, and a key with <code>deliveries:redeliver</code> can queue another attempt.</p>
      </div>
      <span className="status" data-status={unavailable ? 'failed' : tokens.length ? 'done' : 'queued'}>
        {unavailable ? 'Unavailable' : tokens.length ? `${tokens.length} token${tokens.length === 1 ? '' : 's'}` : 'No tokens'}
      </span>
    </header>

    <p className="ix-next"><strong>Next step:</strong> {card?.nextStep ?? (unavailable ? 'Apply migration 20261212600000_delivery_redeliver.sql and refresh.' : tokens.length ? 'Copy a route from the docs and check recent API activity below.' : 'Create a token with only the scopes the tool needs.')}</p>
    {unavailable && <p className="notice" role="alert">The booking API is unavailable. Apply the booking API migrations through <code>20261212600000_delivery_redeliver.sql</code> and refresh.</p>}
    {!unavailable && card && card.links.length > 0 && <p className="ix-links">{card.links.map((link) => <a key={link.href} className="text-link" href={link.href}>{link.label}</a>)}</p>}
    {!apiBaseUrl && <p className="notice notice--quiet" role="status">No public Desk base URL is set. The API still works on the current host. Set <code>STUDIO_DESK_URL</code> to show copyable examples.</p>}

    <details className="integration-settings api-docs">
      <summary>API version, routes, scopes and errors</summary>
      <p><strong>{API_VERSION}</strong> is the URL version. Send the token as <code>Authorization: Bearer studio_…</code>. Tokens expire after 90 days and stop working as soon as they are revoked.</p>
      <h3>Scopes</h3>
      <div className="api-scope-list">{API_SCOPE_NAMES.map((scope) => <div key={scope}>
        <code>{scope}</code><span>{API_SCOPES[scope].detail}</span>
      </div>)}</div>
      <h3>Routes</h3>
      <div className="api-route-table">
        <div><code>GET /api/v1/health</code><span>Check that a token is live. Any valid token; no extra scope.</span></div>
        <div><code>GET /api/v1/bookings</code><span>Upcoming pending and confirmed bookings. Scope <code>bookings:read</code>.</span></div>
        <div><code>GET /api/v1/bookings/&#123;id&#125;</code><span>One booking. Scope <code>bookings:read</code>.</span></div>
        <div><code>GET /api/v1/reconcile/bookings</code><span>A paginated booking list with filters. Scope <code>bookings:reconcile</code>.</span></div>
        <div><code>GET /api/v1/reconcile/bookings/&#123;id&#125;</code><span>One current booking for reconciliation. Scope <code>bookings:reconcile</code>.</span></div>
        <div><code>GET /api/v1/webhooks/deliveries</code><span>Your recent webhook deliveries. Scope <code>webhooks:read</code>.</span></div>
        <div><code>GET /api/v1/webhooks/deliveries/&#123;id&#125;</code><span>One webhook delivery. Scope <code>webhooks:read</code>.</span></div>
        <div><code>POST /api/v1/bookings</code><span>Create a confirmed booking. Scope <code>bookings:create</code>.</span></div>
        <div><code>POST /api/v1/bookings/&#123;id&#125;/cancel</code><span>Cancel a booking. Scope <code>bookings:cancel</code>.</span></div>
        <div><code>POST /api/v1/bookings/&#123;id&#125;/reschedule</code><span>Request an offered new time. Scope <code>bookings:reschedule</code>.</span></div>
        <div><code>GET /api/v1/services</code><span>The bookable services. Scope <code>services:read</code>.</span></div>
        <div><code>GET /api/v1/availability</code><span>Open slots for one service and date range. Scope <code>availability:read</code>.</span></div>
        <div><code>POST /api/v1/events</code><span>Store a typed event and fan it out to subscribed webhooks. Scope <code>events:write</code>.</span></div>
        <div><code>GET /api/v1/events</code><span>A page of received events with filters. Scope <code>events:read</code>.</span></div>
        <div><code>GET /api/v1/events/&#123;id&#125;</code><span>One event and its delivery outcomes. Scope <code>events:read</code>.</span></div>
        <div><code>POST /api/v1/events/&#123;id&#125;/deliveries/&#123;deliveryId&#125;/redeliver</code><span>Queue one more attempt for one delivery. Scope <code>deliveries:redeliver</code>.</span></div>
      </div>
      <h3>Send an inbound event</h3>
      <p>Scope <code>events:write</code>. The Desk stores the type, payload, source key and received time, then queues one delivery for every active endpoint subscribed to <strong>Inbound event</strong> (<code>integration.event</code>). The worker signs, retries and records those deliveries exactly like booking events.</p>
      <pre className="webhook-example">{`curl -X POST -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"type":"order.created","payload":{"order_id":"A-1001","total":249}}' \\\n  "${base}/api/v1/events"`}</pre>
      <p><code>type</code> is a lowercase slug of letters, digits, dots, dashes or underscores, up to 80 characters. <code>payload</code> is a JSON object. The response is <code>202</code> with the event id, type, received time and the number of queued deliveries. A malformed body returns <code>400 invalid_json</code> or <code>400 invalid_input</code> with a field. Every request updates last-used and appears in the activity list.</p>
      <p>Send an optional <code>Idempotency-Key</code> header, for example <code>Idempotency-Key: order-A-1001</code>. A replay with the same key, body and route returns the original <code>202</code> body with the same event id and <code>idempotency-replayed: true</code>. It creates no event and no deliveries. A key reused with a different body returns <code>409 idempotency_conflict</code> with <code>field: "idempotency-key"</code> and writes nothing. Keys belong to the token owner, last 24 hours and appear in the activity list.</p>
      <h3>Read received events</h3>
      <p>Scope <code>events:read</code>. List the events this token's owner received from the API, newest first, or read one event with the outcome of each webhook delivery. Responses never include the source token, its hint or another owner's rows.</p>
      <pre className="webhook-example">{`curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/events?limit=20&type=order.created&since=2026-12-12T00:00:00.000Z"

curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/events/event-uuid"`}</pre>
      <p><code>limit</code> is 1 to 50 and defaults to 20. <code>type</code> is the exact sender type. <code>since</code> and <code>until</code> are inclusive ISO 8601 timestamps. <code>cursor</code> is the opaque <code>pagination.next_cursor</code> value from the previous page; keep the same filters for the walk and stop when it is <code>null</code>. <code>has_more</code> tells you whether another page remains. Invalid <code>limit</code>, <code>cursor</code>, <code>type</code>, <code>since</code> or <code>until</code> returns <code>400 invalid_input</code> with the field name. The list returns the event id, type, payload, received time, source key name and delivery counts. The single read returns the same facts plus one row per delivery: endpoint id and label, status, attempts, last HTTP status, last error, timestamps and the full attempt history. An unknown or foreign id returns <code>404 not_found</code>. A bad query returns <code>400 invalid_input</code> with a <code>field</code>. Every read updates last-used and appears in the activity list.</p>
      <pre className="webhook-example">{`{
  "version": "v1",
  "data": [ { "id": "event-uuid", "type": "order.created",
    "received_at": "2026-12-12T11:31:20.000Z", "source": { "name": "Events tool" },
    "deliveries": { "total": 1, "delivered": 1, "failed": 0 } } ],
  "pagination": { "limit": 20, "has_more": false, "next_cursor": null },
  "filters": { "type": "order.created", "since": null, "until": null }
}`}</pre>
      <h3>Redeliver a webhook delivery</h3>
      <p>Scope <code>deliveries:redeliver</code>. Queue one more attempt for exactly one delivery from an event you own. The body and signed timestamp stay the same, so the receiver sees the same event. The signature is recomputed with the endpoint's current secret; read the webhook section for the rotation rule. The worker records the next attempt; earlier attempts stay. A wrong event and delivery pair returns <code>400 invalid_input</code> with <code>field: "delivery"</code>. A missing or foreign id returns <code>404 not_found</code>. A delivery with all eight attempts used returns <code>409 attempt_limit</code>, a sending delivery returns <code>409 delivery_busy</code>, and an inactive endpoint returns <code>409 delivery_inactive</code>.</p>
      <pre className="webhook-example">{`curl -X POST -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/events/event-uuid/deliveries/delivery-uuid/redeliver"`}</pre>
      <p>The response is <code>202</code> with the delivery id, event id, status <code>queued</code>, attempts, attempt_limit and next_attempt_at. Open the event detail to see each attempt with its number, status, HTTP code, error and timestamps.</p>
      <h3>Check a token</h3>
      <pre className="webhook-example">{`curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\
  "${base}/api/v1/health"`}</pre>
      <p>The health route needs any valid token but no extra scope. It returns the token name, its scopes and the server time. A missing, unknown, revoked or expired token returns the same JSON 401 as the other routes.</p>
      <h3>List and read</h3>
      <pre className="webhook-example">{`curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\
  "${base}/api/v1/bookings"`}</pre>
      <h3>Reconcile after a webhook</h3>
      <p>Scope <code>bookings:reconcile</code>. Use this route when a webhook was missed or a tool needs the current booking truth. It returns only the same safe booking fields as the other reads and only the token owner's bookings. Client email, phone, notes, payment data and internal owner columns are never returned.</p>
      <pre className="webhook-example">{`curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\
  "${base}/api/v1/reconcile/bookings?limit=25&status=confirmed&updated_since=2026-12-12T10:00:00.000Z"

curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\
  "${base}/api/v1/reconcile/bookings/booking-uuid"`}</pre>
      <p><code>limit</code> is 1 to 50 and defaults to 25. <code>from</code> and <code>to</code> are inclusive ISO 8601 UTC timestamps for the booking start time. <code>status</code> accepts <code>pending</code>, <code>confirmed</code> or <code>cancelled</code> and can repeat or use commas. <code>updated_since</code> is an inclusive ISO 8601 UTC timestamp for the last real booking change. Ordering is always oldest change first, then id.</p>
      <p>The first response includes <code>pagination.snapshot</code> and a <code>pagination.next_cursor</code>. Pass <code>next_cursor</code> as <code>cursor</code> to get the next page. Keep the same filters for the whole walk. The snapshot is fixed by the first page, so a booking changed during the walk cannot appear twice. Continue until <code>next_cursor</code> is <code>null</code>. A full walk returns every matching booking once and no row from another owner. <code>has_more</code> tells you whether another page exists. An invalid cursor or filter returns <code>400 invalid_input</code> with a <code>field</code>.</p>
      <pre className="webhook-example">{`{
  "version": "v1",
  "data": [ { "id": "booking-uuid", "status": "confirmed", "updated_at": "2026-12-12T10:00:00.000Z" } ],
  "pagination": {
    "limit": 25,
    "has_more": true,
    "next_cursor": "eyJ2IjoxLCJ1IjoiMjAyNi0xMi0xMlQxMDowMDowMC4wMDBaIiwiaSI6ImJvb2tpbmctdXVpZCIsInMiOiIyMDI2LTEyLTEyVDExOjAwOjAwLjAwMFoifQ",
    "snapshot": "2026-12-12T11:00:00.000Z"
  }
}`}</pre>
      <p>The single read returns <code>404 not_found</code> for an unknown id or a booking owned by another owner. Both reconciliation routes record activity and return the same rate-limit headers as every other versioned call.</p>
      <h3>Webhook delivery status</h3>
      <p>Scope <code>webhooks:read</code>. Use this route to recover a missed or failed event. Each row carries the stable delivery id, the originating event id, the event name, endpoint label, status, attempts, last response code, last error and timestamps. A replay has its own delivery id, the same event id and body, and <code>replay_of</code> points at the failed delivery. Use the event id inside the signed payload to de-duplicate an intentional replay.</p>
      <pre className="webhook-example">{`curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/webhooks/deliveries?limit=20&status=failed"

curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/webhooks/deliveries/delivery-uuid"`}</pre>
      <p><code>limit</code> is 1 to 50 and defaults to 25. <code>status</code> accepts <code>queued</code>, <code>sending</code>, <code>delivered</code>, <code>failed</code> or <code>skipped</code>. <code>endpoint</code> is an optional endpoint UUID. The response never includes the endpoint URL, signing secret, raw request body or owner columns. A delivery from another owner returns <code>404 not_found</code>.</p>
      <h3>Create</h3>
      <pre className="webhook-example">{`{
  "name": "Ada Lovelace",
  "email": "ada@example.com",
  "phone": "07000 000000",
  "kind": "consultation",
  "starts_at": "2026-12-18T14:00:00.000Z",
  "notes": "First floor sitting room."
}`}</pre>
      <p><code>starts_at</code> must be an offered weekday 10:00 or 14:00 London slot in the next 14 days. The API creates a confirmed booking, runs the same calendar step as the staff action and lets the booking webhook fire. It does not queue a client email.</p>
      <h3>Retries and rate limits</h3>
      <p>Create, reschedule, cancel and inbound event accept an optional <code>Idempotency-Key</code> header. Send the same key with the same body and route to replay the original status and body with <code>idempotency-replayed: true</code>. The replay does not create a second booking, reschedule, cancellation, event, delivery or webhook effect. Keys belong to the token owner and last 24 hours, so another owner can never dedupe or observe the record. A key reused with a different body or route returns <code>409 idempotency_conflict</code> with <code>field: "idempotency-key"</code> and never echoes the first payload. A key still being processed returns <code>409 idempotency_in_progress</code>. A missing or expired key runs normally. Use a new key for a new request.</p>
      <pre className="webhook-example">{`curl -X POST -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: create-2026-12-12-001" \\\n  -d '{"name":"Ada Lovelace","email":"ada@example.com","kind":"consultation","starts_at":"2026-12-18T14:00:00.000Z"}' \\\n  "${base}/api/v1/bookings"`}</pre>
      <p>Every response carries <code>x-ratelimit-limit</code>, <code>x-ratelimit-remaining</code> and <code>x-ratelimit-reset</code>. Authenticated calls also carry <code>x-ip-ratelimit-limit</code>, <code>x-ip-ratelimit-remaining</code> and <code>x-ip-ratelimit-reset</code>. The reset value is seconds until the one-minute window frees a slot. A refused request has <code>remaining: 0</code> and a truthful <code>retry-after</code>.</p>
      <h3>Request a reschedule</h3>
      <pre className="webhook-example">{`curl -X POST -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"starts_at":"2026-12-18T10:00:00.000Z"}' \\\n  "${base}/api/v1/bookings/booking-uuid/reschedule"`}</pre>
      <p>Scope <code>bookings:reschedule</code>. The route uses the same client reschedule RPC as the self-service link, so the notice window, offered slots, same-slot rule and pending-request rule are identical. <code>starts_at</code> must be a different offered weekday 10:00 or 14:00 London slot in the next 14 days. The booking is not moved until the studio accepts the request. The response returns the safe booking fields plus <code>reschedule.status</code> and <code>reschedule.requested_starts_at</code>. It does not queue a client email.</p>
      <h3>Cancel</h3>
      <pre className="webhook-example">{`curl -X POST -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/bookings/booking-uuid/cancel"`}</pre>
      <p>Scope <code>bookings:cancel</code>. The route uses the same cancellation helper as the staff action. It removes the calendar event when connected, closes an open reschedule request and emits <code>booking.cancelled</code>. It does not queue a client email.</p>
      <h3>Discover services and availability</h3>
      <pre className="webhook-example">{`curl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/services"\n\ncurl -H "Authorization: Bearer $STUDIO_API_TOKEN" \\\n  "${base}/api/v1/availability?service=consultation&from=2026-12-14&to=2026-12-18"`}</pre>
      <p><code>service</code> is <code>consultation</code> or <code>site_visit</code>. <code>from</code> and <code>to</code> are London dates in <code>YYYY-MM-DD</code> format and the range is at most 31 days. The route reuses the public <code>/book</code> availability check, so the diary and Google Calendar are read once. <code>calendar</code> is <code>checked</code>, <code>not_configured</code> or <code>not_checked</code>. A calendar failure returns <code>503 calendar_unavailable</code> instead of claiming a slot is free.</p>
      <pre className="webhook-example">{`{
  "version": "v1",
  "service": { "kind": "consultation", "name": "Consultation", "duration_minutes": 60, "timezone": "Europe/London", "location": "Own. Interior Design" },
  "range": { "from": "2026-12-14", "to": "2026-12-18", "timezone": "Europe/London" },
  "calendar": "not_configured",
  "count": 1,
  "data": [{ "starts_at": "2026-12-14T10:00:00.000Z", "ends_at": "2026-12-14T11:00:00.000Z", "label": "Mon 14 Dec, 10:00", "service": "Consultation" }]
}`}</pre>
      <h3>Response</h3>
      <pre className="webhook-example">{`{
  "version": "v1",
  "data": {
    "id": "booking-uuid",
    "status": "confirmed",
    "service": "Consultation",
    "starts_at": "2026-12-18T14:00:00.000Z",
    "ends_at": "2026-12-18T15:00:00.000Z",
    "timezone": "Europe/London",
    "location": "Own. Interior Design",
    "join_details": null,
    "staff_name": null,
    "calendar_event_id": null,
    "cancelled_via": null,
    "updated_at": "2026-12-12T10:00:00.000Z"
  },
  "calendar": "created",
  "mail": "not_queued"
}`}</pre>
      <p>The response carries the same safe booking fields as the calendar export. It never returns client email, phone, notes or payment data. Discovery responses contain only service facts and slot times, with the same no-store policy.</p>
      <h3>Webhook events</h3>
      <p>Each enabled endpoint receives only the events selected for it. The same versioned envelope, safe booking fields and signature apply to every event.</p>
      <div className="api-route-table">{WEBHOOK_EVENT_NAMES.map((event) => <div key={event}>
        <code>{event}</code><span>{WEBHOOK_EVENTS[event].detail}</span>
      </div>)}</div>
      <p>Reschedule events add a <code>reschedule</code> object with <code>status</code>, <code>requested_starts_at</code>, <code>previous_starts_at</code> and <code>request_id</code>. Client email, phone, notes and payment data are never included. Use the signature secret shown when the endpoint was created or rotated.</p>
      <h3>Errors</h3>
      <div className="api-route-table">
        <div><code>400 invalid_input</code><span>Body or field is invalid. The response includes <code>field</code>.</span></div>
        <div><code>401 missing_token / invalid_token</code><span>No token, or the token is wrong, revoked or expired.</span></div>
        <div><code>403 insufficient_scope</code><span>The token does not have the scope for this route.</span></div>
        <div><code>404 not_found</code><span>No booking has that id.</span></div>
        <div><code>409 slot_taken / already_cancelled</code><span>The requested time is taken, or the booking is already cancelled.</span></div>
        <div><code>409 attempt_limit / delivery_busy / delivery_inactive</code><span>The delivery has no attempts left, is sending, or its endpoint is inactive.</span></div>
        <div><code>409 reschedule_exists / same_slot / cancelled</code><span>The booking already has a pending request, the time is unchanged, or the booking is cancelled.</span></div>
        <div><code>400 invalid_slot</code><span>The requested reschedule time is not an offered slot.</span></div>
        <div><code>400 invalid_idempotency_key</code><span>The key is empty or longer than 255 visible characters.</span></div>
        <div><code>409 idempotency_conflict</code><span>The key was already used for a different body or route. Includes <code>field: "idempotency-key"</code>.</span></div>
        <div><code>409 idempotency_in_progress</code><span>The first request with this key is still running. Retry with the same key.</span></div>
        <div><code>413 body_too_large</code><span>The JSON body is over 16 KiB.</span></div>
        <div><code>429 rate_limited</code><span>Too many requests. Check the rate-limit headers, then retry.</span></div>
        <div><code>503 calendar_unavailable</code><span>The studio calendar could not be checked. No slot is claimed as free.</span></div>
        <div><code>500 / 503</code><span>The API or database could not complete the request.</span></div>
      </div>
      <p>Limits are 120 requests per minute per token and 30 per minute per address for missing or invalid tokens. The address window is also checked before an authenticated token is resolved. The response headers show both windows when both apply. Every request is recorded below with its token, route, status and time, including replays.</p>
    </details>

    {!unavailable && <div className="ix-card-actions">
      <button type="button" className="button" onClick={() => { setCreated(false); setCreateOpen(true); }} aria-haspopup="dialog">Create token</button>
    </div>}
    {!unavailable && <IntegrationsDialog open={createOpen} onClose={() => { if (!creating) { setCreateOpen(false); setCreated(false); } }} title="Create an API token" wide
      intro={<p>Choose only the scopes the other tool needs. The token expires after 90 days and is shown once after creation.</p>}>
      <form onSubmit={submitCreate} className="stack api-token-create">
        <label>Token name<input name="name" maxLength={80} required placeholder="Scheduling tool" autoComplete="off" /></label>
        <fieldset>
          <legend>Scopes</legend>
          <div className="webhook-checks">
            {API_SCOPE_NAMES.map((scope: ApiScope) => <label className="checkbox" key={scope}>
              <input type="checkbox" name="scopes" value={scope} defaultChecked />
              <span><strong>{API_SCOPES[scope].label}</strong><small>{API_SCOPES[scope].detail} <code>{scope}</code></small></span>
            </label>)}
          </div>
        </fieldset>
        {state.message && <p role={state.status === 'error' ? 'alert' : 'status'} className={state.status === 'error' ? 'notice' : 'muted'}>
          {state.message}
        </p>}
        {created && state.token && <SecretReveal value={state.token} kind="token" heading="New API token" />}
        <div className="ix-dialog-actions">
          <button className="button" disabled={creating}>{creating ? 'Creating token…' : 'Create token'}</button>
          <button type="button" className="button secondary" onClick={() => { setCreateOpen(false); setCreated(false); }} disabled={creating}>{state.token ? 'Done' : 'Cancel'}</button>
        </div>
      </form>
    </IntegrationsDialog>}

    {!unavailable && tokens.length === 0 && <p className="empty">No API tokens yet. Create one above. The API sends nothing until you do.</p>}
    {!unavailable && tokens.length > 0 && <div className="api-token-list">
      {tokens.map((token) => {
        const expired = Date.parse(token.expires_at) <= now;
        const revoked = Boolean(token.revoked_at);
        return <article className="api-token-row" key={token.id}>
          <header>
            <div><strong>{token.name}</strong><small>Created {formatBookingDate(token.created_at)}</small></div>
            <span className="status" data-status={revoked || expired ? 'failed' : 'done'}>
              {revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}
            </span>
          </header>
          <p className="api-token-scopes">{token.scopes.map((scope) => <span key={scope}>{API_SCOPES[scope as ApiScope]?.label ?? scope}</span>)}</p>
          <p className="muted api-token-meta">
            Last used {token.last_used_at ? formatBookingDate(token.last_used_at) : 'never'} · Expires {formatBookingDate(token.expires_at)}
            {revoked && token.revoked_at ? ` · Revoked ${formatBookingDate(token.revoked_at)}` : ''}
          </p>
          {!revoked && <button type="button" className="button secondary" onClick={() => setRevokeTarget(token)} aria-haspopup="dialog">Revoke token…</button>}
        </article>;
      })}
    </div>}

    {!unavailable && <div className="webhook-attempts-block">
      <div className="panel-heading"><div><p className="eyebrow">Audit</p><h3>Recent API activity</h3></div><span className="muted">Newest first</span></div>
      {historyDeferred
        ? <p className="muted">API activity is loaded on demand. <a className="text-link" href="/integrations?section=developers#group-developers">Load API history</a></p>
        : activity.length ? <ul className="api-activity-list">
        {activity.map((row) => <li key={row.id}>
          <div>
            <strong>{row.method} {row.route}</strong>
            <small>{row.token_name ?? `Unknown token${row.token_hint ? ` · ${row.token_hint}…` : ''}`}</small>
          </div>
          <span className="status" data-status={apiStatusTone(row.status)}>{apiStatusLabel(row.status)}</span>
          <time dateTime={row.created_at}>{formatBookingDate(row.created_at)}</time>
        </li>)}
            </ul> : <p className="muted">No API requests yet.</p>}
    </div>}

    {!unavailable && <div className="webhook-attempts-block">
      <div className="panel-heading"><div><p className="eyebrow">Inbound</p><h3>Received events</h3></div><span className="muted">Newest first</span></div>
      {historyDeferred
        ? <p className="muted">Inbound events are loaded on demand. <a className="text-link" href="/integrations?section=developers#group-developers">Load API history</a></p>
        : events.length ? <ul className="api-event-list">
        {events.map((event) => <li key={event.event_id}>
          <div>
            <strong>{event.event_type}</strong>
            <small>{event.source_token_name ?? 'Unknown key'}{event.source_hint ? ` · ${event.source_hint}…` : ''}</small>
            <small className="muted">{formatBookingDate(event.received_at)}</small>
            <pre className="api-event-payload">{JSON.stringify(event.payload, null, 2).slice(0, 400)}</pre>
            {event.outcomes?.length ? <details className="api-event-outcomes">
              <summary>{event.outcomes.length} webhook {event.outcomes.length === 1 ? 'delivery' : 'deliveries'}</summary>
              <ul>{event.outcomes.map((outcome) => <li key={outcome.delivery_id}>
                <div>
                  <strong>{outcome.endpoint_label ?? 'Deleted endpoint'}</strong>
                  <small>{outcome.status} · {outcome.attempts} {outcome.attempts === 1 ? 'attempt' : 'attempts'}{outcome.last_status ? ` · HTTP ${outcome.last_status}` : ''}</small>
                  {outcome.last_error && <small className="muted">{outcome.last_error}</small>}
                  <small className="muted">{formatBookingDate(outcome.created_at)}</small>
                  {outcome.attempt_history?.length ? <details className="api-event-attempts">
                    <summary>{outcome.attempt_history.length} {outcome.attempt_history.length === 1 ? 'attempt' : 'attempts'}</summary>
                    <ul>{outcome.attempt_history.map((attempt) => <li key={attempt.attempt}>
                      <div>
                        <strong>Attempt {attempt.attempt}</strong>
                        <small>{attempt.status}{attempt.http_status ? ` · HTTP ${attempt.http_status}` : ''} · {formatBookingDate(attempt.started_at)}</small>
                        {attempt.error && <small className="muted">{attempt.error}</small>}
                      </div>
                    </li>)}</ul>
                  </details> : null}
                  <form onSubmit={redeliverForm.submit} className="api-event-redeliver">
                    <input type="hidden" name="event" value={event.event_id} />
                    <input type="hidden" name="delivery" value={outcome.delivery_id} />
                    <button className="button secondary" disabled={redelivering}>{redelivering ? 'Queuing…' : 'Redeliver'}</button>
                  </form>
                  {redeliverState.deliveryId === outcome.delivery_id && redeliverState.message
                    && <small role={redeliverState.status === 'error' ? 'alert' : 'status'} className={redeliverState.status === 'error' ? 'notice' : 'muted'}>
                      {redeliverState.message}
                    </small>}
                </div>
                <span className="status" data-status={outcome.status === 'delivered' ? 'done' : outcome.status === 'failed' ? 'failed' : 'queued'}>
                  {outcome.status === 'delivered' ? 'Delivered' : outcome.status === 'failed' ? 'Failed' : outcome.status}
                </span>
              </li>)}</ul>
            </details> : null}
          </div>
          <span className="status" data-status={event.failed ? 'failed' : event.deliveries === 0 ? 'queued'
            : event.delivered === event.deliveries ? 'done' : 'attention'}>
            {event.failed ? 'Failed' : event.deliveries === 0 ? 'No subscribers'
              : event.delivered === event.deliveries ? 'Delivered' : `${event.delivered}/${event.deliveries} delivered`}
          </span>
          <small className="muted">{event.deliveries} {event.deliveries === 1 ? 'delivery' : 'deliveries'}{event.failed ? ` · ${event.failed} failed` : ''}</small>
        </li>)}
      </ul> : <p className="muted">No events have been posted yet.</p>}
    </div>}

    <IntegrationsDialog open={Boolean(revokeTarget)} onClose={() => setRevokeTarget(null)} title="Revoke this API token?"
      intro={revokeTarget ? <p><strong>{revokeTarget.name}</strong> stops working immediately. Past API requests stay in the activity list. This cannot be undone.</p> : undefined}>
      {revokeTarget && <form action={revokeApiToken} className="stack">
        <input type="hidden" name="token" value={revokeTarget.id} />
        <div className="ix-dialog-actions">
          <button className="button">Revoke token</button>
          <button type="button" className="button secondary" onClick={() => setRevokeTarget(null)}>Cancel</button>
        </div>
      </form>}
    </IntegrationsDialog>
  </section>;
}
