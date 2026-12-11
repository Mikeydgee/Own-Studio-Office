'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function RefreshWorkspace({ interval = 60_000 }: { interval?: number }) {
  const router = useRouter();

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    const timer = window.setInterval(refresh, interval);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [interval, router]);

  return null;
}
