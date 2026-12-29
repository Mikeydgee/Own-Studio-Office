'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  parseProjectPanel, projectPanelHref, type Field, type ProjectPanel, type ProjectPanelState
} from '../../lib/project';

export interface PanelExtra {
  decision?: string;
  issue?: string;
  field?: Field;
  hash?: string;
}

/**
 * Keeps one project dialog section in sync with `?panel=` URL state: opening
 * pushes a history entry, closing replaces it without scrolling, and Back,
 * refresh, shared links and server-rendered deep links all reopen the dialog.
 */
export function useProjectPanel(
  projectId: string,
  own: readonly ProjectPanel[],
  initial?: ProjectPanelState | null
) {
  const initialOwn = initial && own.includes(initial.panel) ? initial : null;
  const [open, setOpen] = useState<ProjectPanelState | null>(initialOwn);
  const initialKey = initialOwn
    ? `${initialOwn.panel}:${initialOwn.decision ?? ''}:${initialOwn.issue ?? ''}:${initialOwn.field ?? ''}` : '';

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const parsed = parseProjectPanel({
      panel: params.get('panel') ?? undefined,
      decision: params.get('decision') ?? undefined,
      issue: params.get('issue') ?? undefined,
      field: params.get('field') ?? undefined
    });
    setOpen(parsed && own.includes(parsed.panel) ? parsed : null);
    // `own` is a module-level constant in every caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey]);

  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      const parsed = parseProjectPanel({
        panel: params.get('panel') ?? undefined,
        decision: params.get('decision') ?? undefined,
        issue: params.get('issue') ?? undefined,
        field: params.get('field') ?? undefined
      });
      setOpen(parsed && own.includes(parsed.panel) ? parsed : null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [own]);

  const openPanel = useCallback((panel: ProjectPanel, extra: PanelExtra = {}) => {
    setOpen({ panel, decision: extra.decision, issue: extra.issue, field: extra.field });
    window.history.pushState(null, '', projectPanelHref(projectId, panel, extra));
  }, [projectId]);

  const close = useCallback(() => {
    setOpen(null);
    const url = new URL(window.location.href);
    for (const key of ['panel', 'decision', 'issue', 'field']) url.searchParams.delete(key);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  return { open, openPanel, close };
}
