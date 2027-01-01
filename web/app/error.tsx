'use client';

import { AuthFrame } from './auth-frame';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <AuthFrame theme="evening">
    <p className="eyebrow">Something went wrong</p>
    <h1>The Desk could not load this page<span className="period" aria-hidden="true" /></h1>
    <p className="prose">Nothing was sent or changed. Try again, and if it keeps failing refresh the page.</p>
    <button className="button secondary" onClick={reset}>Try again</button>
  </AuthFrame>;
}
