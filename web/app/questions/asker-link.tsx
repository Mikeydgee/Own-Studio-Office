'use client';

import Link from 'next/link';
import { customerHref } from '../../lib/customer';

/** The asker's name opens their customer record when there is a name or email. */
export function AskerLink({ name, email, preview }: {
  name?: string | null; email?: string | null; preview?: boolean;
}) {
  const cleanName = (name ?? '').trim();
  const cleanEmail = (email ?? '').trim();
  if (!cleanName && !cleanEmail) return <span>A customer</span>;
  return <Link className="customer-link" href={customerHref(cleanName || null, cleanEmail || null, Boolean(preview))}>
    {cleanName || cleanEmail}
  </Link>;
}
