import Link from 'next/link';
import { AuthFrame } from './auth-frame';

export default function NotFound() {
  return <AuthFrame theme="evening">
    <p className="eyebrow">Page not found</p>
    <h1>This page is not here<span className="period" aria-hidden="true" /></h1>
    <p className="prose">The address may be wrong, or the record may have been removed.</p>
    <Link className="button secondary" href="/">Go to Today</Link>
    <p className="muted">If someone sent you this link, ask them for a new one.</p>
  </AuthFrame>;
}
