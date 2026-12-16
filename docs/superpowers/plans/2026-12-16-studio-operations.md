# Studio Desk operations: provenance, learning and feedback

Baseline: 41685475. Lane F, forward migration range 2026121806 only. All tests use fictional data. No remote writes, external sends or production rollout.

| Slice | User-visible result | Required regressions |
|---|---|---|
| 8 | Review traced enquiry details before creating a project. A changed source requires another look; repeats open the existing project. | Same confirmed enquiry twice yields one project; missing/changed source cannot create linked records; earlier ambiguous references require reconciliation. |
| 9 | Project Operations shows room measurements in mm, source/date, named working assumptions, verifier and readiness. General/concept drawing records still work. A construction issue must name the room checked and cannot be recorded without its verified required survey measurements and resolved blocking assumptions. General records remain retrospective; this does not send a drawing or replace independent dimensional, drawing or statutory checks. | Missing/unverified evidence refuses construction but not concept; revised dimensions invalidate prior readiness; drawing stores the selected evidence; completed project records are protected. No automated construction instructions. |
| 19 | Staff propose a redacted studio lesson from a project, with a reason/source reference, using the existing owner-reviewed Knowledge queue. | Draft is not approved; staff cannot approve; no prompt, rule or shared-memory changes are triggered by a proposal or its approval. |
| 20 | Clients can leave feedback from their named viewer access; owners can record separately received comments, see work assigned to an enabled studio owner, and close with a resolution. | Private across both client and staff viewers; closed entries remain traceable; clients cannot choose the owner, change status or cause an external send; deterministic checks use fixture data. |

Web is authoritative. Earlier DWG entries keep their retrospective meaning. No assumption of website/desktop synchronisation, no guessing from photos or sketches, no backfill from guessed source facts, and no certification of construction readiness beyond the studio evidence checklist.

Run pure regressions with `node --experimental-strip-types --test tests/studio-operations.test.ts` in `web`. Full synthetic database regressions use the same PGlite setup as the repository. Lane C owns the named client screen; its form uses `studio_client_submit_feedback(p_project uuid, p_body text)`, which returns a feedback UUID or null; no client feedback reads.
