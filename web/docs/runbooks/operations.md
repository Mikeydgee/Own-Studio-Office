# Operations runbook: scheduler, monitor and plan

How the Studio Desk worker runs, how to check it, and how to watch it from
outside. Never put secrets in this file or in chat.

## How the worker runs

- Supabase pg_cron job `desk-worker-12m` runs every 12 minutes and calls
  `studio_cron.call_desk_worker()`. That function reads the Desk URL and
  bearer secret from `studio_cron.config` and calls `/api/cron`.
- Other scheduled jobs: `desk-runs-retention` (03:17 daily),
  `desk-cron-log-retention` (03:23 daily) and `desk-daily-digest` (07:00 and
  08:00 UTC).
- Vercel Cron in `web/vercel.json` calls `/api/site-scan` daily at 08:00 UTC.
- The Vercel project runs on the Hobby plan. Hobby has no frequent Vercel cron
  and does not permit commercial use in its terms. The 12-minute worker
  therefore uses Supabase pg_cron, not Vercel cron.

## Check the scheduler (read-only SQL)

Run in the Supabase SQL editor as an administrator:

```sql
select extname from pg_extension where extname = 'pg_cron';
select jobid, jobname, schedule, active from cron.job order by jobname;
select name, length(value) > 0 as is_set from studio_cron.config order by name;
select jobid, status, start_time, end_time, return_message
  from cron.job_run_details order by start_time desc limit 10;
select started_at, status, last_error
  from public.studio_runs order by started_at desc limit 5;
```

Expected: pg_cron is installed; jobs `desk-worker-12m`, `desk-runs-retention`,
`desk-cron-log-retention` and `desk-daily-digest` are active; `url` and
`secret` exist in `studio_cron.config` (never select the secret value);
recent job runs succeed; the newest `studio_runs` row is under 25 minutes old
and has no error.

If the worker has not run for more than 25 minutes, `GET /api/health`
returns 503 with `{"ok":false}`. Check the cron job is active, the `url` points
to `/api/cron`, and the secret matches `CRON_SECRET` in Vercel Production.

## Uptime monitor

Set up one external monitor (for example Better Stack, UptimeRobot or Vercel
monitoring; use the provider already paid for):

1. Add an HTTPS check for `https://own-studio-desk.vercel.app/api/health`
   every 5 minutes, expecting HTTP 200 and the response `{"ok":true}`.
   `/api/health` is public and exposes only availability; do not send the cron
   bearer secret there.
2. Send alerts to the owner's email and phone. Set a second alert after two
   failed checks to avoid single-network noise.
3. Test the alert: pause the monitor or point a test copy at a failing URL
   and confirm the alert arrives. Record the date and result below.
4. When an alert fires, use the SQL above to see which part failed.

## Owner risk acceptance: Vercel Hobby plan (BQ-30)

On 23 December 2026, the studio owner accepted the Hobby plan risk for now:
Hobby terms are not intended for commercial use and the plan limits cron
frequency and some team controls. Mitigations already in place: the worker is
scheduled by Supabase pg_cron, the Desk uses the Vercel project for hosting
only, and this runbook adds external uptime checks. Review this acceptance
monthly and move to a commercial Vercel plan if usage grows, if a provider
feature is needed (Deployment Checks, higher limits) or before any audit or
contract requires it.

| Date | Decision | Owner | Review |
| --- | --- | --- | --- |
| 2026-12-23 | Accept Vercel Hobby plan risk for now, with pg_cron worker and uptime monitor | Studio owner (reply in the 23 Dec release decision) | Monthly; review again when traffic or revenue grows |

## Monitor and drill record

| Date | Check | Result |
| --- | --- | --- |
| 2026-12-23 | Live `GET /api/health` returned 200 with `{"ok":true}` | Pass |
| Pending | External uptime monitor configured and alert test delivered | Owner action: add the monitor, then record the date here |
| Pending | pg_cron job rows verified in the Supabase SQL editor | Owner or DB admin action: run the SQL above and record the result here |
