'use client';

import { useEffect } from 'react';

/**
 * The browser keeps the URL fragment across the redirect to sign-in or MFA,
 * but a server redirect never receives it. Add it to the validated next value
 * before the form submits so the signed-in user lands on the anchored section.
 */
export function NextHash() {
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash) return;
    const input = document.querySelector<HTMLInputElement>('input[name="next"]');
    if (input && !input.value.includes('#') && !hash.includes('\\')) input.value = `${input.value}${hash}`;
  }, []);
  return null;
}
