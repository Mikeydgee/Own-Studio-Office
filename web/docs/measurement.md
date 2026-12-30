# Privacy-safe web measurement

First-party measurement for the public pages only. No third-party script, no new
dependency, no cookies and no personal data.

## What is collected

Events are stored in `public.studio_web_events` by the service-only RPC
`studio_web_event_record` (PostgreSQL migration `20261230176000_web_measurement.sql`):

| Column | Allowed values |
| --- | --- |
| `event` | `page_view`, `booking_form_start`, `booking_request_success`, `booking_request_error`, `booking_linkage_failed`, `web_vital_lcp`, `web_vital_cls`, `web_vital_inp` |
| `route_class` | `book`, `answers`, `privacy`, `sign_in`, `home`, `other` |
| `duration_ms` | integer 0–600000, only for LCP/INP millisecond values (null otherwise) |
| `value_bucket` | `good`, `ok`, `poor` |
| `device_class` | `phone`, `tablet`, `desktop`, `unknown` |
| `created_at` | server time |

Never stored or accepted: raw path or URL, query string, referrer, capability token,
email, name, phone, IP address, user agent, cookie or session id. Extra keys in a
beacon body are ignored; invalid values are rejected with `400`.

## Event contract

- `web/app/web-measure.tsx` is mounted only on `/book` (`app/book/layout.tsx`), `/answers`
  and `/privacy`. It sends one `page_view` on mount, then bucketed LCP, CLS and INP on
  page hide/visibility hidden.
- `booking_form_start` fires once from the booking form on first input.
- The `/book` server action records `booking_request_success`, `booking_request_error`
  and `booking_linkage_failed` (booking saved but the Growth lead link failed) with
  `route_class = book`; no personal data is included.
- Beacons post to `POST /api/events` (same-origin only, JSON body ≤2048 bytes, hashed-IP
  throttle `webEvent` = 120 events / 10 minutes). Responses are `204` on success, `400`
  invalid, `403` cross-origin, `413` too large, `429` throttled, `503` storage
  unavailable.
- `studio_web_measurement_summary(p_days)` returns fixed aggregate counts and vital
  bucket totals to an owner with a live AAL2 session; staff and other roles get
  `owner_required`. Owner UI: Integrations → Records → Public web measurement.

## Metric definitions

- **Page views**: count of `page_view` events in the window.
- **Booking form starts**: count of `booking_form_start` events.
- **Booking requests received**: count of `booking_request_success` (a booking row was
  saved).
- **Request errors**: count of `booking_request_error` (rejected or failed booking
  request, e.g. taken slot, invalid detail, save failure, throttled).
- **Conversion**: `booking_request_success ÷ page_view` for the window, shown only when
  there is at least one page view.
- **Web Vitals** (field data, bucketed in the browser):
  - LCP: good ≤ 2500 ms, ok ≤ 4000 ms, poor > 4000 ms; p75 from `duration_ms`.
  - INP: good ≤ 200 ms, ok ≤ 500 ms, poor > 500 ms; p75 from `duration_ms`.
  - CLS: good ≤ 0.1, ok ≤ 0.25, poor > 0.25; bucket counts only (no millisecond value).

These are aggregate, first-party figures. They do not replace hosted Vercel/Supabase
timing or uptime monitoring; add those with the owner for end-to-end TTFB and alerting.

## Consent, opt-out and retention

- Measurement is aggregate and carries no personal data, so it is not linked to a
  visitor or used for advertising. The public pages carry a plain privacy notice
  (`/privacy`) describing it.
- The browser respects Do Not Track and Global Privacy Control: when either is on, the
  client beacon and form-start event send nothing.
- Retention: 180 days. `studio_web_event_record` deletes rows older than 180 days on
  insert; the `created_at` index keeps the prune bounded.
- Private routes never mount the beacon and the API rejects any route class outside
  the allowlist, so token paths cannot enter the table.

## Related budgets

Performance budgets and route targets live in the audit's performance lane report and
the operations runbooks (`docs/runbooks/performance-and-alerting.md` when published):
public page TTFB p95 ≤ 500 ms warm, compressed public payload ≤ 200 KB per page, LCP p75
≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, cron p95 ≤ 45 s. The owner panel and
`/api/health` are the first alert inputs.
