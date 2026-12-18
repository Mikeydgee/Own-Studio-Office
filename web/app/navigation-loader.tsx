'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { PageLoader } from './page-loader';

const SHOW_DELAY_MS = 120;
const MAX_VISIBLE_MS = 12000;

/** Show the frosted loader over the current page while a link navigation waits. */
export function NavigationLoader() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const [visible, setVisible] = useState(false);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);

  function clearTimers() {
    if (showTimer.current !== null) {
      window.clearTimeout(showTimer.current);
      showTimer.current = null;
    }
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }

  useEffect(() => {
    clearTimers();
    setVisible(false);
  }, [pathname, query]);

  useEffect(() => {
    function hide() {
      clearTimers();
      setVisible(false);
    }

    function handleClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return;
      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin) return;
      const current = window.location;
      if (destination.pathname === current.pathname && destination.search === current.search) return;
      if (showTimer.current !== null) window.clearTimeout(showTimer.current);
      showTimer.current = window.setTimeout(() => {
        showTimer.current = null;
        const latest = window.location;
        if (destination.pathname === latest.pathname && destination.search === latest.search) return;
        setVisible(true);
        if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
        hideTimer.current = window.setTimeout(() => {
          hideTimer.current = null;
          setVisible(false);
        }, MAX_VISIBLE_MS);
      }, SHOW_DELAY_MS);
    }

    document.addEventListener('click', handleClick, true);
    window.addEventListener('popstate', hide);
    window.addEventListener('pageshow', hide);
    return () => {
      document.removeEventListener('click', handleClick, true);
      window.removeEventListener('popstate', hide);
      window.removeEventListener('pageshow', hide);
      clearTimers();
    };
  }, []);

  return visible ? <PageLoader /> : null;
}
