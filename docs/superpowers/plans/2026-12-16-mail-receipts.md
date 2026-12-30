# Mail receipt reliability

- The worker saves a dispatch reservation on the exact active lease before it calls the provider. It reports acceptance only after the same lease records the returned provider ID. A definite provider refusal can be retried by the owner; a timeout, unverifiable response or lost acknowledgement cannot. The next run moves an expired uncertain attempt to Attention; an owner must reconcile it with the provider outside the retry controls.
- The webhook verifies the provider signature before persisting just provider ID, recognised event state and timestamp. Acceptance and webhook writes use the same transaction lock. The stronger state wins (complaint, bounce, delivery, delay); within a state the newer event wins. The display uses the actual timestamp of the winning event, not arrival order. No body or addresses are retained in the buffer; old entries are pruned as verified events arrive.
- Suppression applies to the exact stored recipient for a matched accepted send. A duplicate event does not repeat old suppression after owner removal. New unknown-outcome rules apply to the new durable dispatch reservation, not reconstructed historical attempts.
- Pending follow-up, task evidence, named handover and owner approval checks are still in force. This change does not reconcile provider history automatically, submit a replacement email, or change other notification channels.

Verification uses a new isolated PGlite database and a fake provider; it never calls Resend.
