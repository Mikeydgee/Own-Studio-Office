'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react';
import { APPROACHES, approachBySlug, type ApproachSlug } from './briefs';

export function PreviewFrame({ slug, children }: { slug: ApproachSlug; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const brief = approachBySlug(slug) ?? APPROACHES[0];
  const index = APPROACHES.findIndex((item) => item.slug === slug);
  const prev = APPROACHES[(index + APPROACHES.length - 1) % APPROACHES.length];
  const next = APPROACHES[(index + 1) % APPROACHES.length];
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    document.body.dataset.previewModal = open ? 'true' : 'false';
    if (!open) return;
    closeRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  useEffect(() => () => { document.body.dataset.previewModal = 'false'; }, []);

  return <div className="pv">
    <header className="pv-rail">
      <a className="pv-rail-brand" href="/preview/redesign">
        <span className="pv-rail-word">own<span>.</span></span>
        <span className="pv-rail-sub">Studio Desk redesigns</span>
      </a>
      <nav className="pv-tabs" aria-label="Mockup previews">
        {APPROACHES.map((item) => <a
          key={item.slug}
          href={`/preview/redesign/${item.slug}`}
          className="pv-tab"
          aria-current={item.slug === slug ? 'page' : undefined}
        ><span>{item.number}</span>{item.name}</a>)}
      </nav>
      <div className="pv-rail-tools">
        <button type="button" className="pv-brief-btn" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}>Brief</button>
        <a className="pv-all" href="/preview/redesign">All four</a>
      </div>
    </header>

    <div className="pv-stage" data-approach={slug}>{children}</div>

    {open && <div className="pv-scrim" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <aside className="pv-drawer" role="dialog" aria-modal="true" aria-labelledby="pv-drawer-title">
        <div className="pv-drawer-top">
          <p className="pv-drawer-kicker">{brief.kicker}</p>
          <button ref={closeRef} type="button" className="pv-drawer-close" onClick={() => setOpen(false)} aria-label="Close brief"><X size={18} aria-hidden="true" /></button>
        </div>
        <h2 id="pv-drawer-title">{brief.name}<span className="pv-dot" aria-hidden="true">.</span></h2>
        <p className="pv-drawer-tagline">{brief.tagline}</p>

        <section>
          <h3>The approach</h3>
          <p>{brief.approach}</p>
        </section>
        <section>
          <h3>Why it suits Studio Desk</h3>
          <ul>{brief.why.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
        <section>
          <h3>What changes from today</h3>
          <ul>{brief.changes.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
        <section>
          <h3>Rules applied</h3>
          <ul className="pv-rules">{brief.rules.map((rule) => <li key={rule}><Check size={13} aria-hidden="true" />{rule}</li>)}</ul>
        </section>
        <section className="pv-drawer-notes">
          <div><h3>Best for</h3><p>{brief.bestFor}</p></div>
          <div><h3>Watch out</h3><p>{brief.watchOut}</p></div>
        </section>

        <nav className="pv-drawer-nav" aria-label="Other previews">
          <a href={`/preview/redesign/${prev.slug}`}>
            <ArrowLeft size={15} aria-hidden="true" />
            <span><small>Previous</small>{prev.number} {prev.name}</span>
          </a>
          <a href={`/preview/redesign/${next.slug}`}>
            <span><small>Next</small>{next.number} {next.name}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </a>
        </nav>
        <p className="pv-drawer-foot">Sample data only. No live studio records are used in these previews.</p>
      </aside>
    </div>}
  </div>;
}
