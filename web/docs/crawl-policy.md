# Crawl and index policy

Recorded 30 December 2026 for `preview/studio-desk-redesign`.

## Decision

| Surface | Indexable? | How it is enforced |
| --- | --- | --- |
| `/book` | Yes | `publicPageMetadata('book')` in `app/book/layout.tsx` sets `robots: index, follow`, canonical, Open Graph and Twitter card. Listed in `app/sitemap.ts`; allowed in `app/robots.ts`. |
| `/answers` | Yes (approved answers only) | `publicPageMetadata('answers')` in `app/answers/page.tsx`. Listed in sitemap; allowed in robots. |
| `/privacy` | Yes | `publicPageMetadata('privacy')` in `app/privacy/page.tsx`. Listed in sitemap; allowed in robots. |
| `/robots.txt`, `/sitemap.xml` | n/a | Served by `app/robots.ts` and `app/sitemap.ts`; excluded from the `noindex` header. |
| Every other route (workspace, `/accounts`, `/client/*`, `/booking/*`, `/sourcing/*`, `/sign-in`, `/client/sign-in`, `/mfa`, `/security`, `/api/*`) | No | Root layout `robots: { index: false, follow: false }`; scoped `X-Robots-Tag: noindex, nofollow` in `next.config.ts`; `robots.ts` disallows `/`, `/api/`, `/accounts`, `/client`, `/booking`, `/sourcing`, `/sign-in`, `/client/sign-in`, `/mfa`, `/security`. |

## Why

- `/book`, `/answers` and `/privacy` are the only public pages meant for visitors from
  search or a campaign link. They are the conversion path and the approved public
  guidance.
- Capability URLs (`/client/<token>`, `/booking/<token>`, `/sourcing/share/<token>`) and
  every signed-in workspace page must never be indexed. The root metadata and the
  header rule still apply to them even though the public pages are exempt from the
  header.
- No customer names, emails, private notes or draft answers appear on indexable pages;
  `/answers` only serves approved questions and answers.

## Base URL

Canonical, Open Graph, sitemap and `robots.txt` host values come from
`STUDIO_DESK_URL` when it is a valid `https://` URL. If it is not set, they fall back to
`https://own-studio-desk.vercel.app` (`PUBLIC_BASE_FALLBACK` in `lib/public-metadata.ts`).
`robots.ts` and `sitemap.ts` list only the three public paths.

## Checks

`tests/public-metadata.test.ts` asserts the allowlist, the private disallow list, the
sitemap contents, the canonical/OG metadata for each public page and rejection of
non-https base URLs. `next.config.ts` keeps the `noindex` header on private routes only.
