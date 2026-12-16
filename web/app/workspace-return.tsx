'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { workspacePath, workspaceScope } from '../lib/workspace-return';

type Props = { viewer: string; owner: boolean };

export function RememberWorkspace({ viewer, owner }: Props) {
  const path = usePathname();
  const params = useSearchParams().toString();
  useEffect(() => {
    const remember = () => {
      const destination = workspacePath(path, params, location.hash, owner);
      if (!destination) return;
      try { sessionStorage.setItem(workspaceScope(viewer, owner), destination); } catch { /* unavailable in this tab */ }
    };
    remember();
    window.addEventListener('hashchange', remember);
    return () => window.removeEventListener('hashchange', remember);
  }, [owner, params, path, viewer]);
  return null;
}

export function ResumeWorkspace({ viewer, owner }: Props) {
  const storageKey = workspaceScope(viewer, owner);
  const [destination, setDestination] = useState<{ key: string; path: string } | null>(null);
  useEffect(() => {
    setDestination(null);
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (!saved?.startsWith('/') || saved.startsWith('//')) return;
      const url = new URL(saved, window.location.origin);
      if (url.origin !== window.location.origin) return;
      const path = workspacePath(url.pathname, url.search, url.hash, owner);
      if (path) setDestination({ key: storageKey, path });
    } catch { /* use direct navigation when restoration is unavailable */ }
  }, [owner, storageKey]);
  return destination?.key === storageKey ? <Link href={destination.path} data-workspace-resume>Resume last workspace</Link> : null;
}
