# Studio Desk owner risk acceptances

Short record of risks the studio owner has accepted with a date and a review
point. Keep this file short and plain.

## 2026-12-23 — Vercel Hobby plan (BQ-30)

- **Decision:** Accept the Vercel Hobby plan for now.
- **Decided by:** Studio owner, in reply to the 23 December 2026 release
  decision questions.
- **Risk:** Vercel Hobby terms are not intended for commercial use. The plan
  limits cron frequency and some team/release controls.
- **Mitigations:** The Desk worker is scheduled by Supabase pg_cron every 12
  minutes, not Vercel cron. The app is stateless and runs on Vercel hosting
  only. An external uptime monitor on `/api/health` is documented in
  `web/docs/runbooks/operations.md`.
- **Review:** Monthly. Upgrade to a commercial Vercel plan when usage grows,
  when Deployment Checks or higher limits are needed, or before any contract
  or audit requires it.
