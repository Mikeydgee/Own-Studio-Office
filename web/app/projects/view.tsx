import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ukDate, type Project } from '../../lib/studio';

export function Projects({ rows, configured, unavailable, preview }: {
  rows: Project[]; configured: boolean; unavailable?: boolean; preview?: boolean;
}) {
  return <>
    <header className="page-heading"><div><p className="eyebrow">Home · Commercial · eDesign</p>
      <h1>Projects<span className="period">.</span></h1><p>Project references and stages from the Own. database.</p></div>
    </header>
    <section className="panel" aria-labelledby="projects-title">
      <div className="panel-heading"><div><p className="eyebrow">Read-only feed</p><h2 id="projects-title">Studio projects</h2></div></div>
      {!configured ? <p className="empty">Connect the Own. project feed in Integrations.</p>
        : unavailable ? <p className="empty" role="alert">The project feed is unavailable. Check connection settings.</p>
        : rows.length ? <ul className="project-list">{rows.map((p) =>
          <li className="project-row" key={p.reference}>
            <div><small>{p.lane}</small><strong>{p.reference}</strong></div>
            <div><small>Stage</small><strong>{p.stage}</strong></div>
            <div><small>Updated</small><strong>{p.updated_at ? ukDate.format(new Date(p.updated_at)) : '—'}</strong></div>
            {!preview && <Link href={`/?new=1&project=${encodeURIComponent(p.reference)}&lane=${encodeURIComponent(p.lane)}#new-task`} className="text-link">
              New task <ArrowRight size={15} aria-hidden /></Link>}
          </li>)}</ul> : <p className="empty">No projects have been published to the feed.</p>}
    </section>
  </>;
}
