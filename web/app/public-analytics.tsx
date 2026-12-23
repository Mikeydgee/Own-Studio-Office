'use client';

import { useEffect } from 'react';

declare global {
  interface Window {
    va?: (...args: unknown[]) => void;
    vaq?: unknown[];
  }
}

/**
 * Vercel Web Analytics loader for the public pages only: /book and /answers.
 * It never loads on private, sign-in, client or token pages. These two pages
 * carry no token or personal data in the path. Web Analytics must be enabled
 * for the Vercel project before the script accepts events (GR-02, MEA-01).
 */
export function PublicAnalytics() {
  useEffect(() => {
    if (document.querySelector('script[data-studio-analytics]')) return;
    window.va = window.va || function () {
      (window.vaq = window.vaq || []).push(arguments);
    };
    const script = document.createElement('script');
    script.defer = true;
    script.src = '/_vercel/insights/script.js';
    script.dataset.studioAnalytics = 'true';
    document.body.appendChild(script);
  }, []);
  return null;
}
