# Lane re-audit — Growth and advertising

**Audit:** `2026-12-30-full-site` · **Re-audit date:** 30 December 2026
**Lane:** `portal-growth-advertising` · **Mode:** independent read-only source review plus quick focused tests.
**Target:** `preview/studio-desk-redesign` at `6b9ef9e5` (all six fix branches merged, runbooks committed).
**Prior report:** `../lanes/growth-advertising.md` (lane score 1/10). Contract: `../contract.md`.

## 1. Method and evidence run

- Read the contract and the prior growth lane report, then the current source for the booking action,
  booking form/page, source helper, public metadata helper, `/answers`, `/privacy`, robots/sitemap,
  `next.config.ts`, measurement client/route/helpers, migration `20261230176000_web_measurement.sql`,
  Integrations measurement panel, F27/F28 loaders, accepted-basis helper, F28 attribution engine,
  Growth rollout views, Growth page/view, and customer view link.
- Ran focused tests: `tests/public-metadata.test.ts`, `tests/web-measurement.test.ts`,
  `tests/booking-source.test.ts` — **20/20 pass**.
- Observed lead-run results on this tree: `npm run typecheck` pass, `npm run db:check` pass,
  `npm test` 991/991 pass, `npm run build` exit 0 (no build errors).
- Read (did not re-run) new PGlite/loader tests: `tests/web-measurement-db.test.ts`,
  `tests/rollout-fixes.test.ts` (F24/F28/F27/cron/approvals cases).
- Did not run: browser, hosted Supabase/Vercel, real booking/calendar/email, hosted analytics,
  Search Console or any live traffic. Those stay **blocked**, not passed.

## 2. Finding verification

| ID | Prior severity | Status | Evidence at `6b9ef9e5` |
| --- | --- | --- | --- |
| GA-07 / GRW-01 | P2 | **Fixed in code + tests** | Non-PII source parsed from hidden fields and referrer host (`web/lib/booking-source.ts:56-180`, `web/app/book/booking-form.tsx:40-45`, `web/app/book/page.tsx:90-93`); booking insert stores `source_channel/source_campaign/source_ref` (`web/app/book/actions.ts:79-89`); one idempotent `studio_enquiry_feed` row (`id = booking.id`, `WEB-XXXXXXXX`) and one `studio_opportunities` row upserted, then booking `enquiry_id/opportunity_id` updated (`actions.ts:95-117`, `lib/booking-source.ts:196-241`); linkage failure is counted (`booking_linkage_failed`) and never loses the booking. Columns and constraints in `web/supabase/migrations/20261230172000_rollout_fixes.sql:7-20`. Tests: `tests/booking-source.test.ts` (7 tests). |
| SP-03 booking throttle | P2 | **Fixed in code + tests** | Hashed IP + hashed email buckets run before any read/write/calendar call (`lib/booking-source.ts:16-23`, `actions.ts:34-41`); limits added in `lib/auth-throttle.ts` (`booking` 10/600 s, `bookingEmail` 5/600 s, `webEvent` 120/600 s); refusal creates no rows and calls no calendar. |
| GA-08 | P2 | **Fixed in code + tests** | F28 loader now reads non-void `studio_income` accepted-quote rows and `studio_proposal_basis`, separates net/VAT and flags unknown VAT (`web/app/growth/rollout-data.ts:176-209`, `lib/rollout/accepted-basis.ts`); no impossible `studio_quote_documents.status IN ('accepted','won')` filter remains; source health and `incomplete` flow to the view (`rollout-views.tsx:143-153`). Test `tests/rollout-fixes.test.ts:350` asserts 1 consultation, 1 acquired client, £1,000 net on £1,200 gross, `incomplete:false`. |
| GA-09 | P2 | **Fixed in code + tests; partial evidence** | F27 loader reads signed project, approved brief facts (quotes/awards/challenge/outcome), accepted proposal-basis services and rights-cleared derivatives; closes on `signoff_status === 'signed'`; withholds preview when source health is incomplete (`web/app/growth/rollout-data.ts:79-170`, `rollout-views.tsx:78-80`). Growth header links to `?view=content` / `?view=results` appear only when F27/F28 are visible (`app/growth/page.tsx:30-32,82-83`, `app/growth/view.tsx:1218-1219`). Test `tests/rollout-fixes.test.ts:402`. Residual: `beforeAfter: []`, `visualReview: {}`, `approvedLocations: []` remain empty (`rollout-data.ts:131-135`). |
| GA-10 / GRW-03 | P2 | **Fixed in code + tests** | `web/app/book/layout.tsx:8` uses `publicPageMetadata('book')` (title, description, canonical, robots index/follow, Open Graph, Twitter); `/book` shows visit length, fee basis, format/location, 2-working-day response and `/answers` + `/privacy` links (`app/book/page.tsx:17-35`); consent line links the privacy notice (`booking-form.tsx:38`). Tests in `tests/public-metadata.test.ts`. |
| GA-11 / MEA-01 / PF-06 | P2 | **Fixed in code + tests; live unverified** | First-party only, no new dependency: `studio_web_events` table, service-only record RPC with 180-day prune, owner-only aggregate RPC with live-session check (`migrations/20261230176000_web_measurement.sql`); beacon `POST /api/events` same-origin, ≤2 KB, allowlisted events/route classes, hashed-IP limit, no raw path/query/referrer/IP stored (`lib/web-events-route.ts`, `lib/web-measurement.ts`); client mounted only on `/book`, `/answers`, `/privacy`, respects DNT/GPC (`app/web-measure.tsx`); funnel events recorded server-side (`app/book/actions.ts`); owner panel in Integrations shows counts/vitals with unavailable and empty states (`app/integrations/web-measurement-panel.tsx`, `page.tsx:132,333`); definitions/privacy/retention in `web/docs/measurement.md`. Tests `tests/web-measurement.test.ts` (8), `tests/web-measurement-db.test.ts`. |
| GA-12 | P2 | **Fixed in code + tests; hosted unverified** | Decision recorded in `web/docs/crawl-policy.md`: `/book`, `/answers`, `/privacy` indexable; all other routes noindex. Enforced by `lib/public-metadata.ts`, `app/book/layout.tsx`, `app/answers/page.tsx:8`, `app/privacy/page.tsx:8`, `app/robots.ts`, `app/sitemap.ts`, and scoped `X-Robots-Tag` excluding only public pages + robots/sitemap (`next.config.ts:42-53`). Test `tests/public-metadata.test.ts:74` checks the header rule. |
| GA-13 | P3 | **Fixed** | Customer link now uses the customer name, not email (`web/app/customers/view.tsx:746`); grep found no other `?q=<email>` link in `web/app`. |
| GA-14 | P3 | **Fixed in code** | `/answers` header and footer CTA link to `/book` (`web/app/answers/view.tsx:44,104`); `/book` links to `/answers` (`app/book/page.tsx:33`); both public pages carry canonical/OG metadata. |
| GRW-02 | P2 | **Fixed in code + tests** | Same as GA-09. |
| GRW-03 | P2 | **Fixed in code + tests** | Same as GA-10/GA-12. |

## 3. Remaining and new findings

| ID | Sev | Evidence | Where | Gap vs expected | Fix |
| --- | --- | --- | --- | --- | --- |
| GA-R1 | P2 (blocked) | verified source; hosted blocked | Public metadata, `/api/events`, booking→lead→F28 round trip | Everything is verified only against unit/fake-DB tests and local build. No hosted request confirmed the rendered meta tags/headers, a real beacon insert, or a real booking creating one lead visible in F28. `STUDIO_DESK_URL` must be set to the real Desk origin, otherwise canonical/sitemap URLs use `https://own-studio-desk.vercel.app`. | Owner: set `STUDIO_DESK_URL`, run one staging booking with `?utm_source=instagram&utm_campaign=winter`, confirm one lead + one F28 consultation and one beacon row; check `/robots.txt` and `/sitemap.xml` on the hosted domain. |
| GA-R2 | P2 | verified source | `web/app/book/actions.ts:95-117` | Lead linkage is best-effort and not transactional. A feed upsert succeeds but opportunity/link update fails → booking has `enquiry_id` null and a `booking_linkage_failed` event; a later retry is not automatic. Repeat bookings from the same email always create a new lead (no match/merge with existing enquiry or opportunity). | Accept and surface linkage failures in Integrations/measurement (already counted), or link to an existing open lead by verified email in a follow-up. |
| GA-R3 | P2 | verified source | `web/app/book/page.tsx:17-35`; `web/app/growth/rollout-data.ts:131-135` | Public copy states fee basis is confirmed in writing but gives no fee level or named services (owner pricing stays owner-only at `/studio/services`). F27 still supplies no before/after images, visual review or approved locations, so those evidence categories are always absent. | Owner approves a short public fee/service summary; load approved before/after assets and visual review from their authoritative tables when those features are enabled. |
| GA-R4 | P2 | verified source | F26 aftercare/referral remains flag-off; `web/docs/measurement.md:76` | Aftercare→feedback→referral loop is still not live-verified (56-day review ask exists; F26 cycles/referrals gated `off`). No hosted funnel baseline exists yet. | Enable F26 on staging with test data and record first live funnel baseline once traffic exists. |
| GA-R5 | P3 | verified source | `web/app/book/booking-form.tsx`; `web/lib/booking-source.ts:150-180` | Source capture is per landing URL on `/book` only; a visitor who lands on `/answers` or the external site first and reaches `/book` later keeps only the `/book` referrer/UTM. First-touch persistence would need a first-party cookie or server-side redirect capture. | Product decision; current behaviour is documented as landing-URL source capture. |
| GA-R6 | P3 | verified source | `web/docs/measurement.md:74` | Consent is notice + DNT/GPC opt-out for aggregate, non-personal events (no cookie/identifier), not opt-in consent. Owner/privacy approval of the notice text and approach is not recorded. | Record owner/privacy sign-off of the privacy notice and measurement approach. |

## 4. Scores (rubric: 10 only when every criterion is fully met with cited evidence)

| # | Criterion | Prior | Now | Evidence / why not 10 |
| --- | --- | --- | --- | --- |
| 1 | Proposition, service mix and CTA clarity | 7 | **8** | `/book` now explains visit type, fee basis, format/location, response time and links answers/privacy; `/answers` links to `/book`. Still no named service list or fee ranges on public pages; copy is not owner-approved. |
| 2 | `/book` metadata, visit details, privacy link, canonical/OG decision | 3 | **9** | Metadata/canonical/OG/Twitter, visit details, privacy link and Q&A link exist and are tested; no OG image; hosted HTML/header check and owner approval remain. |
| 3 | First-touch source/UTM capture without PII in URLs | 2 | **9** | Sanitised hidden fields, referrer host only, allowlisted channel, stored source columns, PII-free summary, unit tests. Landing-URL only (no persistent first touch), hosted form round trip unverified. |
| 4 | Booking→Growth lead linkage and attribution | 2 | **8** | One enquiry snapshot + one opportunity + booking link + F28 `enquiry_id` mapping and consultation count, fake-DB tested. Hosted round trip unverified; non-transactional best-effort; no repeat-lead merge. |
| 5 | Privacy-safe funnel measurement with consent and no private data | 1 | **8** | Complete first-party design: allowlists, no PII/path/query/IP stored, DNT/GPC, 180-day retention, public-only mounting, owner panel, docs, tests. No live data/baseline; notice/approach not owner-signed; aggregate opt-out rather than opt-in consent. |
| 6 | Service/pricing clarity and quote-to-win evidence | 5 | **7** | Accepted fees/CPA now come from the non-void ledger with VAT split (tests); fee-basis wording and `/answers` link added. No public fee levels; live quote-to-win evidence unverified. |
| 7 | Proof/claims consistency and approved content | 5 | **8** | Real approved brief facts/quotes/awards, accepted services, rights-cleared derivatives, signed closeout and incomplete-source withholding with tests. Before/after, visual review and approved locations still empty; hosted data unverified. |
| 8 | Search/indexability decision | 4 | **9** | Documented policy, robots.ts, sitemap.ts, scoped `X-Robots-Tag`, per-page metadata and tests; `/answers` no longer inherits noindex. Hosted crawl/indexing and production base URL unverified; owner sign-off not recorded. |
| 9 | Aftercare→feedback→referral loop | 7 | **7** | Unchanged: 56-day review ask exists, F26 aftercare/referral remains gated off and is not live-verified. |
| 10 | Ranked experiment shortlist with metrics, guardrails, stop rules and capacity | 6 | **7** | F28 experiment suggestion (30 days, £500 ceiling, ≥10 leads, owner approval) sits on now-correct numbers; the ranked shortlist lives in the lane report. Not productised as owner-approved workflows with capacity checks. |

**Lane score = minimum = 7/10** (criteria 6 and 9). Up from 1/10. This lane is **not 10/10**.

## 5. Blocked (not passed)

- Hosted analytics/RUM receipt, live funnel counts and Core Web Vitals baseline.
- Search Console/indexing state, hosted metadata/header rendering, production `STUDIO_DESK_URL` value.
- Real booking submission, Google Calendar event, confirmation email, and whether the studio responds within the stated 2 working days.
- Hosted F27/F28 data with flags `off`; real `studio_income` acceptance records and approved project evidence.
- Owner decisions: public metadata/copy and privacy-notice approval, crawl policy sign-off, public fee guidance, F26 enablement.
- Live external website links into `/book`; advertising accounts, audience sizing, spend and publishing (not authorised).

## 6. Top remaining gaps

1. **GA-R1 hosted verification:** run one real staging booking and beacon; confirm rendered metadata/headers, robots/sitemap and set `STUDIO_DESK_URL`.
2. **GA-R3 public pricing/service clarity:** owner-approved fee/service summary on `/book` or `/answers`; load before/after and visual-review evidence for F27.
3. **GA-R4 aftercare loop:** F26 stays off; no live feedback/referral evidence.
4. **GA-R2 linkage robustness:** best-effort, non-transactional lead creation and duplicate leads for repeat clients.
5. **GA-R6 privacy sign-off:** confirm the notice and aggregate measurement approach with the owner.
