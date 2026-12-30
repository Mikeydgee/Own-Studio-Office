'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';

export interface ProjectCardItem {
  id: string;
  title: string;
  projectType: string;
  location: string | null;
  stage: string;
  status: string;
  progress: number;
  clientName: string | null;
  imageUrl: string | null;
}

/**
 * A horizontal picker of project cards. Phones swipe the row; desktop mice,
 * keyboards and buttons scroll one card at a time.
 */
export function ProjectCarousel({ items, preview }: { items: ProjectCardItem[]; preview?: boolean }) {
  const trackRef = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: items.length < 2 });

  const update = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const max = track.scrollWidth - track.clientWidth;
    setEdges({ start: track.scrollLeft <= 4, end: max <= 4 || track.scrollLeft >= max - 4 });
  }, []);

  useEffect(() => {
    update();
    const track = trackRef.current;
    if (!track) return;
    track.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(track);
    return () => { track.removeEventListener('scroll', update); observer.disconnect(); };
  }, [update, items.length]);

  function scroll(direction: -1 | 1) {
    const track = trackRef.current;
    if (!track) return;
    const card = track.querySelector<HTMLElement>('li');
    const step = card ? card.getBoundingClientRect().width + 16 : track.clientWidth * 0.8;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.scrollBy({ left: direction * step, behavior: reduce ? 'auto' : 'smooth' });
  }

  return <section className="panel project-carousel-panel" aria-labelledby="project-list">
    <div className="panel-heading project-carousel-head">
      <div>
        <p className="eyebrow">Project picker</p>
        <h2 id="project-list">Studio projects</h2>
      </div>
      <div className="project-carousel-controls">
        <span className="project-carousel-count">{items.length} {items.length === 1 ? 'project' : 'projects'}</span>
        <button type="button" className="project-carousel-arrow" onClick={() => scroll(-1)}
          disabled={edges.start} aria-label="Previous project">
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <button type="button" className="project-carousel-arrow" onClick={() => scroll(1)}
          disabled={edges.end} aria-label="Next project">
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
    <ul className="project-carousel-track" ref={trackRef} aria-label="Projects carousel">
      {items.map((project) => {
        const href = preview ? `/preview?view=projects&project=${project.id}` : `/projects/${project.id}`;
        const progress = Math.max(0, Math.min(100, Number.isFinite(project.progress) ? project.progress : 0));
        const status = project.status === 'paused' ? 'Paused' : project.status === 'completed' ? 'Completed' : null;
        return <li key={project.id} className="project-carousel-item">
          <Link className="project-card" href={href} prefetch={!preview} aria-label={project.title}>
            <span className="project-card-media" data-plate={project.imageUrl ? undefined : 'true'}>
              {project.imageUrl
                ? <img src={project.imageUrl} alt="" loading="lazy" />
                : <span className="project-card-plate" aria-hidden="true">{(project.title || 'Project').slice(0, 1).toUpperCase()}</span>}
              <span className="project-card-tag">{project.projectType}</span>
            </span>
            <span className="project-card-body">
              <span className="project-card-eyebrow">{[project.clientName || project.projectType, status].filter(Boolean).join(' · ')}</span>
              <strong className="project-card-title">{project.title}</strong>
              <span className="project-card-meta">{[project.location || 'Location to confirm', project.stage].join(' · ')}</span>
              <span className="project-card-progress">
                <span className="db-bar" data-tone="clay" role="img" aria-label={`${progress}% complete`}>
                  <span style={{ width: `${progress}%` }} />
                </span>
                <small>{progress}%</small>
              </span>
              <span className="project-card-link">Open project <ArrowRight size={14} aria-hidden="true" /></span>
            </span>
          </Link>
        </li>;
      })}
    </ul>
  </section>;
}
