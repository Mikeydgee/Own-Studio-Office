# Named handover: one completion and one aftercare route

The selected client accepts the exact current handover through the existing viewer. The receipt, the project's London completion date and completion state, and two private aftercare drafts commit together. Field completion_handover_revision ties this project to the exact receipt. There is no new mail send, public data field or client identity path.

Before issuing, the owner must record an explicit zero in the main project's open snag count as well as closing listed snags in the client handover. An unknown count is not zero. If there is a prior completion or an old project-linked check-in/review entry (including a closed entry or provider evidence), stop and review it. Nothing is automatically transferred between queues. The owner can explicitly unpublish an unsigned named pack before choosing the legacy route, but cannot use that route to replace a signed receipt.

The follow-up sweep skips newly named completions. Database checks guard against an old worker read racing a named completion or placing new mail on a conflicting historical route. The migration retains historical receipts, completion dates, follow-ups and sent/provider evidence. If earlier data contains both routes, it places only queued mail and expired send claims on hold. For a send currently on a live lease, inspect existing provider evidence before any contact; the migration does not cancel or move work already in flight. Manually logged contacts without a project link cannot be identified by this guard.

Migration 20261218060200_named_handover_completion.sql goes after C's handover and F's operations. Apply in staging before serving code that reads completion_handover_revision. Reconcile any overlapping live lease explicitly; do not resolve actual conflicts by deleting history.

Local from web/: node --experimental-strip-types --test --test-concurrency=1 tests/handover-completion.test.ts tests/studio-journeys.test.ts. Synthetic tests cover exact receipt and London date, unknown snags, legacy-only operation, cross-route conflicts, pending historical holds, sent provider history and no external sends.
