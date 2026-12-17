# Portal Audit Contract — Own. Studio Desk (Production)

Audit ID: `2026-12-17-production`
Lead: Buffy (Freebuff)
Started: 2026-12-17T15:04Z
Default mode: **read-only**. No production mutations, no external effects, no load tests, no exploits, no secrets in findings.

## 1. Target and revision

| Item | Value |
| --- | --- |
| Product | Own. Studio Desk for the web (Next.js app in `web/`) |
| Vercel project | `own-studio-desk` in team `Own Studio Desk` (`team_1sKRuWi5KlelljPM1EocRdKm`), project ID `prj_bQ8O1yKvzjyNAHsZAIZJ401Mbsdv` |
| Production URL | https://own-studio-desk.vercel.app/ (only domain; no custom domain attached) |
| Repo | `Mikeydgee/Own-Studio-Office` (public GitHub repo, linked in Vercel) |
| Production branch under audit | `own/followup-release`, revision `761f8a597f7d6280990175f62c4d9eff40638b29` |
| Current deployment | `dpl_DiBWucUZ4GRyHZh4WPnxPpG9skrs` (created 2026-12-17T00:50:29Z, READY, `readySubstate: STAGED`, target production, SHA `761f8a59`) |
| Previous promoted deployment | `dpl_B2uBdtzW7TmzhQA45HUu8JZheqBs` (SHA `bc8ac733`, READY, `readySubstate: PROMOTED`), plus older promoted deployments |
| Source snapshot for review | `.audit/prod-761f8a59` (exact `git archive 761f8a59`; `web/node_modules` installed with `npm ci`) |
| Vercel Git link metadata | `productionBranch: "main"` in project link data, while recent production-target deployments were built from `own/followup-release` and earlier feature branches |
| Release manifest in revision | `ops/release-manifest.json`: `commit`/`liveSha` = `bc8ac733…`; `appliedMigrations` ends at `20261218085500_owner_saved_client_search.sql`; `migrations` adds eight `20261219000000`–`20261219070000_rollout_*.sql` files; `flagDefaults` F01–F28 = `off`; sign-off `pending` |
| Vercel production env (non-secret view) | `STUDIO_F01_MODE`…`STUDIO_F28_MODE` = `live`; `STUDIO_DEMO_ENABLED` = `false`; feature switches `STUDIO_ROBIN_HOME_ENABLED`, `STUDIO_PROJECT_CONTEXT_ENABLED`, `STUDIO_CLIENT_VIEWER_ENABLED`, `STUDIO_CLIENT_VIEWER_OTP_ENABLED`, `STUDIO_ROBIN_INTAKE_ENABLED`, `STUDIO_ROBIN_CLIENT_EMAIL_CHANGE_ENABLED` = `true`; `STUDIO_DESK_URL` = `https://own-studio-desk.vercel.app/`; Web Analytics enabled; one cron `/api/site-scan` daily at 08:00 UTC |

**Open verification point for all lanes:** the newest production-target deployment is `STAGED`, while `ops/release-manifest.json` names `bc8ac733` as `liveSha` and the Git link metadata names `main` as the production branch. Do not assume which build serves each request; state the evidence you actually have. The audit target is the `own/followup-release` revision `761f8a59` because it is the branch and SHA of the latest READY deployment targeted at production and its aliases include the production hostnames.

### Lead-collected live evidence (2026-12-17T15:08Z, anonymous curl GET, no auth)
- `GET /` → `307` to `/sign-in`; HTML title `Own. Studio Desk`; `x-robots-tag: noindex, nofollow`.
- `GET /sign-in` → `200`, HTML 12,228 bytes.
- `GET /book` → `200`, HTML 15,635 bytes (public page reachable without auth).
- `GET /preview` → `404`.
- `GET /api/v1/health` → `401` JSON, `cache-control: no-store`, `www-authenticate: Bearer`.
- `GET /robots.txt` and `GET /sitemap.xml` → `404`.
- Response headers observed on app pages: nonce-based CSP (`default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; …; frame-ancestors 'none'; form-action 'self'`), `strict-transport-security: max-age=31536000`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `permissions-policy: camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)`, `cross-origin-opener-policy: same-origin`, `cross-origin-resource-policy: same-origin`, `cache-control: private, no-cache, no-store`.
- Deployment URLs (`*-own-studio-desk.vercel.app`) redirect to Vercel SSO (`302` to `vercel.com/sso-api`), so deployment-specific builds are not anonymously comparable.
- Vercel runtime log retrieval tool returned an integration error; runtime logs were not reviewed.
- Vercel Web Analytics is enabled in project settings, but no traffic/conversion dataset was exported for this audit.

## 2. Roles in scope
- Anonymous visitor (public `/book`, `/api/v1/*` with no token, capability links `/client/[token]`, `/booking/[token]`, `/sourcing/share/[token]`).
- Client (capability-link viewer and signed-in client routes `/client/sign-in`, `/client/projects`, `/client/projects/[id]`).
- Staff (`studio_members.role = staff`; workspace access, no Finance or send privileges).
- Owner (`studio_members.role = owner`, MFA-verified; Finance, approvals/sending, integrations, security/access controls).
- System worker / cron (`CRON_SECRET`), booking API tokens (scoped `studio_…` bearer tokens), outbound webhook receivers.

## 3. Design rules and source references
- Canonical brand/design system: `branding/DESIGN.md`, `branding/README.md`, tokens/assets under `branding/`.
- Web docs in snapshot: `web/docs/` (including `design/`, `decisions/`, `runbooks/`, `project-workflow.md`, `follow-up-review.md`, `security-and-product-audit-2026-12-15.md`).
- Product rules: production snapshot `web/README.md`, `ops/release-manifest.json`, `web/supabase/migrations/`, `web/tests/` (151 test files incl. rollout and e2e specs), `.github/workflows/web-ci.yml`.

## 4. Critical journeys (cross-lane trace)
Use these journeys across lanes without re-running another lane's checks:
1. **Booking → confirmation → payment/deposit truth:** anonymous `/book` request → staff `/bookings` confirm → Google Calendar event + queued client email → client `/booking/[token]` cancel or reschedule → staff decision → receipt/status shown to client.
2. **Enquiry → brief → quote → owner approval → send → invoice/income:** enquiry/intake (incl. Robin intake) → brief → quote document/version → owner approves exact recipient/subject/body → outbound email → sent/delivered/bounced states → quote acceptance/invoice/income ledger/payment status.
3. **Project delivery → client viewer → decision → variation → handover/aftercare:** project → permissions/client viewer/token → photo update → decision/variation quote → client approval → handover/aftercare.
4. **Finance/commercial controls (F01–F28 rollout):** procurement/milestones/cash control/profit scope/retention/growth features behind `STUDIO_Fxx_MODE` flags → exports and owner-only boundaries.
5. **Owner/staff workspace and security:** sign-in → MFA → session management/owner access → office/brief/tasks → approvals → integrations/secrets → audit/security events.
6. **Public/client access control:** capability links, client sign-in, booking API tokens, inbound/outbound webhooks, cron/worker endpoints.

## 5. Business objectives
Run day-to-day interior-design studio operations (Client & Briefs, Project Supervision, Finance & Bookkeeping, Digital & IT) with traceable AI-assisted drafting, owner-approved outbound mail, secure client collaboration, and a controlled F01–F28 rollout. Trust, money accuracy, privacy and owner control matter more than feature breadth.

## 6. Approved methods
- Static source review of `.audit/prod-761f8a59` with file:line citations.
- Local synthetic checks in `.audit/prod-761f8a59/web` (Node 24.22.1, deps installed, local PGlite tests). Prefer focused test files over the full suite. Do not run `npm ci` again; do not start long-lived servers.
- Bounded, anonymous HTTP GETs against the production public pages listed above (a handful of requests, no auth, no form submissions, no API mutations, no load, no probing). Do not send invalid tokens or fuzz inputs to production.
- Existing Vercel metadata/build logs already collected by the lead, and public HTML of `/sign-in` and `/book` only.
- No `git` commands, no edits to app source or snapshot source (test artifacts/caches are fine).

## 7. Exclusions and access gaps
- No authenticated production sessions (owner, staff, client) were available; production UI behind sign-in was not observed. Mark UI/access items that need sign-in as **not tested** or **likely (inference)** from source.
- Production Supabase database state, RLS enabled state, migration application status and real customer records were not queried. Migration/data findings are static or local-fixture evidence only.
- No live email, calendar, Resend, Mem0, DeepSeek, Vercel, or webhook side effects were triggered.
- Vercel runtime logs could not be retrieved; Web Analytics data was not exported; no real-user performance/analytics sample exists for this audit.
- No multi-viewport visual rendering, screen-reader run, or production Lighthouse/axe run was performed by the lead. Automated/static checks are hints, not conformance proof.
- No penetration testing, exploit work, active probing, load testing or production writes.

## 8. Severity and evidence rules
- **P0** – credible severe loss, exposure or operational stop.
- **P1** – core journey blocked or materially wrong.
- **P2** – meaningful friction or recurring operational cost.
- **P3** – minor polish.
- Evidence status: **verified** (source/test/live evidence directly shows it), **likely (inference)** (strong static inference, not observed live), **not tested**, **blocked**.
- Never present a static inference as a confirmed live failure. Cite route, file and line, timestamped metric, or fixture assertion. Redact secrets/personal data. Keep growth ideas separate from bugs.

## 9. Required finding format (one row per finding)
`ID | severity | evidence status | role + route/record | observed vs expected | evidence + environment | user/business impact | fix | owner/dependencies | effort | acceptance check`

- ID prefix per lane: `UI-`, `JF-`, `BQ-`, `SP-`, `PF-`, `GA-`.
- Effort: S / M / L, with dependencies.
- Every finding needs an acceptance check that would close it.
- Include a separate "what works / verified controls" list and a coverage/gaps list.
- Each lane writes ONLY its own file: `docs/portal-audit/2026-12-17-production/lanes/<lane>.md` and returns a short summary. Do not edit `contract.md`, other lanes, or app source. Do not commit.
