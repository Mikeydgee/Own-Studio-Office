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
      // Keep focus in an open phone tools dialog instead of navigating behind it.
      const toolsSearch = document.querySelector<HTMLInputElement>(
        '.mobile-sheet[aria-modal="true"] input[data-desk-search]'
      );
      const onSearch = toolsSearch?.getClientRects().length
        ? toolsSearch : document.querySelector<HTMLInputElement>('main input[data-desk-search]');
      if (onSearch) {
        onSearch.focus();
        onSearch.select();
        return;
      }
      router.push(preview ? '/preview?view=search' : '/search');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview, router]);
  return null;
}
