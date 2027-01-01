# Performance budgets, measurement and alerting runbook

How fast the Desk should be, how that is measured without collecting personal
data, and what alerts the owner must switch on.

## Budgets

Measure under matched conditions (same region, warm deployment, mid-range
mobile on 4G for browser timings).

| Surface | Budget | How it is checked |
| --- | --- | --- |
| Public `/sign-in`, `/book` document TTFB | p75 ≤ 300 ms, p95 ≤ 500 ms warm | Hosted timing or uptime monitor (owner). |
| Public page compressed payload (HTML + JS + CSS) | ≤ 200 KB per public page | Enforced automatically by `npm run postbuild` (`web/scripts/check-bundle-budget.mjs`): public routes ≤ 200 KB and signed-in routes ≤ 400 KB gzip-9 from the built client manifests; also `npm run budget:check`. |
| Public Core Web Vitals (mid mobile, 4G) | LCP p75 ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 | First-party web events (below). |
| Owner/staff page TTFB | p75 ≤ 1.0 s, p95 ≤ 2.0 s; ≤ 2 serial database waves before useful content | Hosted timing (owner); source reviewed locally. |
| `/book` availability with calendar | p95 TTFB ≤ 500 ms warm; calendar timeout ≤ 2 s | Source: calendar read bounded to 2 s; diary, closures and calendar reads overlap and the form streams in. |
| `/api/cron` | p95 ≤ 45 s, failure rate < 1% | Worker run durations recorded per job in `studio_runs`; deadline stops new claims before 45 s. |

### `/book` phase timing

`/book` records Server-Timing format spans (`request`, `closures`, `diary`,
`calendar`, `dependencies`, `availability`) and writes one line to the function
log per render:

`[server-timing] /book request;dur=…, closures;dur=…, diary;dur=…, calendar;dur=…, dependencies;dur=…, availability;dur=…`

The App Router does not let a Server Component set response headers, so the
browser Network panel will not show a `Server-Timing` header for `/book`. Use
the function log line or hosted TTFB to check the budget. Route handlers (for
example future JSON endpoints) can send the same value as a `Server-Timing`
header with `serverTimingHeader()` from `web/lib/server-timing.ts`. The public
bundle budget script now also covers the token routes `client/[token]`,
`booking/[token]` and `sourcing/share/[token]` (nine routes in total).

## What is measured (no personal data)

- `/book`, `/answers` and `/privacy` load a small first-party beacon
  (`web/app/web-measure.tsx`) that sends `page_view` and bucketed
  `web_vital_lcp`, `web_vital_cls`, `web_vital_inp` events to `/api/events`.
- `createBooking` records `booking_request_success` or `booking_request_error`
  server-side. The form sends `booking_form_start` once on first input.
- The beacon accepts only allowlisted event names and route classes (`book`,
  `answers`, `privacy`, `sign_in`, `home`, `other`). It rejects other origins
  and oversized bodies. It never stores the raw path, query string, referrer,
  cookie, IP, email or capability token. IP addresses are used only as a
  salted hash for a 600-second rate limit and are not stored with the event.
- Events are kept 180 days (see `retention.md`).
- Private and token routes (`/client/*`, `/booking/*`, `/sourcing/share/*`,
  `/accounts`, `/sign-in`) are not instrumented and send no beacon.
- Owner view: **Integrations → Web measurement** shows 7-day and 28-day funnel
  counts and LCP/CLS/INP bucket summaries from the owner-only aggregate RPC.
  If the read fails it shows “Unavailable”, never zero. See
  `web/docs/measurement.md` for definitions.

## Alerts the owner must enable

1. **Uptime monitor** on `https://<desk-domain>/api/health` every 1–5 minutes.
   The endpoint returns `200` when healthy and `503` when the worker is
   failing, unavailable, stuck over two minutes or overdue by more than 25
   minutes. Send alerts to the owner by email and phone/SMS if available.
   Record the monitor provider and test-alert date in `incident-response.md`.
2. **Vercel deployment failure notifications** to the owner.
3. **Supabase** database/backup/Auth rate-limit notices to the owner.
4. **Resend** bounce and failure notices; suppressed addresses already appear
   in **Integrations**.
5. In-app owner alert bar: three failed worker runs raise one owner alert; the
   owner clears it after review.

## Owner checks (cannot be done from this repository)

- Confirm the Vercel plan permits commercial use, and that the function region
  matches the Supabase region.
- Confirm the pg_cron schedule calls `/api/cron` every 12 minutes (and
  `/api/digest` at 07:00 and 08:00 UTC), or run an external scheduler.
- Record the uptime monitor test alert and the first measured baseline here.

| Date | Check | Result |
| --- | --- | --- |
| 2026-12-30 | Local: typecheck, migration replay and full tests | Passed on the merged preview branch (see the full-site audit report for the exact run). |
| — | Hosted baseline: TTFB, built payload, Core Web Vitals, cron duration, uptime monitor test | **Not measured yet — owner action.** |
