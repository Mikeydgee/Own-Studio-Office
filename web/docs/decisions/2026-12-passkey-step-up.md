# Decision: passkey as a second factor

Date: 2026-12-15
Status: recommended, no code change

## Question

Should Studio Desk add a custom WebAuthn step-up so a passkey can replace the
TOTP authenticator code, or wait for hosted Supabase?

## Current provider behaviour

Hosted Supabase passkey sign-in (`signInWithPasskey`) creates an `aal1`
session with `amr: passkey`. Supabase Auth's documented MFA factor types cover
TOTP and phone; WebAuthn as an MFA factor (`mfa.webauthn`) is not exposed as a
hosted feature at the time of this decision (Supabase passkey guide and
community discussions on passkey MFA, checked December 2026). The Desk enforces
`aal2` for `/security`, passkey management and owner screens, so a passkey
sign-in still asks for the authenticator code at `/mfa`.

## Options

| Option | Security | Recovery | Support burden | Effort |
| --- | --- | --- | --- | --- |
| A. Wait for Supabase | One MFA state in the provider. Passkey is a phishing-resistant first factor only until Supabase ships WebAuthn factors. | One reset path through Supabase. | Low. | None now. |
| B. Custom WebAuthn step-up in the Desk | Needs a server challenge table, credential storage, replay and rate-limit rules, and its own step-up cookie. Splits MFA state between Supabase (`aal2` for TOTP) and app tables, so every gate must check both. A bug can grant `aal2` without the provider knowing. | Two reset paths. A lost authenticator and a lost passkey behave differently. | High: new ceremony failures, key rotation, origin/RP changes. | Several days plus a security review. |
| C. Keep TOTP only | Strong, already enforced at `aal2`. Passkey remains a convenient first factor. | One path: email code then authenticator. | Low. | None. |

## Recommendation

Choose **A** now, with **C** as the fallback: keep TOTP as the only `aal2`
factor and keep passkey as a first factor. Revisit when Supabase exposes
WebAuthn as an MFA factor or documents passkey step-up with an `aal2` session,
or when the studio requires phishing-resistant second factors for compliance.

Do not build option B unless a requirement makes TOTP unacceptable. If that
happens, use a maintained WebAuthn library, keep challenges single-use with a
five-minute expiry, bind the step-up to the Supabase `session_id`, and make
every `requireMember` gate check both the provider `aal2` and the Desk
step-up record. Do not treat an app-only flag as enough for owner screens.

## Risks of splitting MFA state

- Supabase APIs called with the user's token still see `aal1`, so owner-only
  RPCs that require `aal2` would refuse the request until the provider state
  changes. The Desk would need to drop provider `aal2` checks, which weakens
  every existing function.
- A stolen `aal1` session plus a custom step-up bug becomes full access.
- Recovery requires removing both TOTP and custom credentials.

## Revisit trigger

Review this decision when Supabase Auth documents WebAuthn MFA factors or when
passkey verification can return an `aal2` session for a TOTP-enrolled member.
