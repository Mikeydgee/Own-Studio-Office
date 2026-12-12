'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Command-K (or Control-K) opens search from any screen. */
export function SearchShortcut({ preview }: { preview?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      router.push(preview ? '/preview?view=search' : '/search');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview, router]);
  return null;
}
