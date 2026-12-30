# Signed-in Desk browser fixture

From a clean `web/` checkout with dependencies installed, run:

```sh
npx playwright install chromium
npm run test:e2e:signed-in
```

A local Chromium can also be selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.
The runner refuses to start if Next would load a local environment file. It
starts Next and the fixture provider on loopback only, passes no application
credentials from the launching process, and uses fixed synthetic people and
records. The app exercises its normal forms, cookie/session verification,
studio role checks and Client Viewer reads. The fake provider generates its
signing key at startup; its email and authenticator codes never leave the
fixture. No app code or routes are altered and no hosted service is needed.

These tests cover browser rendering and navigation (including the access-lost
display), not Supabase API fidelity, real MFA delivery or database permissions.
Run the PGLite security and client-access suites for applied SQL policy checks.

The normal browser workflow runs this same command after the public/demo
checks, without a protected GitHub environment or staging credentials. The
signed-in reporter fails on skipped checks. Each fixture uses a temporary,
ignored TypeScript config so custom Next.js output directories do not rewrite
the tracked app config. Staging's authenticated smoke check remains a
separate, manually selected workflow job.
