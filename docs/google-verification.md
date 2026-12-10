# Google verification: scope reasons and demo video

What to paste into Google's verification form for the Don't Be Michael desktop app (Google Cloud
project `dontbemichael1`, Desktop app client "Don't Be Michael desktop app"), and the shot list for
the demo video Google asks for. The branding check passed on 2026-12-10, after the website fixes in
`TODOS.md`, so this part can be submitted now.

## The scopes the app asks for

From `src/shared/google.ts`:

| Scope | Google's tier | Needs a reason in the form |
|---|---|---|
| `openid` | Non sensitive | No |
| `email` (`.../auth/userinfo.email`) | Non sensitive | No |
| `https://www.googleapis.com/auth/drive.file` | Non sensitive | No |
| `https://www.googleapis.com/auth/calendar` | Sensitive | Yes |

Only Calendar triggers the review. The other three are listed below in case the reviewer asks.

## Scope reason: `https://www.googleapis.com/auth/calendar`

Paste into "How will the scopes be used?" for this scope:

> Don't Be Michael is a free, open source desktop app (Mac and Windows) that runs a small business's
> team of AI assistants on the owner's own computer. The business owner signs in with Google and then
> chooses, for each assistant, whether it may not use the calendar, only read it, or also change it.
>
> With this scope the app:
> 1. Lists the owner's calendars so the owner and the assistant can pick which one to work in.
> 2. Reads events and free/busy times so an assistant can answer "what is on my calendar this week"
>    and find a free slot for a meeting.
> 3. Creates, moves and deletes events, and adds a Google Meet link, when the owner has given that
>    assistant permission to change the calendar, for example to book a call the owner asked for.
> 4. Records the owner's answer (yes, no or maybe) to an invitation the owner received.
>
> Guests outside the owner's business are only invited or emailed when the owner's own settings allow
> that assistant to send email; otherwise the app asks the owner first. Calendar data is read and
> changed only on the owner's request, stays on the owner's computer, and is sent only to the AI model
> service the owner uses to run the team (Claude by Anthropic) as part of the task the owner asked
> for. It is never sold, never used for advertising and never used to train AI models. The sign in is
> stored encrypted on the owner's computer; there is no Don't Be Michael server. The owner can remove
> access at any time in the app (Settings, Connections, Google, Remove) or in their Google account.

Paste into "Why are narrower scopes not enough?" if the form asks:

> The assistants work across all of the owner's calendars, not only events the app created: they list
> the owner's calendars, read free/busy across them, answer invitations other people sent, and move
> or cancel existing events at the owner's request. `calendar.events` alone cannot list calendars or
> read free/busy, and `calendar.readonly` cannot create or change events. A read only member of the
> team only ever reads; the app enforces the owner's per member choice before any call reaches Google.

**Risk to know before submitting:** Google prefers the narrowest scopes and may reply asking why the
app does not use `calendar.events` plus `calendar.calendarlist.readonly` plus `calendar.freebusy`
instead of full `calendar`. That set would likely cover every tool the app has today
(`calendar_list_calendars`, `calendar_list_events`, `calendar_get_event`, `calendar_free_busy`,
`calendar_create_event`, `calendar_update_event`, `calendar_delete_event`, `calendar_respond`). If the
reviewer pushes back, narrowing is an app change (new release, and owners sign in again), not a form
edit.

## The other scopes, if the reviewer asks

- **`openid` and `email`:** "To show the owner which Google account is connected, and to tell several
  connected accounts apart. Nothing else is read from the profile."
- **`drive.file`:** "To create files for the owner's business (for example a meeting summary in Google
  Docs) and to read or update only files the app created or that the owner opened with the app. The
  app cannot see the rest of the owner's Drive."

## Demo video shot list

Google's rules for the video: it shows the real sign in with the consent screen in English, the
browser address bar shows the OAuth client ID during consent, and it shows how the app uses the data
from each sensitive scope. Upload it to YouTube as **Unlisted** and paste the link into the form.
Aim for 2 to 3 minutes. Captions or a voice over in English help the reviewer.

**Before recording:**
- Install the released app (0.5.7 or later) in a test business, not your real one.
- Use a test Google account that is not signed in to the app yet, with two or three sample events
  this week and one invitation from another account waiting for an answer.
- Hire or pick one member and leave Google off for now.
- Make the browser window large enough that the address bar is readable.

**Shots:**

1. **The app and what it is (10 s).** The office window with the app name visible. Caption: "Don't
   Be Michael, a desktop app that runs a small business's AI team."
2. **Start sign in (10 s).** Settings, Connections, Don't Be Michael connections, Google, Sign in
   with Google.
3. **Google's consent screen (25 s).** The browser opens Google's sign in. Choose the test account.
   Pause on the consent screen so the reviewer can read:
   - the app name "Don't Be Michael"
   - the address bar, scrolled or zoomed so `client_id=380047830492-...apps.googleusercontent.com`
     is readable
   - each requested permission (calendar, files the app uses, email)
   Click Allow. Show the "you can go back to the app" page.
4. **Connected (10 s).** Back in the app, the Google line shows the test account as connected.
5. **The owner chooses access (20 s).** Open the member's Access tab, Google card. Set Calendar to
   Read only. Caption: "The owner decides, per assistant, what it may do."
6. **Reading the calendar (30 s).** Restart the member, then ask Michael or the member "what is on my
   calendar this week?" Show the answer listing the sample events. Caption: "Read: list calendars and
   events, check free time."
7. **Changing the calendar (40 s).** Set Calendar to Can change. Ask "book a 30 minute call with
   [inside test address] on Friday at 11 with a Google Meet link." Show the reply, then open Google
   Calendar in the browser and show the new event with its Meet link. Caption: "Change: create an
   event and add a Meet link, only with the owner's permission."
8. **Answering an invitation (20 s).** Ask the member to accept the waiting invitation, then show it
   as accepted in Google Calendar.
9. **Removing access (15 s).** Settings, Connections, Google, Remove. Caption: "The owner can remove
   access at any time; the app also revokes it at Google."

**Do not show:** your real business, real client names, real calendars, or any other secret.

## After submitting

Google replies by email to hello@dontbemichael.com, usually within days to a few weeks, sometimes
with follow up questions. Until it passes, owners keep seeing the unverified app screen and at most
100 Google accounts can sign in.
