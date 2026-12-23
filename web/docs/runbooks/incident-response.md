# Incident response runbook

Use this when studio data, client data, sign-in, sending or the booking diary
may be at risk. Keep notes in one place. Never paste secrets, tokens or client
data into tickets or chat.

## First 15 minutes

1. **Stop the harm.** Turn the related `STUDIO_Fnn_MODE` flag to `off`, pause
   the worker or webhook endpoints, or roll back the deployment (see
   [release-rollback.md](release-rollback.md)). Choose the smallest action that
   stops the problem.
2. **Keep the evidence.** Save times, deployment ids, request ids and error
   text. Do not delete rows, logs or the bad deployment.
3. **Tell the owner.** Use the studio owner contact on file. Agree who leads
   the response and who talks to clients.
4. **Open the right runbook:** [backup-restore.md](backup-restore.md) for data
   loss; [auth-recovery.md](auth-recovery.md) for account access;
   [operations.md](operations.md) for the worker, cron or monitor.

## Contain

- **Sign-in or session risk:** as owner, open **Integrations → Access review**
  and use **End all sessions** for affected members. Disable a member who
  should lose access. Remove unknown passkeys on `/security` or in Supabase
  Authentication → Users, then reset the authenticator (see
  [auth-recovery.md](auth-recovery.md)).
- **Key or token exposure:** rotate the affected value at the provider first,
  then update the Vercel variable and redeploy. Rotate Supabase service keys,
  Resend keys and webhook secret, `CRON_SECRET`, booking API tokens, outbound
  webhook secrets and `studio_cron.config`. Revoke old API tokens.
- **Client link exposure:** revoke the link in the project or sourcing page.
  Revocation is soft and keeps the audit row. Check
  `studio_link_access_audit` for views and decisions.
- **Wrong or unsafe send:** pause outbound email (remove the sending key or
  set the send path to off), check the outbox and delivery events, and contact
  the recipient if a message should not have been sent.

## Assess

- What data was involved: client contact details, project files, booking
  details, payment notes, account sessions?
- Which people are affected, and how many?
- Is the cause still active? Is there a copy of the data outside the studio?
- Check `studio_link_access_audit`, `studio_runs`, `studio_security_events`
  and the Vercel deployment logs for the window.
- Write down the timeline in UTC and London time.

## Notify

- Tell the owner without delay. The owner decides on client and regulator
  contact.
- A personal data breach that is likely to risk people's rights must be
  reported to the Information Commissioner's Office (ICO) within 72 hours of
  becoming aware. Record the decision either way.
- Tell affected clients when the risk is high, in plain English, without
  guessing at facts you have not confirmed.

## Recover and close

1. Restore service or data (see [backup-restore.md](backup-restore.md)).
2. Confirm `/api/health` returns 200 and the affected journey works.
3. Rotate any secret that may have been exposed before re-enabling features.
4. Re-enable flags and cron only after the check passes.
5. Within five working days, write a short review: what happened, what
   limited the harm, what will change, and who owns each action.
