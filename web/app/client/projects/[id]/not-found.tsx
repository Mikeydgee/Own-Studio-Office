import Link from 'next/link';
import { AuthShell } from '../../../auth-shell';
import { clientProjectIndex } from '../../../../lib/client-viewer';

export default function ClientProjectNotFound() {
  return <AuthShell>
    <p className="eyebrow">Own. Interior Design</p>
    <h1>This project is unavailable<span className="period" aria-hidden="true" /></h1>
    <p>The link may be out of date, or this account may not have access.</p>
    <Link className="button secondary" href={clientProjectIndex}>Your projects</Link>
  </AuthShell>;
}
