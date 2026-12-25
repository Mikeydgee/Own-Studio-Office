import Link from 'next/link';

export default function NotFound() {
  return <main className="auth-shell">
    <div className="auth-brand"><p>Own. Studio Desk</p></div>
    <div className="auth-content">
      <p className="eyebrow">Page not found</p>
      <h1>This page is not here<span className="period" aria-hidden="true" /></h1>
      <p className="prose">The address may be wrong, or the record may have been removed.</p>
      <Link className="button secondary" href="/">Go to Today</Link>
      <p className="muted">If someone sent you this link, ask them for a new one.</p>
    </div>
  </main>;
}
