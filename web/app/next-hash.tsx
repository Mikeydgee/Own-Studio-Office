'use client';

import { useEffect } from 'react';
import { withLocationHash } from '../lib/auth-next';

/**
 * The browser keeps the URL fragment across the redirect to sign-in or MFA,
 * but a server redirect never receives it. Add it to the validated next value
 * before the form submits so the signed-in user lands on the anchored section.
 */
export function NextHash() {
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash) return;
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name="next"]')) {
      input.value = withLocationHash(input.value, hash);
    }
  }, []);
  return null;
}
