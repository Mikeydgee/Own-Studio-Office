'use client';

import { useEffect } from 'react';

export function RegisterStudioWorker() {
  useEffect(() => {
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/studio-sw.js').catch(() => {});
  }, []);
  return null;
}
